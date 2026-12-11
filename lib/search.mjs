import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { readJson } from './util.mjs';

const STOP = new Set('the a an and or of to in for on with is are was were it this that i you my me we our your'.split(' '));
const KIND_FILTERS = {
  all: null,
  conversations: ['chat', 'message'],
  projects: ['project', 'projectdoc'],
  memories: ['memory', 'projectmemory'],
  artifacts: ['artifact'],
};

function escHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function cleanText(s) {
  return String(s)
    .replace(/\u0001/g, '')
    .replace(/\u0002/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function snippetHtml(raw) {
  const s = String(raw || '');
  return escHtml(s)
    .replace(/\u0001/g, '<mark>')
    .replace(/\u0002/g, '</mark>')
    .replace(/\s+/g, ' ')
    .trim();
}

function osa(a, b, max) {
  if (a === b) return 0;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  if (!la) return lb;
  if (!lb) return la;
  let prev2 = null;
  let prev = new Array(lb + 1);
  let cur = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, prev2[j - 2] + 1);
      }
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
    [cur] = [new Array(lb + 1)];
  }
  return prev[lb];
}

export class SearchEngine {
  constructor(libDir) {
    this.dir = libDir;
    const dbPath = path.join(libDir, 'index.db');
    try {
      this.db = new DatabaseSync(dbPath, { readOnly: true });
    } catch {
      // Fallback for read-only volumes (e.g., NTFS/ExFAT) holding an older WAL-mode index.db.
      this.db = new DatabaseSync(`${pathToFileURL(path.resolve(dbPath)).href}?immutable=1`, { readOnly: true });
    }
    this.projects = new Map();
    const projects = readJson(path.join(libDir, 'projects.json'), []) || [];
    for (const p of projects) this.projects.set(p.id, p);
    this.artifacts = new Map();
    for (const a of readJson(path.join(libDir, 'artifacts.json'), []) || []) this.artifacts.set(a.id, a);
    this.vocab = null;
    this.vocabSorted = null;
    this.vocabExact = null;
    this.suggestCache = new Map();
    this.qCache = new Map();
    this.stmtChat = this.db.prepare('SELECT * FROM chats WHERE id = ?');
    this.stmtToken = this.db.prepare('SELECT df FROM tokens WHERE term = ?');
    this.stmtPrefix = this.db.prepare('SELECT term FROM tokens WHERE term >= ? AND term < ? ORDER BY term LIMIT ?');
    this.stmtProjRow = this.db.prepare("SELECT * FROM docs WHERE kind='project' AND ref = ? LIMIT 1");
    this.stmtArtRow = this.db.prepare("SELECT * FROM docs WHERE kind='artifact' AND ref = ? LIMIT 1");
  }

  ensureVocab() {
    if (this.vocab) return;
    const t = Date.now();
    const rows = this.db.prepare('SELECT term, doc FROM vocab').all();
    this.vocab = rows.map((r) => ({ t: r.term, df: r.doc }));
    this.vocab.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
    this.vocabLoadMs = Date.now() - t;
  }

  prefixTerms(term, n = 8) {
    if (!term) return [];
    const rows = this.stmtPrefix.all(term, term + '\uffff', n);
    return rows.map((r) => r.term).filter((t) => t.startsWith(term));
  }

  suggest(term) {
    if (this.suggestCache.has(term)) return this.suggestCache.get(term);
    const exact = !!this.stmtToken.get(term);
    const prefix = this.prefixTerms(term, 6);
    if (exact || prefix.length || term.length < 3) {
      const r = { term, suggestions: [], exact, prefix };
      this.suggestCache.set(term, r);
      return r;
    }
    // Only reachable for a token that is neither present nor a prefix: run fuzzy
    // matching over the vocabulary (a few hundred thousand short strings).
    this.ensureVocab();
    const max = term.length <= 3 ? 1 : 2;
    const scored = [];
    for (const v of this.vocab) {
      if (Math.abs(v.t.length - term.length) > max) continue;
      const d = osa(term, v.t, max);
      if (d <= max && d > 0) scored.push({ t: v.t, d, df: v.df });
    }
    scored.sort((a, b) => a.d - b.d || b.df - a.df || a.t.length - b.t.length);
    const suggestions = [];
    const seen = new Set();
    for (const s of scored) {
      if (seen.has(s.t)) continue;
      seen.add(s.t);
      suggestions.push(s.t);
      if (suggestions.length >= 4) break;
    }
    const r = { term, suggestions, exact: false, prefix };
    if (this.suggestCache.size > 800) this.suggestCache.clear();
    this.suggestCache.set(term, r);
    return r;
  }

