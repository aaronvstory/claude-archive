import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildLibrary, listLibraries, removeLibrary, setLibrariesDir, getLibrariesDir } from './lib/importer.mjs';
import { SearchEngine } from './lib/search.mjs';
import { loadIndex, readChat, buildExport, estimateExport, countWords } from './lib/export.mjs';
import { readJson, ensureDir, rmrf } from './lib/util.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(ROOT, 'app');
let DATA_DIR = process.env.CLAUDE_ARCHIVE_DATA_DIR ? path.resolve(process.env.CLAUDE_ARCHIVE_DATA_DIR) : ROOT;
let LIBS = path.join(DATA_DIR, 'libraries');
let UPLOADS = path.join(DATA_DIR, 'uploads');
let revealHandler = null;
setLibrariesDir(LIBS);

export function configurePaths({ dataDir = null, onReveal = null } = {}) {
  if (dataDir) {
    const nextData = path.resolve(dataDir);
    if (nextData !== DATA_DIR) {
      if ([...jobs.values()].some((j) => j.status === 'running')) {
        throw new Error('Finish the active import before changing the storage folder');
      }
      closeAllLibraries();
      diskSizeCache.clear();
      DATA_DIR = nextData;
      LIBS = path.join(DATA_DIR, 'libraries');
      UPLOADS = path.join(DATA_DIR, 'uploads');
      setLibrariesDir(LIBS);
      ensureDir(LIBS);
      ensureDir(UPLOADS);
    }
  }
  if (typeof onReveal === 'function') revealHandler = onReveal;
}

