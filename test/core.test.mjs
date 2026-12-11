import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { buildLibrary, listLibraries, setLibrariesDir } from '../lib/importer.mjs';
import { countWords, estimateExport } from '../lib/export.mjs';
import { startServer, configurePaths, closeAllLibraries } from '../server.mjs';

const require = createRequire(import.meta.url);
const {
  getAppParentDir,
  normalizeDataDir,
  resolveDataDir,
  isStorageReachable,
  saveDataDirConfig,
} = require('../lib/storage.cjs');

function makeFixtureExport(dir, { accountName, convs }) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'users.json'), JSON.stringify([
    { uuid: `u-${accountName.toLowerCase()}`, full_name: accountName, email_address: `${accountName.toLowerCase()}@example.test` },
  ]));
  fs.writeFileSync(path.join(dir, 'conversations.json'), JSON.stringify(convs));
}

const CONV_A = {
  uuid: 'conv-alpha-1',
  name: 'Alpha architecture notes',
  created_at: '2026-03-10T10:00:00Z',
  updated_at: '2026-03-10T10:15:00Z',
  chat_messages: [
    {
      uuid: 'm1',
      sender: 'human',
      created_at: '2026-03-10T10:00:00Z',
      content: [{ type: 'text', text: 'Explain how quantum widgets work in production.' }],
      attachments: [
        { file_name: 'notes.txt', file_size: 42, file_type: 'text', extracted_content: 'extra attached context words here for testing' },
      ],
    },
    {
      uuid: 'm2',
      sender: 'assistant',
      created_at: '2026-03-10T10:01:00Z',
      content: [
        { type: 'thinking', thinking: 'Let me reason carefully step by step about widgets and caching.' },
        { type: 'tool_use', name: 'web_search', input: { query: 'quantum widget benchmarks 2026 production throughput' } },
        { type: 'tool_result', name: 'web_search', content: [{ type: 'text', text: 'Benchmark result one two three four five six seven eight nine ten eleven twelve.' }] },
        { type: 'text', text: 'Quantum widgets run locally with SQLite full-text search.' },
      ],
    },
  ],
};

const CONV_B = {
  uuid: 'conv-beta-1',
  name: 'Beta widget checklist',
  created_at: '2026-05-12T12:00:00Z',
  updated_at: '2026-05-12T12:30:00Z',
  chat_messages: [
    {
      uuid: 'm3',
      sender: 'human',
      created_at: '2026-05-12T12:00:00Z',
      content: [{ type: 'text', text: 'Review our quantum widget checklist before shipping.' }],
    },
    {
      uuid: 'm4',
      sender: 'assistant',
      created_at: '2026-05-12T12:05:00Z',
      content: [{ type: 'text', text: 'Everything on the beta checklist is verified.' }],
    },
  ],
};

