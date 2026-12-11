import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { marked } from '../app/vendor/marked.esm.js';
import { writeZip } from './zip.mjs';
import { readJson, slugify } from './util.mjs';

export function loadIndex(libDir) {
  return readJson(path.join(libDir, 'index.json'), { meta: {}, chats: [] });
}

export function readChat(libDir, file) {
  const p = path.join(libDir, 'chats', file);
  return JSON.parse(zlib.gunzipSync(fs.readFileSync(p)).toString('utf8'));
}

function fence(text, lang = '') {
  const s = String(text ?? '');
  const ticks = s.includes('```') ? '````' : '```';
  return `${ticks}${lang}\n${s.replace(/\n$/, '')}\n${ticks}`;
}

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

function blocksToText(m, opts) {
  const parts = [];
  for (const b of m.blocks || []) {
    if (b.type === 'text') {
      if (b.text) parts.push(b.text);
    } else if (b.type === 'thinking') {
      if (opts.thinking && b.text) parts.push(b.text);
    } else if (b.type === 'tool_use') {
      if (opts.tools) parts.push(`Tool: ${b.name}\n${fence(b.input, 'json')}`);
    } else if (b.type === 'tool_result') {
      if (opts.tools) parts.push(`Tool result: ${b.name}${b.error ? ' (error)' : ''}\n${fence(b.text, 'text')}`);
    } else if (b.type === 'prompt') {
      if (opts.thinking) parts.push(`System context\n${fence(b.text, 'text')}`);
    } else if (b.type === 'image') {
      parts.push(`[Image ${b.uuid || ''}]`);
    } else if (b.type === 'document') {
      parts.push(`[Document: ${b.title || b.uuid || ''}]`);
    } else if (b.type === 'flag') {
      parts.push(`[Flag: ${b.flag}]`);
    }
  }
  for (const a of m.attachments || []) {
    if (!opts.attachments) continue;
    parts.push(`Attachment: ${a.name}${a.size ? ` (${a.size} bytes)` : ''}\n${fence(a.content || '(not included in export)', a.type || 'text')}`);
  }
  for (const f of m.files || []) {
    parts.push(`[File reference: ${f.name} — binary not included in export]`);
  }
  return parts.join('\n\n');
}