function revealInFileManager(targetPath, { openFolder = false } = {}) {
  const full = path.resolve(targetPath);
  if (revealHandler) {
    revealHandler(full, { openFolder });
    return;
  }
  if (process.platform === 'win32') {
    if (openFolder) {
      spawn('explorer.exe', [full], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('explorer.exe', [`/select,"${full}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
    }
  } else if (process.platform === 'darwin') {
    const args = openFolder ? [full] : ['-R', full];
    spawn('open', args, { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [openFolder ? full : path.dirname(full)], { detached: true, stdio: 'ignore' }).unref();
  }
}

const diskSizeCache = new Map();
function dirSizeBytes(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      const p = path.join(cur, ent.name);
      if (ent.isDirectory()) stack.push(p);
      else if (ent.isFile()) {
        try { total += fs.statSync(p).size; } catch {}
      }
    }
  }
  return total;
}

function getLibraryDiskBytes(id, dir) {
  if (diskSizeCache.has(id)) return diskSizeCache.get(id);
  const bytes = dirSizeBytes(dir);
  diskSizeCache.set(id, bytes);
  return bytes;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json',
  '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
};
const encoder = new TextEncoder();

const VALID_LIB_ID = /^[a-z0-9][a-z0-9._-]*$/i;
const libCache = new Map();
function openLibrary(id) {
  if (!id || !VALID_LIB_ID.test(id) || id.includes('..')) throw Object.assign(new Error('Bad library id'), { status: 400 });
  const dir = path.join(LIBS, id);
  const meta = readJson(path.join(dir, 'meta.json'));
  if (!meta) throw Object.assign(new Error('Library not found'), { status: 404 });
  let entry = libCache.get(id);
  if (!entry) {
    entry = { id, dir, meta, index: null, indexGz: null, search: null };
    libCache.set(id, entry);
    if (libCache.size > 12) {
      const old = [...libCache.keys()][0];
      if (old !== id) { libCache.get(old)?.search?.close(); libCache.delete(old); }
    }
  }
  return entry;
}

function getIndex(lib) {
  if (!lib.index) lib.index = loadIndex(lib.dir);
  return lib.index;
}

function getSearch(lib) {
  if (!lib.search) lib.search = new SearchEngine(lib.dir);
  return lib.search;
}

function send(res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  res.writeHead(status, { 'Content-Length': buf.length, ...headers });
  res.end(buf);
}

function sendJson(res, status, obj, headers = {}) {
  let buf = Buffer.from(JSON.stringify(obj));
  const accept = res.req?.headers['accept-encoding'] || '';
  const h = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  };
  if (buf.length > 1400 && accept.includes('gzip')) {
    buf = zlib.gzipSync(buf, { level: 6 });
    h['Content-Encoding'] = 'gzip';
  }
  h['Content-Length'] = buf.length;
  res.writeHead(status, h);
  res.end(buf);
}

function sendLibraryJson(res, lib, filename, fallback) {
  if (!lib.jsonCache) lib.jsonCache = new Map();
  let entry = lib.jsonCache.get(filename);
  if (!entry) {
    const raw = fs.readFileSync(path.join(lib.dir, filename));
    entry = { raw, gz: zlib.gzipSync(raw, { level: 6 }) };
    lib.jsonCache.set(filename, entry);
  }
  const accept = res.req?.headers['accept-encoding'] || '';
  const body = accept.includes('gzip') ? entry.gz : entry.raw;
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    ...(accept.includes('gzip') ? { 'Content-Encoding': 'gzip' } : {}),
    'Content-Length': body.length,
    'Cache-Control': 'private, max-age=60',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function sendCompressedJson(res, buf, { cache = 'no-store' } = {}) {
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Encoding': 'gzip',
    'Content-Length': buf.length,
    'Cache-Control': cache,
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(buf);
}

function readBody(req, limit = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', (c) => {
      n += c.length;
      if (n > limit) { reject(Object.assign(new Error('Body too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function assertSameOriginPost(req) {
  const origin = req.headers.origin;
  if (origin) {
    let parsed;
    try { parsed = new URL(origin); } catch { throw Object.assign(new Error('Forbidden origin'), { status: 403 }); }
    if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
      throw Object.assign(new Error('Forbidden origin'), { status: 403 });
    }
  }
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  if (ct && !ct.includes('application/json')) {
    throw Object.assign(new Error('Expected application/json'), { status: 415 });
  }
}

async function readJsonBody(req) {
  assertSameOriginPost(req);
  const buf = await readBody(req);
  try { return JSON.parse(buf.toString('utf8') || '{}'); } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

const activeLib = (url) => url.searchParams.get('lib') || listLibraries()[0]?.library?.id || null;

function apiBootstrap(url) {
  const libs = listLibraries();
  const requested = url.searchParams.get('lib');
  const current = libs.find((l) => l.library.id === requested) || libs[0] || null;
  return {
    app: 'Claude Archive', version: 2,
    current: current ? current.library.id : null,
    meta: current || null,
    dataDir: DATA_DIR,
    librariesDir: getLibrariesDir(),
    libraries: libs.map((l) => ({
      id: l.library.id, name: l.library.name, importedAt: l.importedAt,
      account: l.account, counts: l.counts, span: l.span, library: l.library,
      exportCreatedAt: l.exportCreatedAt,
      diskBytes: getLibraryDiskBytes(l.library.id, l.dir),
    })),
  };
}

function searchDate(s, end = false) {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  return end ? `${s}T23:59:59.999Z` : `${s}T00:00:00.000Z`;
}

const KIND_MAP = {
  all: null, conversations: ['chat', 'message'], projects: ['project', 'projectdoc'],
  memories: ['memory', 'projectmemory'], artifacts: ['artifact'],
};

function resolveSearchLibraries(url) {
  const libsParam = (url.searchParams.get('libs') || '').trim();
  const all = listLibraries();
  if (!all.length) throw Object.assign(new Error('No libraries installed'), { status: 404 });
  if (libsParam === 'all') {
    return all.map((l) => openLibrary(l.library.id));
  }
  if (libsParam) {
    const wanted = libsParam.split(',').map((s) => s.trim()).filter(Boolean);
    const validIds = new Set(all.map((l) => l.library.id));
    const matched = wanted.filter((id) => validIds.has(id));
    if (matched.length) return matched.map((id) => openLibrary(id));
  }
  return [openLibrary(activeLib(url))];
}

function handleSearch(url) {
  const targetLibs = resolveSearchLibraries(url);
  const q = (url.searchParams.get('q') || '').slice(0, 300).trim();
  const searchedLibs = targetLibs.map((l) => ({ id: l.id, name: l.meta?.library?.name || l.id }));
  if (!q) return { query: q, groups: [], hitCount: 0, terms: [], corrections: [], tookMs: 0, searchedLibs };
  const types = (url.searchParams.get('type') || 'all').split(',').filter((t) => t in KIND_MAP);
  const kinds = types.length === 1 ? KIND_MAP[types[0]] : null;
  const from = searchDate(url.searchParams.get('from'));
  const to = searchDate(url.searchParams.get('to'), true);
  const limit = Math.min(800, Math.max(20, Number(url.searchParams.get('limit')) || 500));

  if (targetLibs.length === 1) {
    const lib = targetLibs[0];
    const libName = lib.meta?.library?.name || lib.id;
    const result = getSearch(lib).run(q, { kinds, from, to, limit });
    result.query = q;
    result.type = types[0] || 'all';
    result.searchedLibs = searchedLibs;
    result.groups = result.groups.slice(0, 140).map((g) => ({ ...g, libId: lib.id, libName }));
    return result;
  }

  const started = Date.now();
  const perLibLimit = Math.max(80, Math.ceil(limit / Math.max(1, targetLibs.length)) + 60);
  const mergedGroups = [];
  let hitCount = 0;
  let hasMore = false;
  const termsSet = new Set();
  const corrMap = new Map();
  let note = '';

  for (const lib of targetLibs) {
    const libName = lib.meta?.library?.name || lib.id;
    const r = getSearch(lib).run(q, { kinds, from, to, limit: perLibLimit });
    hitCount += r.hitCount || 0;
    if (r.hasMore) hasMore = true;
    for (const t of r.terms || []) termsSet.add(t);
    for (const c of r.corrections || []) {
      if (c?.from && !corrMap.has(c.from)) corrMap.set(c.from, c);
    }
    if (!note && r.note) note = r.note;
    for (const g of r.groups || []) {
      mergedGroups.push({ ...g, libId: lib.id, libName });
    }
  }

  mergedGroups.sort((a, b) => (b.score || 0) - (a.score || 0));
  return {
    query: q,
    type: types[0] || 'all',
    hitCount,
    hasMore,
    groups: mergedGroups.slice(0, 160),
    terms: [...termsSet],
    corrections: [...corrMap.values()],
    tookMs: Date.now() - started,
    note,
    searchedLibs,
  };
}

function closeLibrary(id) {
  const entry = libCache.get(id);
  if (entry?.search) entry.search.close();
  libCache.delete(id);
  diskSizeCache.delete(id);
}

export function closeAllLibraries() {
  for (const id of [...libCache.keys()]) closeLibrary(id);
}

function safeRel(p) {
  const norm = path.normalize(String(p || '')).replaceAll('\\', '/').replace(/^\/+/, '');
  if (norm.startsWith('..') || norm.includes('/../')) throw Object.assign(new Error('Bad upload path'), { status: 400 });
  return norm || 'file';
}

const jobs = new Map();

function startImport({ sources, name, cleanup = null }) {
  const id = crypto.randomUUID();
  const job = { id, status: 'running', phase: 'Starting', pct: 0, logs: [], startedAt: Date.now() };
  jobs.set(id, job);
  const log = (msg) => {
    job.logs.push(`${new Date().toLocaleTimeString('en-US', { hour12: false })}  ${msg}`);
    if (job.logs.length > 300) job.logs.shift();
    job.message = msg;
  };
  (async () => {
    try {
      const res = await buildLibrary({
        sources, name,
        log,
        onProgress: ({ phase, pct, message }) => {
          job.phase = phase;
          job.pct = pct;
          if (message) job.message = message;
        },
      });
      job.status = 'done';
      job.pct = 1;
      job.phase = 'Done';
      job.library = res.id;
      job.meta = res.meta;
      diskSizeCache.delete(res.id);
      if (cleanup) rmrf(cleanup);
      setTimeout(() => jobs.delete(id), 1000 * 60 * 30);
    } catch (err) {
      job.status = 'error';
      job.error = err.message;
      log(`Error: ${err.message}`);
      if (cleanup) rmrf(cleanup);
    }
  })();
  return job;
}

function contentType(file) {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.resolve(APP, '.' + rel);
  if (!file.startsWith(APP + path.sep)) return send(res, 403, 'Forbidden');
  let st;
  try { st = fs.statSync(file); } catch { return send(res, 404, 'Not found'); }
  if (st.isDirectory()) return send(res, 404, 'Not found');
  const ext = path.extname(file);
  const cache = ['.html', '.js', '.mjs', '.css'].includes(ext) ? 'no-cache' : 'public, max-age=3600';
  res.writeHead(200, {
    'Content-Type': contentType(file), 'Content-Length': st.size, 'Cache-Control': cache,
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(file).pipe(res);
}

function serveArtifactFile(res, lib, rel) {
  const file = path.resolve(lib.dir, 'artifacts', rel);
  const root = path.resolve(lib.dir, 'artifacts') + path.sep;
  if (!file.startsWith(root)) return send(res, 403, 'Forbidden');
  let st;
  try { st = fs.statSync(file); } catch { return send(res, 404, 'Not found'); }
  if (st.isDirectory()) return send(res, 404, 'Not found');
  res.writeHead(200, {
    'Content-Type': contentType(file), 'Content-Length': st.size,
    'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(file).pipe(res);
}

function resolveExportEntries(body, url, { maxRead = 5000 } = {}) {
  const defaultLibId = body.lib || url?.searchParams?.get('lib') || listLibraries()[0]?.library?.id;
  if (Array.isArray(body.items) && body.items.length) {
    const refs = [];
    const seen = new Set();
    let singleIndex = null;
    const libIds = new Set();
    let totalMessages = 0;
    for (const item of body.items.slice(0, 5000)) {
      if (!item || typeof item.id !== 'string') continue;
      const libId = item.lib || defaultLibId;
      const key = `${libId}:${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const lib = openLibrary(libId);
      const index = getIndex(lib);
      const c = index.chats.find((x) => x.id === item.id);
      if (!c) continue;
      libIds.add(libId);
      singleIndex = index;
      totalMessages += c.msgs || 0;
      refs.push({ lib, c });
    }
    const entries = refs.slice(0, maxRead).map(({ lib, c }) => ({
      index: c, chat: readChat(lib.dir, c.file), libName: lib.meta?.library?.name || lib.id,
    }));
    return { entries, index: libIds.size === 1 ? singleIndex : null, totalCount: refs.length, totalMessages };
  }
  const lib = openLibrary(defaultLibId);
  const index = getIndex(lib);
  const ids = Array.isArray(body.ids) ? body.ids.filter((x) => typeof x === 'string').slice(0, 5000) : [];
  if (!ids.length && !body.all) return { entries: [], index, totalCount: 0, totalMessages: 0, emptyError: true };
  const selected = ids.length ? index.chats.filter((c) => ids.includes(c.id)) : index.chats;
  const totalMessages = selected.reduce((n, c) => n + (c.msgs || 0), 0);
  const libName = lib.meta?.library?.name || lib.id;
  const entries = selected.slice(0, maxRead).map((c) => ({ index: c, chat: readChat(lib.dir, c.file), libName }));
  return { entries, index, totalCount: selected.length, totalMessages };
}

async function handleExportEstimate(req, res, url) {
  const body = await readJsonBody(req);
  const format = ['md', 'txt', 'json', 'html'].includes(body.format) ? body.format : 'md';
  const maxRead = format === 'html' ? 30 : 180;
  const { entries, index, totalCount, totalMessages, emptyError } = resolveExportEntries(body, url, { maxRead });
  if (emptyError || !entries.length) return sendJson(res, 400, { error: 'No conversations selected' });
  const options = body.options && typeof body.options === 'object' ? body.options : {};
  const single = !!body.single && totalCount === 1;
  const mode = body.copy ? 'copy' : single ? 'single' : 'zip';
  const est = estimateExport({ entries, totalCount, totalMessages, index, format, options, mode });
  return sendJson(res, 200, est);
}

async function handleExport(req, res, url) {
  const body = await readJsonBody(req);
  const { entries, index, emptyError } = resolveExportEntries(body, url);
  if (emptyError || !entries.length) return sendJson(res, 400, { error: 'No conversations selected' });
  const format = ['md', 'txt', 'json', 'html'].includes(body.format) ? body.format : 'md';
  const options = body.options && typeof body.options === 'object' ? body.options : {};
  const copy = !!body.copy;
  const single = !!body.single && entries.length === 1;
  const out = buildExport({
    entries, index, format, options,
    mode: copy ? 'copy' : single ? 'single' : 'zip',
  });
  if (copy) {
    const text = out.text || '';
    return send(res, 200, text, {
      'Content-Type': out.mime || 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Length': Buffer.byteLength(text),
      'X-Word-Count': countWords(text),
    });
  }
  let name;
  if (single) {
    const c = entries[0]?.index;
    const base = (c?.title || 'conversation').replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 70) || 'conversation';
    name = `${base}.${out.ext}`;
  } else name = out.name || `claude-archive-${new Date().toISOString().slice(0, 10)}.${out.ext}`;
  send(res, 200, out.data, {
    'Content-Type': out.mime,
    'Content-Disposition': `attachment; filename="${name.replaceAll('"', '')}"`,
    'Cache-Control': 'no-store',
  });
}

async function handleImportUpload(req, res, url) {
  const jobId = String(url.searchParams.get('job') || '').replace(/[^a-z0-9-]/gi, '');
  if (!jobId) throw Object.assign(new Error('Missing job id'), { status: 400 });
  const rel = safeRel(url.searchParams.get('path') || url.searchParams.get('name') || 'file');
  const dir = path.join(UPLOADS, jobId);
  ensureDir(dir);
  const dest = path.resolve(dir, rel);
  if (!dest.startsWith(path.resolve(dir) + path.sep)) throw Object.assign(new Error('Bad upload path'), { status: 400 });
  ensureDir(path.dirname(dest));
  const size = await new Promise((resolve, reject) => {
    let n = 0;
    const out = fs.createWriteStream(dest);
    req.on('data', (c) => { n += c.length; });
    req.pipe(out);
    out.on('finish', () => resolve(n));
    out.on('error', reject);
    req.on('error', reject);
  });
  sendJson(res, 200, { ok: true, size, path: rel });
}

async function route(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    if (p === '/api/bootstrap') return sendJson(res, 200, apiBootstrap(url));
    if (p === '/api/search') return sendJson(res, 200, handleSearch(url), { 'X-Search': '1' });
    if (p === '/api/export/estimate' && req.method === 'POST') return await handleExportEstimate(req, res, url);
    if (p === '/api/export' && req.method === 'POST') return await handleExport(req, res, url);
    if (p === '/api/libraries/delete' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const id = String(body.id || '');
      if (!id || !VALID_LIB_ID.test(id) || id.includes('..')) return sendJson(res, 400, { error: 'Bad library id' });
      closeLibrary(id);
      removeLibrary(id);
      return sendJson(res, 200, { ok: true, bootstrap: apiBootstrap(new URL('http://x/api/bootstrap')) });
    }
    if (p === '/api/libraries/reveal' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const baseLibs = getLibrariesDir();
      ensureDir(baseLibs);
      if (body.root) {
        revealInFileManager(baseLibs, { openFolder: true });
        return sendJson(res, 200, { ok: true, path: baseLibs });
      }
      const id = String(body.id || '');
      if (!id || !VALID_LIB_ID.test(id) || id.includes('..')) return sendJson(res, 400, { error: 'Bad library id' });
      const target = path.resolve(baseLibs, id);
      if (!target.startsWith(path.resolve(baseLibs) + path.sep) || !fs.existsSync(target)) {
        return sendJson(res, 404, { error: 'Library folder not found' });
      }
      revealInFileManager(target, { openFolder: false });
      return sendJson(res, 200, { ok: true, path: target });
    }
    if (p === '/api/import/upload' && req.method === 'POST') return await handleImportUpload(req, res, url);
    if (p === '/api/import/start' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const jobId = String(body.job || '').replace(/[^a-z0-9-]/gi, '');
      const dir = path.join(UPLOADS, jobId);
      if (!jobId || !fs.existsSync(dir)) return sendJson(res, 400, { error: 'Upload not found' });
      const job = startImport({ sources: [dir], name: body.name || '', cleanup: dir });
      return sendJson(res, 200, { id: job.id });
    }
    if (p === '/api/import/scan' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const rawList = Array.isArray(body.paths) && body.paths.length
        ? body.paths.map((x) => String(x || '').trim()).filter(Boolean)
        : [String(body.path || '').trim()].filter(Boolean);
      const existing = rawList.filter((s) => fs.existsSync(s));
      if (!existing.length) return sendJson(res, 400, { error: 'Path does not exist' });
      const job = startImport({ sources: existing, name: body.name || '' });
      return sendJson(res, 200, { id: job.id });
    }
    if (p === '/api/import/status') {
      const job = jobs.get(url.searchParams.get('id'));
      if (!job) return sendJson(res, 404, { error: 'Job not found' });
      return sendJson(res, 200, {
        id: job.id, status: job.status, phase: job.phase, pct: job.pct,
        message: job.message || '', logs: job.logs.slice(-60), library: job.library || null,
        error: job.error || null, elapsed: (Date.now() - job.startedAt) / 1000,
      });
    }
    if (p === '/api/index') {
      const lib = openLibrary(activeLib(url));
      if (!lib.indexGz) {
        const raw = fs.readFileSync(path.join(lib.dir, 'index.json'));
        lib.indexGz = zlib.gzipSync(raw, { level: 6 });
      }
      return sendCompressedJson(res, lib.indexGz, { cache: 'private, max-age=60' });
    }
    if (p.startsWith('/api/chat/')) {
      const lib = openLibrary(activeLib(url));
      const id = decodeURIComponent(p.slice('/api/chat/'.length));
      const index = getIndex(lib);
      const c = index.chats.find((x) => x.id === id);
      if (!c) return sendJson(res, 404, { error: 'Conversation not found' });
      const file = path.join(lib.dir, 'chats', c.file);
      const buf = fs.readFileSync(file);
      return sendCompressedJson(res, buf, { cache: 'private, max-age=300' });
    }
    if (p === '/api/projects') {
      const lib = openLibrary(activeLib(url));
      return sendLibraryJson(res, lib, 'projects.json');
    }
    if (p === '/api/memories') {
      const lib = openLibrary(activeLib(url));
      return sendLibraryJson(res, lib, 'memories.json');
    }
    if (p === '/api/artifacts') {
      const lib = openLibrary(activeLib(url));
      return sendLibraryJson(res, lib, 'artifacts.json');
    }
    if (p === '/api/account') {
      const lib = openLibrary(activeLib(url));
      return sendLibraryJson(res, lib, 'account.json');
    }
    if (p.startsWith('/api/artifact-file/')) {
      const parts = p.slice('/api/artifact-file/'.length).split('/');
      const libId = parts.shift();
      const lib = openLibrary(libId);
      return serveArtifactFile(res, lib, parts.map(decodeURIComponent).join('/'));
    }
    if (p === '/api/health') return sendJson(res, 200, { ok: true });
    if (p.startsWith('/api/')) return sendJson(res, 404, { error: 'Unknown API endpoint' });
    return serveStatic(req, res, url);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    if (!res.headersSent) sendJson(res, status, { error: err.message || 'Server error' });
    else res.end();
  }
}

export function createAppServer() {
  return http.createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    route(req, res);
  });
}