test('multi-archive search, export size estimator, copy-import, and reveal/delete APIs', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-test-'));
  const dataDir = path.join(tmpRoot, 'appdata');
  const exportA = path.join(tmpRoot, 'export-a');
  const exportB = path.join(tmpRoot, 'export-b');
  let srv = null;

  try {
    makeFixtureExport(exportA, { accountName: 'Alpha', convs: [CONV_A] });
    makeFixtureExport(exportB, { accountName: 'Beta', convs: [CONV_B] });

    const revealed = [];
    srv = await startServer({
      port: 0,
      host: '127.0.0.1',
      open: false,
      dataDir,
      onReveal: (p, opts) => revealed.push({ p, opts }),
    });

    const libA = await buildLibrary({ sources: [exportA], name: 'Alpha' });
    const libB = await buildLibrary({ sources: [exportB], name: 'Beta' });

    assert.equal(listLibraries().length, 2);

    // 1. Multi-archive search (all vs single)
    const allRes = await (await fetch(`${srv.url}api/search?q=quantum+widget&libs=all`)).json();
    assert.equal(allRes.searchedLibs.length, 2);
    assert.equal(allRes.groups.length, 2);
    const libIds = new Set(allRes.groups.map((g) => g.libId));
    assert.deepEqual(libIds, new Set([libA.id, libB.id]));

    const onlyARes = await (await fetch(`${srv.url}api/search?q=quantum+widget&libs=${encodeURIComponent(libA.id)}`)).json();
    assert.equal(onlyARes.searchedLibs.length, 1);
    assert.equal(onlyARes.groups.length, 1);
    assert.equal(onlyARes.groups[0].libId, libA.id);

    // 2. Export size estimator with & without tool calls
    const estFull = await (await fetch(`${srv.url}api/export/estimate?lib=${encodeURIComponent(libA.id)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ids: ['conv-alpha-1'],
        format: 'md',
        single: true,
        options: { thinking: true, tools: true, attachments: true, meta: true },
      }),
    })).json();

    const estNoTools = await (await fetch(`${srv.url}api/export/estimate?lib=${encodeURIComponent(libA.id)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ids: ['conv-alpha-1'],
        format: 'md',
        single: true,
        options: { thinking: true, tools: false, attachments: true, meta: true },
      }),
    })).json();

    assert.ok(estFull.current.words > estNoTools.current.words, 'excluding tools must reduce word count');
    assert.ok(estFull.deltas.tools.words > 0, 'tools delta should report positive words');
    assert.ok(estFull.deltas.thinking.words > 0, 'thinking delta should report positive words');
    assert.ok(estFull.deltas.attachments.words > 0, 'attachments delta should report positive words');
    assert.ok(estNoTools.saved.words > 0 && estNoTools.saved.pct > 0, 'savings should be positive');

    // Cross-archive export using items[]
    const crossEst = await (await fetch(`${srv.url}api/export/estimate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ lib: libA.id, id: 'conv-alpha-1' }, { lib: libB.id, id: 'conv-beta-1' }],
        format: 'md',
        options: { thinking: false, tools: false, attachments: false, meta: false },
      }),
    })).json();
    assert.equal(crossEst.conversations, 2);
    assert.equal(crossEst.isZip, true);

    // Copy export returns X-Word-Count matching estimate
    const copyRes = await fetch(`${srv.url}api/export?lib=${encodeURIComponent(libA.id)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ids: ['conv-alpha-1'],
        format: 'md',
        copy: true,
        single: true,
        options: { thinking: true, tools: false, attachments: true, meta: true },
      }),
    });
    const copyText = await copyRes.text();
    assert.equal(Number(copyRes.headers.get('x-word-count')), estNoTools.current.words);
    assert.equal(countWords(copyText), estNoTools.current.words);

    // 3. Reveal individual archive + path traversal guard
    const revOk = await fetch(`${srv.url}api/libraries/reveal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: libA.id }),
    });
    assert.equal(revOk.status, 200);
    assert.equal(revealed.length, 1);
    assert.ok(revealed[0].p.endsWith(libA.id));

    const revBad = await fetch(`${srv.url}api/libraries/reveal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: '../evil' }),
    });
    assert.equal(revBad.status, 400);

    // Reject dot-only IDs and cross-origin / non-JSON CSRF attempts
    const delDot = await fetch(`${srv.url}api/libraries/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: '..' }),
    });
    assert.equal(delDot.status, 400);

    const csrfRes = await fetch(`${srv.url}api/libraries/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ id: libA.id }),
    });
    assert.equal(csrfRes.status, 403);

    const formCsrf = await fetch(`${srv.url}api/libraries/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ id: libA.id }),
    });
    assert.equal(formCsrf.status, 415);

    // CJK word count + sampled estimate scaling
    assert.equal(countWords('你好世界 hello world'), 6);
    const scaledEst = estimateExport({
      entries: [{ index: { id: 'c1', msgs: 2 }, chat: { id: 'c1', title: 'T', messages: [{ role: 'user', blocks: [{ type: 'text', text: 'one two three four five' }] }] } }],
      totalCount: 200,
      totalMessages: 400,
      format: 'md',
      mode: 'zip',
    });
    assert.equal(scaledEst.sampled, true);
    assert.equal(scaledEst.conversations, 200);
    assert.equal(scaledEst.messages, 400);
    assert.ok(scaledEst.current.words >= 1000, 'sampled estimate should scale up');

    // 4. Copy-import an already-built library folder into a fresh dataDir
    const dataDir2 = path.join(tmpRoot, 'appdata-2');
    setLibrariesDir(path.join(dataDir2, 'libraries'));
    const copied = await buildLibrary({ sources: [libA.dir], name: 'Alpha Copy' });
    assert.equal(copied.meta.library.name, 'Alpha Copy');
    assert.equal(copied.meta.counts.chats, 1);
    assert.ok(fs.existsSync(path.join(copied.dir, 'index.db')));

    // Restore original dataDir and delete libB cleanly
    setLibrariesDir(path.join(dataDir, 'libraries'));
    const delRes = await (await fetch(`${srv.url}api/libraries/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: libB.id }),
    })).json();
    assert.equal(delRes.ok, true);
    assert.equal(delRes.bootstrap.libraries.length, 1);
    assert.equal(fs.existsSync(libB.dir), false);
  } finally {
    closeAllLibraries();
    srv?.server?.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('desktop icon assets exist and have valid PNG/ICO headers', () => {
  const png = fs.readFileSync(path.resolve('build/icon.png'));
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 1024);
  assert.equal(png.readUInt32BE(20), 1024);

  const ico = fs.readFileSync(path.resolve('build/icon.ico'));
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.ok(ico.readUInt16LE(4) >= 6, 'ICO should embed 6 resolution frames');
});

