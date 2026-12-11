export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function fmtExact(n) {
  if (n == null || Number.isNaN(n)) return '—';
  return Math.round(Number(n)).toLocaleString('en-US');
}

export function fmtNum(n) {
  if (n == null || Number.isNaN(n)) return '—';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace('.0', '') + 'M';
  if (n >= 10_000) return Math.round(n / 1000) + 'k';
  return Number(n).toLocaleString('en-US');
}

export function fmtBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 10 ? 0 : 1)} ${u[i]}`;
}

export function fmtDate(iso, opts = {}) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: opts.year === false ? undefined : 'numeric' });
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16).replace('T', ' ');
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export function fmtRelative(iso) {
  if (!iso) return '';
  const d = new Date(iso).getTime();
  if (Number.isNaN(d)) return '';
  const diff = Date.now() - d;
  const min = 60000, hour = 3600000, day = 86400000;
  if (diff < min) return 'just now';
  if (diff < hour) return `${Math.floor(diff / min)}m ago`;
  if (diff < day) return `${Math.floor(diff / hour)}h ago`;
  if (diff < day * 30) return `${Math.floor(diff / day)}d ago`;
  return fmtDate(iso);
}

export function monthLabel(m) {
  if (!m) return '';
  const [y, mo] = m.split('-');
  return new Date(Number(y), Number(mo) - 1, 1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
}

export function debounce(fn, ms = 200) {
  let t;
  const wrapped = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
}

export function rafThrottle(fn) {
  let queued = false;
  let lastArgs;
  return (...args) => {
    lastArgs = args;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fn(...lastArgs); });
  };
}

export function plural(n, one, many = one + 's') {
  return `${fmtNum(n)} ${n === 1 ? one : many}`;
}

export function parseDate(s) {
  const t = new Date(s).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/** Fuzzy subsequence score. Higher is better; returns 0 for no match. */
export function fuzzyScore(query, text) {
  const q = String(query || '').trim().toLowerCase();
  const t = String(text || '').toLowerCase();
  if (!q) return 1;
  if (!t) return 0;
  const words = q.split(/\s+/).filter(Boolean);
  let total = 0;
  let idx = 0;
  for (const w of words) {
    const at = t.indexOf(w, idx);
    if (at >= 0) {
      let score = 100 + w.length * 8;
      if (at === 0 || /[\s\-_/(]/.test(t[at - 1])) score += 50;
      if (t === w) score += 40;
      total += score;
      idx = at + w.length;
      continue;
    }
    let qi = 0, last = -1, gaps = 0, consec = 0, bestConsec = 0;
    for (let i = 0; i < t.length && qi < w.length; i++) {
      if (t[i] === w[qi]) {
        if (last === i - 1) consec++; else consec = 1;
        bestConsec = Math.max(bestConsec, consec);
        if (last >= 0) gaps += i - last - 1;
        last = i; qi++;
      }
    }
    if (qi < w.length) return 0;
    total += 30 + w.length * 4 + bestConsec * 6 - Math.min(gaps, 30);
  }
  return Math.max(1, total);
}

export function highlight(text, terms) {
  const safe = esc(text);
  if (!terms?.length) return safe;
  const cleaned = [...new Set(terms.map((t) => String(t).toLowerCase()).filter((t) => t.length > 1))]
    .sort((a, b) => b.length - a.length).slice(0, 12);
  if (!cleaned.length) return safe;
  const pattern = cleaned.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  if (!pattern) return safe;
  try {
    return safe.replace(new RegExp(`(${pattern})`, 'gi'), '<mark>$1</mark>');
  } catch { return safe; }
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return ok;
}

export function slugFileName(s, ext) {
  const base = String(s || 'untitled').replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().replace(/\s+/g, '-').slice(0, 80) || 'untitled';
  return `${base}.${ext}`;
}

export function hashFor(path) { return `#/${path.replace(/^\/+/, '')}`; }

export function navigate(path, { replace = false } = {}) {
  const hash = String(path).startsWith('#') ? String(path) : hashFor(path);
  if (replace) history.replaceState(null, '', hash);
  else location.hash = hash;
}

export function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean).map(decodeURIComponent);
  const query = new URLSearchParams(queryPart || '');
  return {
    path: '/' + segments.join('/'),
    segments, query,
  };
}

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
export const modKey = isMac ? '⌘' : 'Ctrl';

export function plainPreview(s, max = 200) {
  return String(s || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[#>*+\-\d.\s]+/gm, ' ')
    .replace(/[*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function iconForSource(source) {
  return source === 'design' ? 'spark' : 'chats';
}

export function scrollTop(el) { el?.scrollTo({ top: 0, behavior: 'instant' }); }
