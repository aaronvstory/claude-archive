import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildLibrary, listLibraries, removeLibrary } from './lib/importer.mjs';
import { SearchEngine } from './lib/search.mjs';
import { loadIndex, readChat, buildExport } from './lib/export.mjs';
import { readJson, ensureDir, rmrf } from './lib/util.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(ROOT, 'app');
const LIBS = path.join(ROOT, 'libraries');
const UPLOADS = path.join(ROOT, 'uploads');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json',
  '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
};
const encoder = new TextEncoder();

const libCache = new Map();
function openLibrary(id) {
  if (!id || !/^[a-z0-9._-]+$/i.test(id)) throw Object.assign(new Error('Bad library id'), { status: 400 });
  const dir = path.join(LIBS, id);
  const meta = readJson(path.join(dir, 'meta.json'));
  if (!meta) throw Object.assign(new Error('Library not found'), { status: 404 });
  let entry = libCache.get(id);
  if (!entry) {
    entry = { id, dir, meta, index: null, indexGz: null, search: null };
    libCache.set(id, entry);
    if (libCache.size > 4) {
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

async function readJsonBody(req) {
  const buf = await readBody(req);
  try { return JSON.parse(buf.toString('utf8') || '{}'); } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

const activeLib = (url) => url.searchParams.get('lib') || listLibraries()[0]?.library?.id || null;

function apiBootstrap(url) {
  const libs = listLibraries();
  const requested = url.searchParams.get('lib');
  const current = libs.find((l) => l.library.id === requested) || libs[0] || null;
  return {
    app: 'Claude Archive', version: 1,
    current: current ? current.library.id : null,
    meta: current || null,
    libraries: libs.map((l) => ({
      id: l.library.id, name: l.library.name, importedAt: l.importedAt,
      account: l.account, counts: l.counts, span: l.span, library: l.library,
      exportCreatedAt: l.exportCreatedAt,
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

function handleSearch(url) {
  const lib = openLibrary(activeLib(url));
  const q = (url.searchParams.get('q') || '').slice(0, 300).trim();
  if (!q) return { query: q, groups: [], hitCount: 0, terms: [], tookMs: 0 };
  const types = (url.searchParams.get('type') || 'all').split(',').filter((t) => t in KIND_MAP);
  const kinds = types.length === 1 ? KIND_MAP[types[0]] : null;
  const from = searchDate(url.searchParams.get('from'));
  const to = searchDate(url.searchParams.get('to'), true);
  const limit = Math.min(800, Math.max(20, Number(url.searchParams.get('limit')) || 500));
  const result = getSearch(lib).run(q, { kinds, from, to, limit });
  result.query = q;
  result.type = types[0] || 'all';
  result.groups = result.groups.slice(0, 120);
  return result;
}

function closeLibrary(id) {
  const entry = libCache.get(id);
  if (entry?.search) entry.search.close();
  libCache.delete(id);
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

async function handleExport(req, res) {
  const body = await readJsonBody(req);
  const lib = openLibrary(body.lib || listLibraries()[0]?.library?.id);
  const index = getIndex(lib);
  const ids = Array.isArray(body.ids) ? body.ids.filter((x) => typeof x === 'string').slice(0, 5000) : [];
  const format = ['md', 'txt', 'json', 'html'].includes(body.format) ? body.format : 'md';
  const options = body.options && typeof body.options === 'object' ? body.options : {};
  const copy = !!body.copy;
  const single = !!body.single && ids.length === 1;
  if (!ids.length && !body.all) return sendJson(res, 400, { error: 'No conversations selected' });
  const out = buildExport({
    libDir: lib.dir, index, ids, format, options,
    mode: copy ? 'copy' : single ? 'single' : 'zip',
  });
  if (copy) {
    const text = out.text || '';
    return send(res, 200, text, {
      'Content-Type': out.mime || 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Length': Buffer.byteLength(text),
    });
  }
  let name;
  if (single) {
    const c = index.chats.find((x) => x.id === ids[0]);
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
    if (p === '/api/export' && req.method === 'POST') return await handleExport(req, res);
    if (p === '/api/libraries/delete' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const id = body.id;
      if (!id) return sendJson(res, 400, { error: 'Missing id' });
      closeLibrary(id);
      removeLibrary(id);
      return sendJson(res, 200, { ok: true, bootstrap: apiBootstrap(new URL('http://x/api/bootstrap')) });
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
      const src = String(body.path || '').trim();
      if (!src || !fs.existsSync(src)) return sendJson(res, 400, { error: 'Path does not exist' });
      const job = startImport({ sources: [src], name: body.name || '' });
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

export async function startServer({ port = 4173, host = '127.0.0.1', open = false } = {}) {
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
