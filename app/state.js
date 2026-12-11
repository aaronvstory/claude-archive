import { getBootstrap, getIndex, setLibrary } from './api.js?v=20261212a';

const LS = {
  theme: 'ca.theme', collapsed: 'ca.collapsed', lib: 'ca.lib',
  list: 'ca.list', reader: 'ca.reader',
};
const read = (k, fallback) => {
  try { const v = localStorage.getItem(k); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
};
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

export const S = {
  boot: null,
  libId: null,
  meta: null,
  chats: [],
  chatMap: new Map(),
  selection: new Set(),
  pins: new Set(),
  theme: read(LS.theme, window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark'),
  collapsed: read(LS.collapsed, false),
  list: Object.assign({ q: '', sort: 'updated', year: 'all', attachments: false, starred: false, empty: false, compact: false }, read(LS.list, {})),
  reader: Object.assign({ tools: 'collapsed', thinking: 'collapsed' }, read(LS.reader, {})),
  viewState: {},
  chatCache: new Map(),
  projects: null,
  memories: null,
  artifacts: null,
  account: null,
  navOrder: null,
  currentRoute: null,
  cleanup: null,
};

export function persistList() { write(LS.list, S.list); }
export function persistReader() { write(LS.reader, S.reader); }
export function persistCollapsed() { write(LS.collapsed, S.collapsed); }
export function setTheme(theme) {
  S.theme = theme;
  document.documentElement.dataset.theme = theme;
  write(LS.theme, theme);
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme === 'dark' ? 'dark light' : 'light dark');
}

export function pinsKey(lib = S.libId) { return `ca.pins.${lib || 'none'}`; }
export function loadPins() {
  S.pins = new Set(read(pinsKey(), []));
}
export function togglePin(id) {
  if (S.pins.has(id)) S.pins.delete(id); else S.pins.add(id);
  write(pinsKey(), [...S.pins]);
  return S.pins.has(id);
}

export function bootstrap() {
  return getBootstrap().then((boot) => {
    S.boot = boot;
    return boot;
  });
}

export async function loadLibrary(id) {
  const boot = S.boot || await bootstrap();
  const chosen = boot.libraries.find((l) => l.id === id) || boot.libraries.find((l) => l.id === boot.current) || boot.libraries[0];
  if (!chosen) {
    S.libId = null; S.meta = null; S.chats = []; S.chatMap.clear(); S.selection.clear();
    setLibrary(null);
    return false;
  }
  setLibrary(chosen.id);
  S.libId = chosen.id;
  write(LS.lib, chosen.id);
  const idx = await getIndex();
  S.meta = idx.meta;
  S.chats = idx.chats;
  S.chatMap = new Map(S.chats.map((c) => [c.id, c]));
  S.chatCache.clear();
  S.selection.clear();
  S.projects = S.memories = S.artifacts = S.account = null;
  loadPins();
  return true;
}

export function sortedChats() {
  return S.chats;
}

export function currentLibrary() {
  return S.boot?.libraries.find((l) => l.id === S.libId) || null;
}

export function chatById(id) {
  return S.chatMap.get(id) || null;
}

export function conversationUrl(id, messageIndex = null, libId = null) {
  const qs = new URLSearchParams();
  if (messageIndex != null) qs.set('m', String(messageIndex));
  if (libId && libId !== S.libId) qs.set('lib', libId);
  const tail = qs.toString();
  return `#/chats/${encodeURIComponent(id)}${tail ? `?${tail}` : ''}`;
}

export function selectedChats() {
  return S.chats.filter((c) => S.selection.has(c.id));
}

export function toggleSelect(id, force) {
  const on = force === undefined ? !S.selection.has(id) : force;
  if (on) S.selection.add(id); else S.selection.delete(id);
  return on;
}

export function selectionStats() {
  let msgs = 0, bytes = 0;
  for (const c of S.chats) if (S.selection.has(c.id)) { msgs += c.msgs; bytes += c.size; }
  return { count: S.selection.size, msgs, bytes };
}

export function filtersActive() {
  const f = S.list;
  return !!(f.q || f.year !== 'all' || f.attachments || f.starred || f.empty);
}

export function filterChats() {
  const f = S.list;
  const query = f.q.trim();
  let out = S.chats.filter((c) => {
    if (f.year !== 'all' && (c.created || '').slice(0, 4) !== f.year) return false;
    if (f.attachments && !c.attachments) return false;
    if (f.starred && !S.pins.has(c.id)) return false;
    if (f.empty && c.msgs > 0) return false;
    if (query) {
      return true; // scored below
    }
    return true;
  });
  if (query) {
    const { fuzzyScore } = window.__caUtil || {};
    // Imported lazily below to keep state dependency-free.
    out = out.map((c) => ({
      c,
      s: fuzzyScoreClient(query, `${c.title} ${c.preview} ${c.summary} ${c.project || ''}`),
    })).filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.c);
  }
  return out;
}

function fuzzyScoreClient(query, text) {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (t.includes(q)) return 1000 + t.indexOf(q) * -0.01;
  const words = q.split(/\s+/).filter(Boolean);
  let total = 0, idx = 0;
  for (const w of words) {
    const at = t.indexOf(w, idx);
    if (at >= 0) { total += 80 + w.length * 5; idx = at + w.length; continue; }
    let qi = 0, last = -1, gaps = 0, consec = 0, best = 0;
    for (let i = 0; i < t.length && qi < w.length; i++) {
      if (t[i] === w[qi]) {
        if (last === i - 1) consec++; else consec = 1;
        best = Math.max(best, consec);
        if (last >= 0) gaps += i - last - 1;
        last = i; qi++;
      }
    }
    if (qi < w.length) return 0;
    total += 20 + best * 5 - Math.min(gaps, 20);
  }
  return Math.max(1, total);
}

export function years() {
  const set = new Set();
  for (const c of S.chats) if (c.created) set.add(c.created.slice(0, 4));
  return [...set].sort().reverse();
}

export function visibleYears() {
  return years();
}