export async function startServer({ port = 4173, host = '127.0.0.1', open = false, dataDir = null, onReveal = null } = {}) {
  configurePaths({ dataDir, onReveal });
  ensureDir(LIBS);
  ensureDir(UPLOADS);
  const server = createAppServer();
  let chosen = port;
  for (let i = 0; i < 20; i++) {
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(chosen, host, () => { server.off('error', reject); resolve(); });
      });
      break;
    } catch (err) {
      if (err.code !== 'EADDRINUSE' || i === 19) throw err;
      chosen++;
    }
  }
  chosen = server.address()?.port || chosen;
  const url = `http://${host}:${chosen}/`;
  console.log(`\n  Claude Archive  →  ${url}\n  ${listLibraries().length} library(ies), press Ctrl+C to stop\n`);
  if (open) {
    const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
    const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
    import('node:child_process').then(({ spawn }) => {
      try { spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref(); } catch {}
    });
  }
  // Warm fuzzy-search vocabulary in the background so the first typo search is instant.
  setTimeout(() => {
    const lib = listLibraries()[0];
    if (!lib) return;
    try { getSearch(openLibrary(lib.library.id)).ensureVocab(); } catch {}
  }, 2500);
  return { server, port: chosen, url };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const arg = (name, fallback) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : fallback;
  };
  startServer({
    port: Number(arg('--port', process.env.PORT || 4173)),
    host: arg('--host', '127.0.0.1'),
    open: argv.includes('--open') || process.env.OPEN === '1',
  }).catch((err) => { console.error(err); process.exit(1); });
}