  parseQuery(q) {
    const phrases = [];
    const rest = String(q || '').replace(/"([^"]+)"/g, (_, p) => {
      if (p.trim()) phrases.push(p.trim());
      return ' ';
    });
    let terms = [...new Set((rest.match(/[\p{L}\p{N}_]+/gu) || []).map((t) => t.toLowerCase()))];
    if (terms.length > 1) {
      const kept = terms.filter((t) => !STOP.has(t));
      if (kept.length) terms = kept;
    }
    terms = terms.slice(0, 12);
    return { terms, phrases: phrases.slice(0, 4) };
  }

  buildMatch(q, { or = false } = {}) {
    const { terms, phrases } = this.parseQuery(q);
    const groups = [];
    const corrections = [];
    for (const phrase of phrases) {
      groups.push(`"${phrase.replaceAll('"', '""')}"`);
    }
    for (const term of terms) {
      const info = this.suggest(term);
      const alts = [];
      if (term.length <= 2) alts.push(`"${term}"*`);
      else {
        alts.push(`"${term}"*`);
        if (!info.exact) {
          for (const s of info.suggestions.slice(0, 3)) alts.push(`"${s}"`);
          if (info.suggestions[0]) corrections.push({ from: term, to: info.suggestions[0] });
        }
      }
      groups.push(`(${[...new Set(alts)].join(' OR ')})`);
    }
    return { match: groups.join(or ? ' OR ' : ' AND '), terms, phrases, corrections };
  }

  run(q, { kinds = null, from = '', to = '', limit = 500 } = {}) {
    const started = Date.now();
    let built = this.buildMatch(q, { or: false });
    if (!built.match) return { hitCount: 0, groups: [], tookMs: 0, ...built, note: '' };
    let allKinds = kinds && kinds.length ? kinds : null;
    const parsed = this.parseQuery(q);
    let note = '';
    if (!allKinds && parsed.terms.length && parsed.terms.every((t) => t.length === 1)) {
      allKinds = ['chat', 'project', 'memory', 'artifact'];
      note = 'Single-letter search is limited to titles and summaries.';
    }
    // node:sqlite statements are prepared once; use a small cache per filter shape.
    const key = `${allKinds ? allKinds.join(',') : '*'}|${from}|${to}|${limit}`;
    if (!this.stmtCache) this.stmtCache = new Map();
    let stmt = this.stmtCache.get(key);
    if (!stmt) {
      let kindSql = '';
      if (allKinds) kindSql = `AND d.kind IN (${allKinds.map(() => '?').join(',')})`;
      let fromSql = from ? 'AND (d.ts IS NULL OR d.ts >= ?)' : '';
      let toSql = to ? 'AND (d.ts IS NULL OR d.ts <= ?)' : '';
      const text = `
        SELECT d.id, d.kind, d.ref, d.conv, d.title AS dtitle, d.ts, d.ord,
               snippet(fts, 1, char(1), char(2), '…', 22) AS snip,
               bm25(fts, 8.0, 1.0) AS score
        FROM fts JOIN docs d ON d.id = fts.rowid
        WHERE fts MATCH ? ${kindSql} ${fromSql} ${toSql}
        ORDER BY score LIMIT ?`;
      stmt = this.db.prepare(text);
      this.stmtCache.set(key, stmt);
    }
    const params = [built.match];
    if (allKinds) params.push(...allKinds);
    if (from) params.push(from);
    if (to) params.push(to);
    params.push(limit);
    let rows = stmt.all(...params);
    if (rows.length < 3 && (built.terms.length + built.phrases.length) > 1) {
      const alt = this.buildMatch(q, { or: true });
      if (alt.match !== built.match) {
        const p2 = [alt.match];
        if (allKinds) p2.push(...allKinds);
        if (from) p2.push(from);
        if (to) p2.push(to);
        p2.push(limit);
        rows = stmt.all(...p2);
        built = alt;
      }
    }
    const groups = this.group(rows, built);
    return {
      hitCount: rows.length, groups, terms: built.terms, corrections: built.corrections,
      match: built.match, tookMs: Date.now() - started, note,
      hasMore: rows.length >= limit,
    };
  }

  group(rows, built) {
    const map = new Map();
    const terms = built.terms;
    const add = (key, init) => {
      let g = map.get(key);
      if (!g) { g = { ...init, snippets: [], best: Infinity, hits: 0 }; map.set(key, g); }
      return g;
    };
    // Title relevance (small, local): exact/prefix term presence.
    const titleScore = (title) => {
      const low = String(title || '').toLowerCase();
      if (!low) return 0;
      let s = 0;
      for (const t of terms) if (t.length > 1 && low.includes(t)) s += 2;
      return s;
    };

    for (const r of rows) {
      if (r.kind === 'message' || r.kind === 'chat') {
        const chat = this.stmtChat.get(r.conv);
        if (!chat) continue;
        const g = add(`chat:${r.conv}`, {
          type: 'chat', id: r.conv, title: chat.title,
          subtitle: chat.source === 'design' ? 'Design chat' : 'Conversation',
          chat: {
            id: chat.id, title: chat.title, created: chat.created, updated: chat.updated,
            msgs: chat.msgs, user: chat.user_msgs, assistant: chat.assistant_msgs,
            chars: chat.chars, size: chat.size, tools: chat.tools, attachments: chat.attachments,
            source: chat.source, preview: chat.preview,
          },
        });
        g.hits++;
        g.best = Math.min(g.best, r.score);
        if (r.snip) {
          const plain = cleanText(r.snip);
          if (plain && !g.snippets.some((s) => s.plain === plain)) {
            g.snippets.push({ html: snippetHtml(r.snip), plain, ref: r.ref, kind: r.kind });
          }
        }
      } else if (r.kind === 'project' || r.kind === 'projectdoc') {
        const p = this.projects.get(r.conv);
        const g = add(`project:${r.conv}`, {
          type: 'project', id: r.conv, title: p?.name || r.dtitle || 'Project',
          subtitle: p ? `Project · ${p.docs.length} doc${p.docs.length === 1 ? '' : 's'}` : 'Project',
          meta: p ? { updated: p.updated, created: p.created } : {},
        });
        g.hits++;
        g.best = Math.min(g.best, r.score);
        const plain = cleanText(r.snip);
        if (plain && !g.snippets.some((s) => s.plain === plain)) {
          g.snippets.push({ html: snippetHtml(r.snip), plain, ref: r.ref, kind: r.kind, doc: r.kind === 'projectdoc' });
        }
      } else if (r.kind === 'memory' || r.kind === 'projectmemory') {
        const key = `mem:${r.kind}:${r.ref}`;
        const p = r.kind === 'projectmemory' ? this.projects.get(r.conv) : null;
        const g = add(key, {
          type: 'memory', id: r.ref, title: p ? `${p.name} — project memory` : r.ref,
          subtitle: p ? 'Project memory' : 'Memory file', ref: r.ref,
        });
        g.hits++;
        g.best = Math.min(g.best, r.score);
        const plain = cleanText(r.snip);
        if (plain && !g.snippets.some((s) => s.plain === plain)) {
          g.snippets.push({ html: snippetHtml(r.snip), plain, ref: r.ref, kind: r.kind });
        }
      } else if (r.kind === 'artifact') {
        const a = this.artifacts.get(r.ref);
        const g = add(`art:${r.ref}`, {
          type: 'artifact', id: r.ref, title: a?.title || r.dtitle || 'Artifact',
          subtitle: a ? `Artifact · ${a.versions.length} version${a.versions.length === 1 ? '' : 's'}` : 'Artifact',
          meta: a ? { updated: a.updated, visibility: a.visibility } : {},
        });
        g.hits++;
        g.best = Math.min(g.best, r.score);
        const plain = cleanText(r.snip);
        if (plain && !g.snippets.some((s) => s.plain === plain)) {
          g.snippets.push({ html: snippetHtml(r.snip), plain, ref: r.ref, kind: r.kind });
        }
      }
    }
    const groups = [...map.values()].map((g) => {
      g.snippets = g.snippets.slice(0, 4);
      g.score = Number((-g.best + titleScore(g.title)).toFixed(4));
      delete g.best;
      return g;
    });
    groups.sort((a, b) => b.score - a.score);
    return groups;
  }

  close() { try { this.db.close(); } catch {} }
}
