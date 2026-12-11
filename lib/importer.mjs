import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readZip } from './zip.mjs';
import {
  ensureDir, writeJson, writeJsonGz, slugify, stripHtml, readJson, rmrf, forEachJsonArrayItem,
} from './util.mjs';

let librariesDir = process.env.CLAUDE_ARCHIVE_DATA_DIR
  ? path.join(path.resolve(process.env.CLAUDE_ARCHIVE_DATA_DIR), 'libraries')
  : path.resolve('libraries');

export function setLibrariesDir(dir) {
  librariesDir = path.resolve(dir);
  return librariesDir;
}

export function getLibrariesDir() {
  return librariesDir;
}

const VALID_LIB_ID = /^[a-z0-9][a-z0-9._-]*$/i;

function isBuiltLibraryDir(dir) {
  try {
    return fs.statSync(dir).isDirectory()
      && fs.existsSync(path.join(dir, 'meta.json'))
      && fs.existsSync(path.join(dir, 'index.db'))
      && fs.existsSync(path.join(dir, 'chats'));
  } catch {
    return false;
  }
}

function listBuiltLibraryDirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => path.join(dir, e.name))
      .filter(isBuiltLibraryDir);
  } catch {
    return [];
  }
}

function findEmbeddedBuiltLibrary(dir) {
  if (isBuiltLibraryDir(dir)) return { single: dir, multiple: 0 };
  const directChildren = listBuiltLibraryDirs(dir);
  if (directChildren.length === 1) return { single: directChildren[0], multiple: 0 };
  if (directChildren.length > 1) return { single: null, multiple: directChildren.length };
  const sub = path.join(dir, 'libraries');
  if (!fs.existsSync(sub)) return { single: null, multiple: 0 };
  const subChildren = listBuiltLibraryDirs(sub);
  if (subChildren.length === 1) return { single: subChildren[0], multiple: 0 };
  if (subChildren.length > 1) return { single: null, multiple: subChildren.length };
  return { single: null, multiple: 0 };
}

function ensurePortableSqlite(srcDbPath, destDbPath) {
  if (!fs.existsSync(srcDbPath)) return;
  let needsConvert = false;
  try {
    const fd = fs.openSync(srcDbPath, 'r');
    const hdr = Buffer.alloc(20);
    try { fs.readSync(fd, hdr, 0, 20, 0); } finally { fs.closeSync(fd); }
    needsConvert = hdr[18] === 2 || hdr[19] === 2;
  } catch {}
  const srcWal = `${srcDbPath}-wal`;
  const hasWal = fs.existsSync(srcWal) && fs.statSync(srcWal).size > 0;
  if (!needsConvert && !hasWal) return;

  // Checkpoint WAL on local temp storage so copies onto ExFAT or from read-only mounts stay portable.
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-sqlite-'));
  try {
    const stageDb = path.join(stageDir, 'index.db');
    fs.copyFileSync(srcDbPath, stageDb);
    if (hasWal) fs.copyFileSync(srcWal, `${stageDb}-wal`);
    const db = new DatabaseSync(stageDb);
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;');
    } finally {
      db.close();
    }
    fs.copyFileSync(stageDb, destDbPath);
  } finally {
    rmrf(stageDir);
  }
}