test('portable storage resolution, ExFAT-safe SQLite journal mode, and runtime dataDir switching', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-portable-'));
  const appParent = path.join(tmpRoot, 'external-app');
  const userData = path.join(tmpRoot, 'user-data');
  const extData = path.join(tmpRoot, 'ext-storage');
  const exportDir = path.join(tmpRoot, 'raw-export');
  fs.mkdirSync(appParent, { recursive: true });
  fs.mkdirSync(userData, { recursive: true });

  try {
    // 1. Storage path normalization & resolution precedence
    assert.equal(normalizeDataDir(path.join(extData, 'libraries')), path.resolve(extData));
    assert.equal(
      getAppParentDir({ isPackaged: true, platform: 'darwin', exePath: '/Volumes/T7code/Claude Archive/Claude Archive.app/Contents/MacOS/Claude Archive', devRoot: '/tmp' }),
      '/Volumes/T7code/Claude Archive',
    );
    assert.equal(
      isStorageReachable('/Volumes/definitely-not-mounted-vol-xyz/Claude Archive', 'darwin'),
      false,
    );
    assert.equal(isStorageReachable(extData, process.platform, { writable: true }), true);

    // Default fallback
    assert.equal(resolveDataDir({ isPackaged: true, appParentDir: appParent, userDataDir: userData }).dir, path.resolve(userData));

    // User config overrides default
    saveDataDirConfig(path.join(userData, 'config.json'), path.join(extData, 'libraries'));
    assert.equal(resolveDataDir({ isPackaged: true, appParentDir: appParent, userDataDir: userData }).dir, path.resolve(extData));

    // Sibling libraries/ next to packaged app overrides user config
    fs.mkdirSync(path.join(appParent, 'libraries'), { recursive: true });
    assert.equal(resolveDataDir({ isPackaged: true, appParentDir: appParent, userDataDir: userData }).source, 'portable-sibling');

    // Sibling claude-archive.json overrides sibling libraries/
    saveDataDirConfig(path.join(appParent, 'claude-archive.json'), extData);
    const fromPortable = resolveDataDir({ isPackaged: true, appParentDir: appParent, userDataDir: userData });
    assert.equal(fromPortable.source, 'portable-config');
    assert.equal(fromPortable.dir, path.resolve(extData));

    // Env var overrides everything
    const fromEnv = resolveDataDir({ envDataDir: userData, isPackaged: true, appParentDir: appParent, userDataDir: userData });
    assert.equal(fromEnv.source, 'env');
    assert.equal(fromEnv.dir, path.resolve(userData));

    // 2. Newly built library uses DELETE journal mode (no WAL/SHM sidecars for ExFAT safety)
    makeFixtureExport(exportDir, { accountName: 'Portable', convs: [CONV_B] });
    setLibrariesDir(path.join(userData, 'libraries'));
    const built = await buildLibrary({ sources: [exportDir], name: 'Portable' });
    const builtHdr = fs.readFileSync(path.join(built.dir, 'index.db')).subarray(0, 20);
    assert.equal(builtHdr[18], 1, 'built index.db must not stay in WAL mode');
    assert.equal(builtHdr[19], 1, 'built index.db must not stay in WAL mode');
    assert.equal(fs.existsSync(path.join(built.dir, 'index.db-wal')), false);

    // 3. Copying an older WAL-mode library checkpoints and converts it to DELETE mode
    const walDb = new DatabaseSync(path.join(built.dir, 'index.db'));
    walDb.exec('PRAGMA journal_mode = WAL;');
    walDb.close();
    const walHdr = fs.readFileSync(path.join(built.dir, 'index.db')).subarray(0, 20);
    assert.equal(walHdr[18], 2, 'fixture index.db should be in WAL mode before copy');

    setLibrariesDir(path.join(extData, 'libraries'));
    const copied = await buildLibrary({ sources: [built.dir], name: 'Portable Copy' });
    const copiedHdr = fs.readFileSync(path.join(copied.dir, 'index.db')).subarray(0, 20);
    assert.equal(copiedHdr[18], 1, 'copied index.db must be converted out of WAL mode');
    assert.equal(copiedHdr[19], 1, 'copied index.db must be converted out of WAL mode');

    // 4. Runtime configurePaths hot-switches dataDir cleanly
    configurePaths({ dataDir: userData });
    assert.equal(listLibraries().map((l) => l.library.id).includes(built.id), true);
    configurePaths({ dataDir: extData });
    assert.equal(listLibraries().map((l) => l.library.id).includes(copied.id), true);
  } finally {
    closeAllLibraries();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