export function toMarkdown(chat, opts = {}) {
  const o = { thinking: true, tools: true, attachments: true, meta: true, ...opts };
  const lines = [];
  if (o.meta) {
    lines.push(`# ${chat.title}`, '');
    const details = [
      chat.created ? `Created ${fmtDate(chat.created)}` : '',
      chat.updated ? `Updated ${fmtDate(chat.updated)}` : '',
      `${(chat.messages || []).length} messages`,
      chat.source === 'design' ? 'Design chat' : '',
      chat.project?.name ? `Project: ${chat.project.name}` : '',
    ].filter(Boolean);
    lines.push(`> ${details.join(' · ')}`, '');
    if (chat.summary) lines.push(chat.summary, '');
  } else {
    lines.push(`# ${chat.title}`, '');
  }
  for (const m of chat.messages || []) {
    lines.push(`## ${m.role === 'user' ? 'You' : 'Claude'}${o.meta && m.ts ? ` · ${fmtDate(m.ts)}` : ''}`, '');
    const body = blocksToText(m, o);
    lines.push(body || '_(empty message)_', '');
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export function toPlainText(chat, opts = {}) {
  const o = { thinking: true, tools: true, attachments: true, meta: true, ...opts };
  const lines = [];
  lines.push(chat.title.toUpperCase(), '='.repeat(Math.min(80, chat.title.length)));
  if (o.meta) {
    lines.push([chat.created ? `Created ${fmtDate(chat.created)}` : '', chat.updated ? `Updated ${fmtDate(chat.updated)}` : '',
      `${(chat.messages || []).length} messages`].filter(Boolean).join(' · '), '');
    if (chat.summary) lines.push(chat.summary, '');
  }
  for (const m of chat.messages || []) {
    lines.push('', o.meta ? `--- ${m.role === 'user' ? 'YOU' : 'CLAUDE'} · ${fmtDate(m.ts)} ---` : `--- ${m.role === 'user' ? 'YOU' : 'CLAUDE'} ---`, '');
    const parts = [];
    for (const b of m.blocks || []) {
      if (b.type === 'text') parts.push(b.text || '');
      else if (b.type === 'thinking' && o.thinking && b.text) parts.push(`[thinking]\n${b.text}`);
      else if (b.type === 'tool_use' && o.tools) parts.push(`[tool: ${b.name}]\n${typeof b.input === 'string' ? b.input : JSON.stringify(b.input, null, 2)}`);
      else if (b.type === 'tool_result' && o.tools) parts.push(`[tool result: ${b.name}]\n${b.text}`);
      else if (b.type === 'prompt' && o.thinking) parts.push(`[system context]\n${b.text}`);
      else if (b.type === 'image') parts.push('[image]');
      else if (b.type === 'document') parts.push(`[document: ${b.title || ''}]`);
      else if (b.type === 'flag') parts.push(`[flag: ${b.flag}]`);
    }
    if (o.attachments) for (const a of m.attachments || []) parts.push(`[attachment: ${a.name}]\n${a.content || ''}`);
    for (const f of m.files || []) parts.push(`[file: ${f.name} (not included)]`);
    lines.push(parts.filter(Boolean).join('\n\n') || '(empty message)');
  }
  return lines.join('\n') + '\n';
}

const HTML_CSS = `
:root{color-scheme:light dark;--bg:#f7f4ed;--panel:#fffdf8;--fg:#26231e;--muted:#6d665b;--line:#e3ddd1;--accent:#c15f3c}
@media (prefers-color-scheme:dark){:root{--bg:#171512;--panel:#201d19;--fg:#ece7dd;--muted:#a49b8d;--line:#302c26;--accent:#df8461}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.65 ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:820px;margin:0 auto;padding:56px 28px 96px}
h1{font-family:"Iowan Old Style",Charter,Georgia,serif;font-size:2.1rem;line-height:1.15;margin:0 0 14px;font-weight:600}
h2{font-size:.78rem;text-transform:uppercase;letter-spacing:.09em;color:var(--muted);margin:38px 0 6px;font-weight:650}
.meta{color:var(--muted);font-size:.85rem;border-bottom:1px solid var(--line);padding-bottom:18px}
.msg{border-left:2px solid var(--line);padding:4px 0 4px 18px;margin:14px 0}
.msg.user{border-color:var(--accent)}
.msg p{margin:.6em 0}.msg pre{background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:14px;overflow:auto;font-size:.82rem}
.msg code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.86em}.msg table{border-collapse:collapse;font-size:.9rem}.msg td,.msg th{border:1px solid var(--line);padding:5px 9px}
details{background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:8px 12px;margin:10px 0;font-size:.88rem}
summary{cursor:pointer;color:var(--muted)}blockquote{margin:.8em 0;padding-left:14px;border-left:2px solid var(--line);color:var(--muted)}
img{max-width:100%}a{color:var(--accent)}`;
const HTML_TAIL = `</main></body></html>`;

export function toHtml(chat, opts = {}) {
  const md = toMarkdown(chat, opts);
  const body = marked.parse(md, { gfm: true, breaks: false });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(chat.title)}</title><style>${HTML_CSS}</style></head><body><main>${body}${HTML_TAIL}`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function uniqueName(used, title, id, ext) {
  let base = `${slugify(title, 54)}-${String(id).slice(0, 8)}${ext}`;
  let i = 2;
  while (used.has(base)) base = `${slugify(title, 54)}-${String(id).slice(0, 8)}-${i++}${ext}`;
  used.add(base);
  return base;
}

function isCjkCode(c) {
  return (c >= 0x4e00 && c <= 0x9fff)
    || (c >= 0x3400 && c <= 0x4dbf)
    || (c >= 0x3040 && c <= 0x30ff)
    || (c >= 0xac00 && c <= 0xd7af);
}

export function countWords(s) {
  if (!s) return 0;
  let count = 0;
  let inWord = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (isCjkCode(c)) {
      count++;
      inWord = false;
      continue;
    }
    const ws = c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 11 || c === 160;
    if (ws) {
      inWord = false;
    } else if (!inWord) {
      inWord = true;
      count++;
    }
  }
  return count;
}

export function estimateTokens(chars) {
  return chars > 0 ? Math.max(1, Math.round(chars / 4)) : 0;
}

function resolveEntries({ entries, libDir, index, ids }) {
  if (Array.isArray(entries) && entries.length) return entries;
  const selected = ids?.length
    ? index.chats.filter((c) => ids.includes(c.id))
    : index.chats;
  return selected.map((c) => ({ index: c, chat: readChat(libDir, c.file), libName: index.meta?.library?.name || null }));
}

function measureOptionDeltas(chats, format) {
  const mk = () => ({ words: 0, chars: 0, bytes: 0, count: 0 });
  const deltas = { thinking: mk(), tools: mk(), attachments: mk(), meta: mk() };
  const add = (bucket, text, incCount = true) => {
    if (!text) return;
    bucket.chars += text.length;
    bucket.bytes += Buffer.byteLength(text, 'utf8');
    bucket.words += countWords(text);
    if (incCount) bucket.count++;
  };
  const isTxt = format === 'txt';
  for (const { chat } of chats) {
    // Metadata header + summary + per-message timestamps
    const headerBits = [];
    if (chat.created) headerBits.push(`Created ${fmtDate(chat.created)}`);
    if (chat.updated) headerBits.push(`Updated ${fmtDate(chat.updated)}`);
    headerBits.push(`${(chat.messages || []).length} messages`);
    if (chat.source === 'design') headerBits.push('Design chat');
    if (chat.project?.name) headerBits.push(`Project: ${chat.project.name}`);
    let metaText = headerBits.join(' · ');
    if (chat.summary) metaText += `\n${chat.summary}`;
    add(deltas.meta, metaText, true);

    for (const m of chat.messages || []) {
      if (m.ts) add(deltas.meta, ` · ${fmtDate(m.ts)}`, false);
      for (const b of m.blocks || []) {
        if (b.type === 'thinking' && b.text) {
          add(deltas.thinking, isTxt ? `[thinking]\n${b.text}` : b.text);
        } else if (b.type === 'prompt' && b.text) {
          add(deltas.thinking, isTxt ? `[system context]\n${b.text}` : `System context\n${fence(b.text, 'text')}`);
        } else if (b.type === 'tool_use') {
          const t = isTxt
            ? `[tool: ${b.name}]\n${typeof b.input === 'string' ? b.input : JSON.stringify(b.input, null, 2)}`
            : `Tool: ${b.name}\n${fence(b.input, 'json')}`;
          add(deltas.tools, t);
        } else if (b.type === 'tool_result') {
          const t = isTxt
            ? `[tool result: ${b.name}]\n${b.text || ''}`
            : `Tool result: ${b.name}${b.error ? ' (error)' : ''}\n${fence(b.text, 'text')}`;
          add(deltas.tools, t);
        }
      }
      for (const a of m.attachments || []) {
        const t = isTxt
          ? `[attachment: ${a.name}]\n${a.content || ''}`
          : `Attachment: ${a.name}${a.size ? ` (${a.size} bytes)` : ''}\n${fence(a.content || '(not included in export)', a.type || 'text')}`;
        add(deltas.attachments, t);
      }
    }
  }
  return deltas;
}

export function estimateExport({ entries = null, totalCount = null, totalMessages: knownTotalMsgs = null, libDir = null, index = null, ids = null, format = 'md', options = {}, mode = 'zip' } = {}) {
  const allEntries = resolveEntries({ entries, libDir, index, ids });
  const opts = {
    thinking: options.thinking !== false,
    tools: options.tools !== false,
    attachments: options.attachments !== false,
    meta: options.meta !== false,
  };
  const sampleLimit = format === 'html' ? 30 : 180;
  const totalConversations = Number.isFinite(totalCount) && totalCount >= allEntries.length ? totalCount : allEntries.length;
  const slice = allEntries.length > sampleLimit ? allEntries.slice(0, sampleLimit) : allEntries;
  const sampled = totalConversations > slice.length;
  const scale = sampled && slice.length > 0 ? totalConversations / slice.length : 1;
  const totalMessages = Number.isFinite(knownTotalMsgs)
    ? knownTotalMsgs
    : Math.round(slice.reduce((n, e) => n + (e.chat.messages?.length || 0), 0) * scale);

  const renderFor = (list, fmt, o) => {
    let chars = 0;
    let words = 0;
    let bytes = 0;
    if (fmt === 'json') {
      const payload = list.length === 1 && !sampled
        ? list[0].chat
        : { exportedAt: new Date().toISOString(), count: list.length, conversations: list.map((c) => c.chat) };
      const text = JSON.stringify(payload, null, 2);
      chars = text.length;
      bytes = Buffer.byteLength(text, 'utf8');
      words = countWords(text);
      return { words, chars, bytes, tokens: estimateTokens(chars) };
    }
    for (const { chat } of list) {
      const text = fmt === 'txt' ? toPlainText(chat, o)
        : fmt === 'html' ? toHtml(chat, o)
          : toMarkdown(chat, o);
      chars += text.length;
      bytes += Buffer.byteLength(text, 'utf8');
      words += countWords(fmt === 'html' ? toMarkdown(chat, o) : text);
    }
    return { words, chars, bytes, tokens: estimateTokens(chars) };
  };

  const curRaw = renderFor(slice, format, opts);
  const allOn = opts.thinking && opts.tools && opts.attachments && opts.meta;
  const fullRaw = (format === 'json' || allOn)
    ? curRaw
    : renderFor(slice, format, { thinking: true, tools: true, attachments: true, meta: true });

  const deltasRaw = measureOptionDeltas(slice, format);
  const scaleStats = (st) => ({
    words: Math.round(st.words * scale),
    chars: Math.round(st.chars * scale),
    bytes: Math.round(st.bytes * scale),
    tokens: estimateTokens(Math.round(st.chars * scale)),
  });
  const current = scaleStats(curRaw);
  const full = scaleStats(fullRaw);
  const deltas = {};
  for (const [k, d] of Object.entries(deltasRaw)) {
    deltas[k] = {
      words: Math.round(d.words * scale),
      chars: Math.round(d.chars * scale),
      bytes: Math.round(d.bytes * scale),
      count: Math.round(d.count * scale),
    };
  }
  const isZip = mode === 'zip' && format !== 'json' && totalConversations > 1;
  // Deflate typically compresses conversation markdown/text/html to ~32% of UTF-8 size.
  const zipBytes = isZip ? Math.max(512, Math.round(current.bytes * 0.34)) : null;
  const savedWords = Math.max(0, full.words - current.words);
  const savedBytes = Math.max(0, full.bytes - current.bytes);
  const savedPct = full.bytes > 0 ? Math.round((savedBytes / full.bytes) * 100) : 0;

  return {
    format,
    mode,
    options: opts,
    conversations: totalConversations,
    messages: totalMessages,
    files: format === 'json' || totalConversations === 1 ? 1 : totalConversations + 1,
    isZip,
    zipBytes,
    sampled,
    current,
    full,
    saved: { words: savedWords, bytes: savedBytes, pct: savedPct },
    deltas,
  };
}

export function buildExport({ entries = null, libDir = null, index = null, ids = null, format = 'md', options = {}, mode = 'zip' }) {
  const chats = resolveEntries({ entries, libDir, index, ids });
  const opts = {
    thinking: options.thinking !== false,
    tools: options.tools !== false,
    attachments: options.attachments !== false,
    meta: options.meta !== false,
  };
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'json') {
    const payload = chats.length === 1
      ? chats[0].chat
      : { exportedAt: new Date().toISOString(), library: index?.meta?.library || null, count: chats.length, conversations: chats.map((c) => c.chat) };
    const text = JSON.stringify(payload, null, 2);
    return { data: Buffer.from(text), text, ext: 'json', mime: 'application/json' };
  }
  if (mode === 'copy') {
    if (format === 'txt') return { text: chats.map((c) => toPlainText(c.chat, opts)).join('\n\n' + '─'.repeat(60) + '\n\n'), mime: 'text/plain' };
    if (format === 'html') return { text: chats.map((c) => toHtml(c.chat, opts)).join('\n\n'), mime: 'text/html' };
    return { text: chats.map((c) => toMarkdown(c.chat, opts)).join('\n\n' + '---\n\n'), mime: 'text/markdown' };
  }
  if (mode === 'single') {
    if (format === 'txt') return { data: Buffer.from(toPlainText(chats[0].chat, opts)), ext: 'txt', mime: 'text/plain' };
    if (format === 'html') return { data: Buffer.from(toHtml(chats[0].chat, opts)), ext: 'html', mime: 'text/html' };
    return { data: Buffer.from(toMarkdown(chats[0].chat, opts)), ext: 'md', mime: 'text/markdown' };
  }
  const used = new Set();
  const files = [];
  const manifestChats = [];
  const multipleLibs = new Set(chats.map((c) => c.libName).filter(Boolean)).size > 1;
  for (const { index: c, chat, libName } of chats) {
    let data, ext;
    if (format === 'txt') { data = toPlainText(chat, opts); ext = '.txt'; }
    else if (format === 'html') { data = toHtml(chat, opts); ext = '.html'; }
    else if (format === 'json') { data = JSON.stringify(chat, null, 2); ext = '.json'; }
    else { data = toMarkdown(chat, opts); ext = '.md'; }
    const prefix = multipleLibs && libName ? `${slugify(libName, 24)}/` : '';
    const name = `conversations/${prefix}${uniqueName(used, chat.title, chat.id, ext)}`;
    files.push({ name, data: Buffer.from(data) });
    manifestChats.push({
      id: c.id, title: c.title, created: c.created, updated: c.updated,
      messages: c.msgs, file: name, ...(libName ? { library: libName } : {}),
    });
  }
  files.push({
    name: 'manifest.json',
    data: Buffer.from(JSON.stringify({
      exportedAt: new Date().toISOString(),
      library: multipleLibs ? 'multiple' : (index?.meta?.library || null),
      account: multipleLibs ? null : (index?.meta?.account || null),
      count: chats.length,
      format,
      options: opts,
      conversations: manifestChats,
    }, null, 2)),
  });
  return { data: writeZip(files), ext: 'zip', mime: 'application/zip', name: `claude-archive-${stamp}.zip` };
}

export function exportName(index, format = 'md', single = null) {
  if (single) return `${slugify(single.title, 60)}.${format}`;
  return `claude-archive-${new Date().toISOString().slice(0, 10)}.${format === 'md' ? 'zip' : format}`;
}