export async function copyExistingLibrary({
  srcDir, name = '', log = () => {}, onProgress = () => {},
} = {}) {
  const src = path.resolve(srcDir);
  if (!isBuiltLibraryDir(src)) throw new Error('Not a valid built Claude Archive library folder');
  const started = Date.now();
  const baseLibs = getLibrariesDir();
  ensureDir(baseLibs);
  const srcMeta = readJson(path.join(src, 'meta.json'));
  if (!srcMeta) throw new Error('Missing or invalid meta.json in library folder');

  onProgress({ phase: 'Copying library', pct: 0.1, message: `Reading ${srcMeta.library?.name || path.basename(src)}` });
  log(`Copying existing library from ${src}`);

  const targetName = (name || srcMeta.library?.name || path.basename(src)).trim();
  const preferredId = !name && srcMeta.library?.id && VALID_LIB_ID.test(srcMeta.library.id) && !srcMeta.library.id.includes('..')
    ? srcMeta.library.id
    : `${slugify(targetName, 40)}-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}`;
  let libraryId = preferredId;
  let n = 2;
  while (fs.existsSync(path.join(baseLibs, libraryId))) libraryId = `${preferredId}-${n++}`;

  const tmpId = `.tmp-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
  const tmpDir = path.join(baseLibs, tmpId);
  const finalDir = path.join(baseLibs, libraryId);
  try {
    onProgress({ phase: 'Copying library', pct: 0.35, message: `Copying chats and search index…` });
    fs.cpSync(src, tmpDir, {
      recursive: true,
      filter: (p) => {
        const b = path.basename(p);
        return b !== 'index.db-shm' && b !== 'index.db-wal';
      },
    });
    ensurePortableSqlite(path.join(src, 'index.db'), path.join(tmpDir, 'index.db'));
    const meta = {
      ...srcMeta,
      library: { ...(srcMeta.library || {}), id: libraryId, name: targetName },
      importedAt: srcMeta.importedAt || new Date().toISOString(),
    };
    writeJson(path.join(tmpDir, 'meta.json'), meta);
    const idxPath = path.join(tmpDir, 'index.json');
    if (fs.existsSync(idxPath)) {
      const idx = readJson(idxPath);
      if (idx && typeof idx === 'object') {
        idx.meta = meta;
        writeJson(idxPath, idx);
      }
    }
    onProgress({ phase: 'Finalizing', pct: 0.9, message: 'Registering library' });
    fs.renameSync(tmpDir, finalDir);
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    log(`Library ready: ${libraryId} (copied in ${secs}s)`);
    onProgress({ phase: 'Done', pct: 1, message: `${meta.counts?.chats || 0} conversations ready` });
    return { id: libraryId, dir: finalDir, meta };
  } catch (err) {
    rmrf(tmpDir);
    throw err;
  }
}

function walk(dir, out = [], seen = new Set()) {
  let real;
  try { real = fs.realpathSync(dir); } catch { return out; }
  if (seen.has(real)) return out;
  seen.add(real);
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.')) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (['node_modules', 'libraries', 'uploads', 'app', 'lib', 'electron'].includes(ent.name)) continue;
      walk(p, out, seen);
    } else if (ent.isFile()) out.push(p);
  }
  return out;
}

function extractZip(file, targetRoot, log) {
  const buf = fs.readFileSync(file);
  const base = path.basename(file, path.extname(file));
  let n = 0;
  const retain = false;
  readZip(buf, {
    retain,
    onEntry(entry) {
      const name = entry.name.replaceAll('\\', '/');
      if (!name || name.endsWith('/')) return;
      const dest = path.resolve(targetRoot, base, name);
      if (!dest.startsWith(path.resolve(targetRoot) + path.sep)) return;
      ensureDir(path.dirname(dest));
      fs.writeFileSync(dest, entry.data);
      n++;
    },
  });
  log(`Extracted ${n} files from ${path.basename(file)}`);
}

async function materialize(sources, rawDir, log) {
  const files = new Set();
  const manifestFiles = [];
  const addDir = (dir) => { for (const f of walk(dir)) files.add(f); };
  for (const rawSource of sources) {
    const src = path.resolve(rawSource);
    if (!fs.existsSync(src)) { log(`Missing source: ${src}`); continue; }
    const st = fs.statSync(src);
    if (st.isDirectory()) { addDir(src); continue; }
    if (/manifest.*\.json$/i.test(path.basename(src))) {
      const man = readJson(src);
      if (man?.data_files) {
        manifestFiles.push(man);
        const dir = path.dirname(src);
        for (const f of man.data_files) {
          const candidate = path.join(dir, f.filename);
          if (fs.existsSync(candidate)) files.add(candidate);
          else log(`Manifest references ${f.filename} — not found next to manifest`);
        }
        log(`Manifest: ${man.data_files.length} data files, created ${man.created_at || 'unknown'}`);
        continue;
      }
    }
    files.add(src);
  }
  // Extract archives and loose JSON paths are picked up below.
  for (const f of [...files]) {
    if (/\.zip$/i.test(f)) {
      extractZip(f, rawDir, log);
      files.delete(f);
      addDir(path.join(rawDir, path.basename(f, path.extname(f))));
    }
  }
  // A directory source might contain zips (e.g. the export folder).
  for (const f of [...files]) {
    if (!/\.zip$/i.test(f)) continue;
    extractZip(f, rawDir, log);
    files.delete(f);
    addDir(path.join(rawDir, path.basename(f, path.extname(f))));
  }
  return { files: [...files], manifestFiles };
}

function textOfBlocks(blocks) {
  const parts = [];
  for (const b of blocks || []) {
    if (b.type === 'text' || b.type === 'thinking' || b.type === 'prompt') parts.push(b.text || '');
    else if (b.type === 'tool_use') parts.push(`${b.name || 'tool'}\n${safeJson(b.input)}`);
    else if (b.type === 'tool_result') parts.push(b.text || '');
  }
  return parts.filter(Boolean).join('\n\n');
}

function safeJson(v) {
  try { return typeof v === 'string' ? v : JSON.stringify(v); } catch { return ''; }
}

function stripMd(s) {
  return String(s || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[#>*+\-\d.\s]+/gm, ' ')
    .replace(/[*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function previewOf(messages) {
  for (const m of messages) {
    if (m.role !== 'user') continue;
    const t = stripMd(m.plainText || textOfBlocks(m.blocks));
    if (t) return t.slice(0, 220);
  }
  for (const m of messages) {
    const t = stripMd(m.plainText || textOfBlocks(m.blocks));
    if (t) return t.slice(0, 220);
  }
  return '';
}

function normalizeConversation(conv) {
  const messages = (conv.chat_messages || []).map((m, i) => {
    const blocks = [];
    for (const b of m.content || []) {
      if (!b || !b.type) continue;
      if (b.type === 'text') blocks.push({ type: 'text', text: b.text || '' });
      else if (b.type === 'thinking') blocks.push({ type: 'thinking', text: b.thinking || b.text || '' });
      else if (b.type === 'tool_use') blocks.push({ type: 'tool_use', name: b.name || 'tool', input: b.input ?? null });
      else if (b.type === 'tool_result') {
        let txt = '';
        if (Array.isArray(b.content)) {
          txt = b.content.map((c) => {
            if (c?.type === 'text') return c.text || '';
            if (c?.type === 'image') return '[image]';
            return c?.text || '';
          }).filter(Boolean).join('\n');
        } else if (typeof b.content === 'string') txt = b.content;
        blocks.push({ type: 'tool_result', name: b.name || 'tool', text: txt, error: !!b.is_error });
      } else if (b.type === 'injected_prompt_block') blocks.push({ type: 'prompt', text: b.prompt || '' });
      else if (b.type === 'image') blocks.push({ type: 'image', uuid: b.file_uuid || null });
      else if (b.type === 'document') blocks.push({ type: 'document', title: b.title || 'document', uuid: b.file_uuid || null });
      else if (b.type === 'flag') blocks.push({ type: 'flag', flag: b.flag || 'flag', helpline: b.helpline || null });
      else if (b.type === 'token_budget') continue;
      else if (b.text) blocks.push({ type: 'text', text: b.text });
    }
    if (!blocks.length && m.text) blocks.push({ type: 'text', text: m.text });
    const attachments = (m.attachments || []).map((a) => ({
      name: a.file_name || 'attachment', size: a.file_size || 0, type: a.file_type || '',
      content: a.extracted_content || '',
    }));
    const files = (m.files || []).map((f) => ({ name: f.file_name || 'file', uuid: f.file_uuid || null }));
    return {
      i, id: m.uuid || null, role: m.sender === 'human' ? 'user' : 'assistant',
      ts: m.created_at || m.updated_at || null,
      blocks, attachments, files,
      plainText: textOfBlocks(blocks),
    };
  });
  const firstUser = messages.find((m) => m.role === 'user');
  const name = (conv.name || '').trim();
  const derived = !name;
  let title = name;
  if (!title && firstUser) title = stripMd(firstUser.plainText).slice(0, 90);
  if (!title) title = (conv.summary || '').trim().slice(0, 90);
  if (!title) title = 'Untitled conversation';
  const allText = messages.map((m) => m.plainText).join('\n\n');
  const tools = messages.reduce((n, m) => n + m.blocks.filter((b) => b.type === 'tool_use').length, 0);
  const attachments = messages.reduce((n, m) => n + m.attachments.length, 0);
  const chat = {
    id: conv.uuid, title, name, derived, summary: (conv.summary || '').trim(),
    created: conv.created_at || null, updated: conv.updated_at || conv.created_at || null,
    source: 'claude', messages,
  };
  return { chat, allText, tools, attachments, preview: previewOf(messages) };
}

function normalizeDesignChat(conv) {
  const messages = (conv.messages || []).map((m, i) => {
    const c = m.content || {};
    const text = typeof c === 'string' ? c : (c.content || m.text || '');
    const blocks = text ? [{ type: 'text', text }] : [];
    const attachments = (c.attachments || []).map((a) => ({
      name: a.name || 'attachment', size: 0, type: a.type || '', content: a.content || '',
    }));
    return {
      i, id: m.uuid || m.id || null, role: m.role === 'user' ? 'user' : 'assistant',
      ts: m.created_at || c.timestamp || null, blocks, attachments, files: [],
      plainText: text,
    };
  });
  const firstUser = messages.find((m) => m.role === 'user');
  const title = (conv.title || '').trim() || (firstUser && stripMd(firstUser.plainText).slice(0, 90)) || 'Design chat';
  const allText = messages.map((m) => m.plainText).join('\n\n');
  const tools = 0;
  const attachments = messages.reduce((n, m) => n + m.attachments.length, 0);
  return {
    chat: {
      id: conv.uuid, title, name: conv.title || '', derived: !conv.title, summary: '',
      created: conv.created_at || null, updated: conv.updated_at || conv.created_at || null,
      source: 'design', project: conv.project || null, messages,
    },
    allText, tools, attachments, preview: previewOf(messages),
  };
}

function messageSearchBody(m) {
  const parts = [m.plainText || ''];
  for (const a of m.attachments || []) {
    if (a.content) parts.push(`Attachment: ${a.name}\n${a.content}`);
  }
  return parts.filter(Boolean).join('\n\n').replace(/\u0000/g, '');
}

export async function buildLibrary({
  sources = ['.'], name = '', log = () => {}, onProgress = () => {},
} = {}) {
  if (sources.length === 1) {
    const singleSrc = path.resolve(sources[0]);
    if (fs.existsSync(singleSrc) && fs.statSync(singleSrc).isDirectory()) {
      const found = findEmbeddedBuiltLibrary(singleSrc);
      const hasRawExport = fs.readdirSync(singleSrc).some((f) => /^(manifest.*\.json|conversations.*\.json|conversations-\d+\.zip)$/i.test(f));
      if (found.multiple > 1 && !hasRawExport) {
        throw new Error(`This folder contains ${found.multiple} built archives — select one archive folder at a time.`);
      }
      if (found.single && (isBuiltLibraryDir(singleSrc) || !hasRawExport)) {
        return copyExistingLibrary({ srcDir: found.single, name, log, onProgress });
      }
    }
  }
  const baseLibs = getLibrariesDir();
  const started = Date.now();
  const tmpId = `.tmp-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
  const tmpDir = path.join(baseLibs, tmpId);
  const rawDir = path.join(tmpDir, 'raw');
  ensureDir(rawDir);
  ensureDir(path.join(tmpDir, 'chats'));

  const progress = (phase, pct, message) => {
    onProgress({ phase, pct: Math.max(0, Math.min(1, pct)), message });
  };

  log('Finding source files…');
  progress('Reading export', 0.02, 'Resolving manifest and archives');
  const { files: allFiles, manifestFiles } = await materialize(sources, rawDir, log);
  if (!manifestFiles.length) {
    // Metadata-only convenience: pick up a manifest that sits next to an extracted export folder.
    for (const rawSource of sources) {
      for (const dir of [path.dirname(path.resolve(rawSource)), path.resolve(rawSource)]) {
        if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
        const mf = fs.readdirSync(dir).find((f) => /^manifest.*\.json$/i.test(f));
        if (mf) {
          const man = readJson(path.join(dir, mf));
          if (man?.data_files) manifestFiles.push(man);
          break;
        }
      }
      if (manifestFiles.length) break;
    }
  }
  log(`${allFiles.length} source files`);

  const convFiles = [];
  const projectFiles = [];
  const memoryFiles = [];
  const designFiles = [];
  const artifactDirs = new Map();
  let users = [];
  let loginEvents = [];

  const isJson = (f) => /\.json$/i.test(f);
  for (const f of allFiles) {
    const base = path.basename(f).toLowerCase();
    const parent = path.basename(path.dirname(f)).toLowerCase();
    if (base === 'users.json') {
      const d = readJson(f);
      if (Array.isArray(d)) users = d;
      continue;
    }
    if (base === 'login_history.json') {
      const d = readJson(f);
      loginEvents = d?.login_events || (Array.isArray(d) ? d : []);
      continue;
    }
    if (base === 'artifact.json') {
      const id = path.basename(path.dirname(f));
      if (!artifactDirs.has(id)) artifactDirs.set(id, []);
      artifactDirs.get(id).push(path.dirname(f));
      continue;
    }
    if (!isJson(f)) continue;
    if (/^manifest.*\.json$/i.test(base)) continue;
    if (base === 'conversations.json' || /^conversations[-_].*\.json$/.test(base)) {
      convFiles.push(f); continue;
    }
    if (parent === 'projects') { projectFiles.push(f); continue; }
    if (parent === 'memories') { memoryFiles.push(f); continue; }
    if (parent === 'design_chats' || parent === 'design-chats') { designFiles.push(f); continue; }
    if (fs.statSync(f).size > 30 * 1024 * 1024) continue;
    const d = readJson(f);
    if (!d) continue;
    if (Array.isArray(d) && d[0]?.chat_messages) convFiles.push(f);
    else if (d.memory_files || d.project_memories) memoryFiles.push(f);
    else if (Array.isArray(d.messages) && (d.title || d.project)) designFiles.push(f);
    else if (d.uuid && Array.isArray(d.docs) && d.name) projectFiles.push(f);
  }

  log(`Conversations: ${convFiles.length} file(s) · projects: ${projectFiles.length} · memories: ${memoryFiles.length} · design: ${designFiles.length} · artifacts: ${artifactDirs.size}`);
  if (!convFiles.length && !designFiles.length && !projectFiles.length && !memoryFiles.length && !artifactDirs.size) {
    throw new Error('No Claude export data found. Include conversations.json (or its ZIP) — a manifest alone only lists the files.');
  }

  const db = new DatabaseSync(path.join(tmpDir, 'index.db'));
  db.exec(`
    PRAGMA journal_mode = MEMORY;
    PRAGMA synchronous = OFF;
    PRAGMA temp_store = MEMORY;
    CREATE TABLE chats (
      id TEXT PRIMARY KEY, title TEXT, name TEXT, summary TEXT, created TEXT, updated TEXT,
      msgs INTEGER, user_msgs INTEGER, assistant_msgs INTEGER, tools INTEGER, attachments INTEGER,
      chars INTEGER, size INTEGER, source TEXT, derived INTEGER, preview TEXT
    );
    CREATE TABLE docs (
      id INTEGER PRIMARY KEY, kind TEXT, ref TEXT, conv TEXT, title TEXT, body TEXT, ts TEXT, ord INTEGER
    );
    CREATE VIRTUAL TABLE fts USING fts5(title, body, content='docs', content_rowid='id',
      tokenize='unicode61 remove_diacritics 2');
  `);
  db.exec('BEGIN');
  const insertChat = db.prepare(`INSERT OR REPLACE INTO chats
    (id,title,name,summary,created,updated,msgs,user_msgs,assistant_msgs,tools,attachments,chars,size,source,derived,preview)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insertDoc = db.prepare(`INSERT INTO docs (kind,ref,conv,title,body,ts,ord) VALUES (?,?,?,?,?,?,?)`);

  const chats = [];
  const seen = new Set();
  const totalConvBytes = convFiles.reduce((n, f) => n + fs.statSync(f).size, 0) || 1;
  let processedBytes = 0;

  const addChat = (norm, searchBodyForChat) => {
    const { chat } = norm;
    if (chat.id && seen.has(chat.id)) return;
    if (chat.id) seen.add(chat.id);
    const safe = String(chat.id || crypto.randomUUID()).replace(/[^a-zA-Z0-9._-]/g, '_');
    const json = JSON.stringify(chat);
    writeJsonGz(path.join(tmpDir, 'chats', `${safe}.json.gz`), chat);
    const user = chat.messages.filter((m) => m.role === 'user').length;
    const assistant = chat.messages.filter((m) => m.role === 'assistant').length;
    const chars = chat.messages.reduce((n, m) => n + (m.plainText || '').length
      + m.attachments.reduce((k, a) => k + (a.content || '').length, 0), 0);
    const size = Buffer.byteLength(json);
    insertChat.run(
      chat.id, chat.title, chat.name || '', chat.summary || '', chat.created, chat.updated,
      chat.messages.length, user, assistant, norm.tools, norm.attachments, chars, size,
      chat.source, chat.derived ? 1 : 0, norm.preview,
    );
    const created = chat.created || '';
    chats.push({
      id: chat.id, title: chat.title, name: chat.name, derived: chat.derived,
      summary: chat.summary, created, updated: chat.updated,
      msgs: chat.messages.length, user, assistant, tools: norm.tools, attachments: norm.attachments,
      chars, size, source: chat.source, preview: norm.preview,
      month: created.slice(0, 7), file: `${safe}.json.gz`,
      project: chat.project?.name || null,
    });
    insertDoc.run('chat', chat.id, chat.id, chat.title, `${chat.summary || ''}\n${norm.preview || ''}`.trim(), chat.updated, -1);
    for (const m of chat.messages) {
      insertDoc.run('message', `${chat.id}:${m.i}`, chat.id, '', messageSearchBody(m), m.ts || chat.created, m.i);
    }
  };

  // Conversations
  progress('Indexing conversations', 0.06, 'Reading conversations');
  for (const file of convFiles) {
    const fileSize = fs.statSync(file).size;
    await forEachJsonArrayItem(file, (conv) => {
      if (!conv?.uuid) return;
      try {
        const norm = normalizeConversation(conv);
        addChat(norm);
      } catch (err) {
        log(`Skipped a conversation: ${err.message}`);
      }
    }, {
      onProgress: (p) => {
        const frac = (processedBytes + p * fileSize) / totalConvBytes;
        if (Math.random() < 0.01 || p === 1) progress('Indexing conversations', 0.06 + frac * 0.68, `${chats.length} conversations`);
      },
    });
    processedBytes += fileSize;
    progress('Indexing conversations', 0.06 + (processedBytes / totalConvBytes) * 0.68, `${chats.length} conversations`);
  }

  // Design chats
  for (const file of designFiles) {
    const d = readJson(file);
    if (!d?.uuid) continue;
    try { addChat(normalizeDesignChat(d)); } catch (err) { log(`Skipped design chat: ${err.message}`); }
  }

  // Projects
  progress('Indexing projects', 0.76, 'Reading projects');
  const projectsById = new Map();
  for (const f of projectFiles) {
    const p = readJson(f);
    if (!p?.uuid) continue;
    const docs = (p.docs || []).map((d) => ({
      id: d.uuid || d.id || crypto.randomUUID(),
      filename: d.filename || d.file_name || 'document',
      content: d.content || '',
    }));
    const proj = {
      id: p.uuid, name: p.name || 'Untitled project', description: p.description || '',
      private: !!p.is_private, starter: !!p.is_starter_project, prompt: p.prompt_template || '',
      created: p.created_at || null, updated: p.updated_at || p.created_at || null,
      docs,
    };
    const prior = projectsById.get(proj.id);
    if (prior) {
      if (docs.length > prior.docs.length) projectsById.set(proj.id, proj);
    } else projectsById.set(proj.id, proj);
  }
  for (const p of projectsById.values()) {
    insertDoc.run('project', p.id, p.id, p.name, `${p.description}\n${p.prompt}`.trim(), p.updated, -1);
    for (const d of p.docs) {
      insertDoc.run('projectdoc', `${p.id}:${d.id}`, p.id, `${p.name} — ${d.filename}`, d.content, p.updated, -1);
    }
  }
  const projects = [...projectsById.values()].sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
  writeJson(path.join(tmpDir, 'projects.json'), projects);
  log(`Projects: ${projects.length} (${projects.reduce((n, p) => n + p.docs.length, 0)} docs)`);

  // Memories
  progress('Indexing memories', 0.8, 'Reading memories');
  const memFiles = new Map();
  const projectMems = new Map();
  let accountUuid = users[0]?.uuid || null;
  for (const f of memoryFiles) {
    const d = readJson(f);
    if (!d) continue;
    accountUuid = d.account_uuid || accountUuid;
    for (const mf of d.memory_files || []) {
      if (!mf?.path) continue;
      memFiles.set(mf.path, { path: mf.path, content: mf.content || '', chars: (mf.content || '').length });
    }
    for (const [pid, content] of Object.entries(d.project_memories || {})) {
      projectMems.set(pid, { projectId: pid, projectName: projectsById.get(pid)?.name || null, content: content || '' });
    }
  }
  for (const mf of memFiles.values()) {
    insertDoc.run('memory', mf.path, null, mf.path, mf.content, null, -1);
  }
  for (const pm of projectMems.values()) {
    insertDoc.run('projectmemory', pm.projectId, pm.projectId, `${pm.projectName || 'Project'} memory`, pm.content, null, -1);
  }
  const memories = {
    accountUuid, files: [...memFiles.values()].sort((a, b) => a.path.localeCompare(b.path)),
    projectMemories: [...projectMems.values()],
  };
  writeJson(path.join(tmpDir, 'memories.json'), memories);
  log(`Memories: ${memories.files.length} files, ${memories.projectMemories.length} project memories`);

  // Artifacts
  progress('Indexing artifacts', 0.84, 'Reading artifacts');
  const artifacts = [];
  let artifactVersions = 0;
  let artifactFilesCount = 0;
  let artifactBytes = 0;
  for (const [id, dirs] of artifactDirs) {
    const dest = path.join(tmpDir, 'artifacts', id);
    let meta = null;
    const versions = new Map();
    for (const dir of dirs) {
      const m = readJson(path.join(dir, 'artifact.json'));
      if (m) {
        meta = meta || m;
        for (const v of m.versions || []) versions.set(v.id, v);
      }
      fs.cpSync(dir, dest, { recursive: true, force: true });
    }
    if (!meta) continue;
    const files = walk(dest);
    artifactFilesCount += files.length;
    for (const f of files) artifactBytes += fs.statSync(f).size;
    const rel = files.map((f) => path.relative(dest, f).replaceAll('\\', '/'));
    const activeId = meta.active_version || [...versions.keys()][0];
    const active = versions.get(activeId) || [...versions.values()][0] || {};
    const pageFile = rel.find((f) => f === 'page.md');
    const activeHtml = rel.find((f) => f === `versions/${activeId}.html`) || rel.find((f) => f.endsWith('.html'));
    let page = '';
    if (pageFile) page = fs.readFileSync(path.join(dest, pageFile), 'utf8');
    let htmlText = '';
    if (activeHtml) {
      try { htmlText = stripHtml(fs.readFileSync(path.join(dest, activeHtml), 'utf8')).slice(0, 400000); } catch {}
    }
    const title = active.title || (meta.versions?.[0]?.title) || 'Untitled artifact';
    const description = active.description || (meta.versions?.[0]?.description) || '';
    const entry = {
      id, title, description, visibility: meta.visibility || 'private',
      updated: meta.updated_at || active.created_at || null,
      activeVersion: activeId,
      versions: [...versions.values()].map((v) => ({
        id: v.id, title: v.title || '', description: v.description || '', created: v.created_at || null,
        html: rel.find((f) => f === `versions/${v.id}.html`) || null,
      })).sort((a, b) => String(b.created).localeCompare(String(a.created))),
      page: pageFile || null, comments: rel.find((f) => f === 'comments.json') || null,
      files: rel, size: files.reduce((n, f) => n + (fs.existsSync(path.join(dest, f)) ? fs.statSync(path.join(dest, f)).size : 0), 0),
    };
    artifacts.push(entry);
    artifactVersions += entry.versions.length;
    insertDoc.run('artifact', id, null, title, `${description}\n${page}\n${htmlText}`.trim(), entry.updated, -1);
  }
  artifacts.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
  writeJson(path.join(tmpDir, 'artifacts.json'), artifacts);
  log(`Artifacts: ${artifacts.length} (${artifactVersions} versions, ${(artifactBytes / 1048576).toFixed(1)} MB)`);

  // Account
  const account = { users, loginEvents };
  writeJson(path.join(tmpDir, 'account.json'), account);

  // FTS
  progress('Building search index', 0.88, 'Tokenizing the archive');
  db.exec(`COMMIT;
    INSERT INTO fts(fts) VALUES('rebuild');
    CREATE VIRTUAL TABLE vocab USING fts5vocab(fts, 'row');
    CREATE TABLE tokens (term TEXT PRIMARY KEY, df INTEGER) WITHOUT ROWID;
    INSERT INTO tokens SELECT term, doc FROM vocab;
    ANALYZE;`);
  const docsCount = db.prepare('SELECT count(*) n FROM docs').get().n;
  log(`Search index: ${docsCount.toLocaleString()} documents`);

  // Index + library metadata
  chats.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
  const manifest = manifestFiles[0] || null;
  const user = users[0] || {};
  const libraryName = name || user.full_name || user.email_address || 'Claude archive';
  const idBase = `${slugify(libraryName, 40)}-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}`;
  let libraryId = idBase;
  let n = 2;
  while (fs.existsSync(path.join(baseLibs, libraryId))) libraryId = `${idBase}-${n++}`;

  const from = chats.reduce((m, c) => (!m || c.created < m ? c.created : m), null);
  const to = chats.reduce((m, c) => (!m || c.updated > m ? c.updated : m), null);
  const months = new Map();
  let totalMessages = 0, totalChars = 0, totalTools = 0, totalAttachments = 0;
  for (const c of chats) {
    totalMessages += c.msgs; totalChars += c.chars; totalTools += c.tools; totalAttachments += c.attachments;
    if (!c.month) continue;
    const m = months.get(c.month) || { month: c.month, chats: 0, messages: 0, chars: 0 };
    m.chats++; m.messages += c.msgs; m.chars += c.chars;
    months.set(c.month, m);
  }
  const meta = {
    version: 1,
    library: { id: libraryId, name: libraryName },
    importedAt: new Date().toISOString(),
    exportCreatedAt: manifest?.created_at || null,
    sourceCategories: manifest?.data_files?.map((f) => f.category) || [],
    account: { name: user.full_name || '', email: user.email_address || '', uuid: user.uuid || accountUuid || '' },
    counts: {
      chats: chats.length,
      messages: totalMessages, userMessages: chats.reduce((n, c) => n + c.user, 0),
      assistantMessages: chats.reduce((n, c) => n + c.assistant, 0),
      tools: totalTools, attachments: totalAttachments, chars: totalChars,
      projects: projects.length, projectDocs: projects.reduce((n, p) => n + p.docs.length, 0),
      artifacts: artifacts.length, artifactVersions, artifactFiles: artifactFilesCount, artifactBytes,
      memories: memories.files.length, projectMemories: memories.projectMemories.length,
      loginEvents: loginEvents.length, searchDocs: docsCount,
    },
    span: { from, to },
    months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    buildSeconds: (Date.now() - started) / 1000,
  };
  writeJson(path.join(tmpDir, 'meta.json'), meta);
  writeJson(path.join(tmpDir, 'index.json'), { meta, chats });
  writeJson(path.join(tmpDir, 'source.json'), {
    manifest, importedFrom: sources.map((s) => path.resolve(s)),
    files: allFiles.length,
  });
  db.exec('PRAGMA journal_mode = DELETE;');
  db.close();

  rmrf(rawDir);
  ensureDir(baseLibs);
  const finalDir = path.join(baseLibs, libraryId);
  fs.renameSync(tmpDir, finalDir);
  log(`Library ready: ${libraryId} in ${meta.buildSeconds.toFixed(1)}s`);
  progress('Done', 1, `${chats.length} conversations indexed`);
  return { id: libraryId, dir: finalDir, meta };
}

export function listLibraries() {
  const baseLibs = getLibrariesDir();
  ensureDir(baseLibs);
  const out = [];
  for (const ent of fs.readdirSync(baseLibs, { withFileTypes: true })) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    const meta = readJson(path.join(baseLibs, ent.name, 'meta.json')) || readJson(path.join(baseLibs, ent.name, 'index.json'))?.meta;
    if (!meta) continue;
    out.push({ ...meta, dir: path.join(baseLibs, ent.name) });
  }
  return out.sort((a, b) => String(b.importedAt).localeCompare(String(a.importedAt)));
}

export function currentLibrary() {
  const libs = listLibraries();
  return libs[0] || null;
}

export function removeLibrary(id) {
  if (!VALID_LIB_ID.test(String(id || '')) || String(id).includes('..')) throw new Error('Bad library id');
  const base = path.resolve(getLibrariesDir());
  const target = path.resolve(base, id);
  if (!target.startsWith(base + path.sep)) throw new Error('Bad library id');
  rmrf(target);
}
