import { S, selectionStats, conversationUrl } from './state.js?v=20261212a';
import { exportChats, exportText, exportTextWithMeta, exportEstimate } from './api.js?v=20261212a';
import {
  esc, fmtNum, fmtExact, fmtBytes, downloadBlob, copyText, navigate, plural, fmtRelative, fuzzyScore, modKey, isMac,
} from './util.js?v=20261212a';
import { icon } from './icons.js?v=20261212a';

/* ── Toasts ─────────────────────────────────────────────────────── */
export function toast(message, type = 'ok', ms = 3200) {
  const root = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'error' : ''}`;
  el.innerHTML = `<span class="ti">${icon(type === 'error' ? 'alert' : 'check', 14)}</span><span>${esc(message)}</span>`;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(-4px)';
    el.style.transition = 'opacity .2s, transform .2s';
    setTimeout(() => el.remove(), 220);
  }, ms);
}

/* ── Modal ──────────────────────────────────────────────────────── */
export function openModal({ title, sub = '', bodyHTML = '', wide = false, footer = [], onMount, onClose } = {}) {
  const root = document.getElementById('modal-root');
  root.innerHTML = '';
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head">
        <div class="mh-main">
          <h2>${esc(title)}</h2>
          ${sub ? `<div class="mh-sub">${sub}</div>` : ''}
        </div>
        <button class="icon-btn modal-close" type="button" aria-label="Close">${icon('x', 15)}</button>
      </div>
      <div class="modal-body"></div>
      ${footer.length ? '<div class="modal-foot"></div>' : ''}
    </div>`;
  const modal = backdrop.querySelector('.modal');
  const body = modal.querySelector('.modal-body');
  body.innerHTML = bodyHTML;
  const foot = modal.querySelector('.modal-foot');
  if (foot) {
    foot.innerHTML = '<span class="spacer"></span>';
    footer.forEach((a, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn ${a.kind === 'primary' ? 'primary' : a.kind === 'danger' ? 'danger' : a.kind === 'ghost' ? 'ghost' : ''}`;
      b.innerHTML = a.label;
      b.onclick = async () => {
        const r = a.onClick ? await a.onClick({ close, modal, body }) : undefined;
        if (r !== false) close();
      };
      foot.appendChild(b);
      if (a.primary) setTimeout(() => b.focus(), 20);
    });
  }
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  };
  function close() {
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    onClose?.();
  }
  backdrop.querySelector('.modal-close').onclick = close;
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
  document.addEventListener('keydown', onKey);
  root.appendChild(backdrop);
  if (onMount) onMount({ body, modal, close });
  setTimeout(() => {
    const focusable = modal.querySelector('input:not([type=radio]):not([type=checkbox]), button.primary');
    focusable?.focus();
  }, 30);
  return { el: modal, body, close };
}

export function confirmModal({ title = 'Are you sure?', message = '', confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let answered = false;
    const { close } = openModal({
      title,
      bodyHTML: `<p style="color:var(--text-dim);font-size:13px;line-height:1.65;margin:2px 0 4px">${message}</p>`,
      footer: [
        { label: 'Cancel', kind: 'ghost', onClick: () => { answered = true; resolve(false); } },
        { label: confirmLabel, kind: danger ? 'danger' : 'primary', onClick: () => { answered = true; resolve(true); } },
      ],
      onClose: () => { if (!answered) resolve(false); },
    });
    void close;
  });
}

/* ── Selection bar ──────────────────────────────────────────────── */
export function renderSelectionBar() {
  const bar = document.getElementById('selection-bar');
  if (!bar) return;
  const st = selectionStats();
  if (!st.count) { bar.hidden = true; bar.innerHTML = ''; return; }
  bar.hidden = false;
  bar.innerHTML = `
    <span class="sel-count">${fmtNum(st.count)} selected</span>
    <span class="sel-sub">${fmtNum(st.msgs)} messages · ${fmtBytes(st.bytes)}</span>
    <span class="vrule"></span>
    <button class="btn small ghost" data-sel-clear>${icon('x', 13)} Clear</button>
    <button class="btn small" data-sel-copy>${icon('copy', 13)} Copy ${icon('down', 10)}</button>
    <button class="btn small primary" data-sel-export>${icon('download', 13)} Export</button>`;
  bar.querySelector('[data-sel-clear]').onclick = () => {
    S.selection.clear();
    renderSelectionBar();
    window.dispatchEvent(new CustomEvent('ca:selection'));
  };
  bar.querySelector('[data-sel-copy]').onclick = (e) => openCopyMenu(e.currentTarget, [...S.selection]);
  bar.querySelector('[data-sel-export]').onclick = () => openExportModal({ ids: [...S.selection] });
}

export async function copySelection(ids = [...S.selection], { format = 'md', options = {}, label = 'Markdown', items = null } = {}) {
  const count = items ? items.length : ids.length;
  if (!count) return;
  try {
    toast(`Preparing ${plural(count, 'conversation')}…`);
    const payload = items ? { items, format, options, single: count === 1 } : { ids, format, options, single: count === 1 };
    const { text, words, bytes } = await exportTextWithMeta(payload);
    if (!text) throw new Error('Nothing to copy');
    const ok = await copyText(text);
    if (!ok) throw new Error('Clipboard unavailable');
    const clean = options.tools === false ? ' · no tools' : '';
    const sizeBit = words ? `${fmtExact(words)} words · ${fmtBytes(bytes || text.length)}` : fmtBytes(bytes || text.length);
    toast(`Copied ${plural(count, 'conversation')} as ${label}${clean} (${sizeBit})`);
  } catch (err) {
    toast(err.message, 'error');
  }
}

let copyMenuClose = null;

/** Small anchored menu for copying in different formats / without tool output. */
export function openCopyMenu(anchor, ids, { single = false, items = null } = {}) {
  copyMenuClose?.();
  const count = items ? items.length : ids.length;
  if (!count) return;
  const menu = document.createElement('div');
  menu.className = 'copy-menu';
  const menuItems = [
    { key: 'md-full', icon: 'copy', title: 'Copy Markdown', sub: 'Everything, including tool calls', format: 'md', options: {} },
    { key: 'md-clean', icon: 'tool', title: 'Copy Markdown (no tools)', sub: 'Without tool calls & results', format: 'md', options: { tools: false } },
    { key: 'txt-clean', icon: 'file', title: 'Copy plain text (no tools)', sub: 'Plain text without tool output', format: 'txt', options: { tools: false } },
    { key: 'json', icon: 'hash', title: 'Copy JSON', sub: 'Lossless structured data', format: 'json', options: {} },
  ];
  menu.innerHTML = `<div class="copy-menu-head">${icon('copy', 12)} Copy ${single ? 'conversation' : `${count} conversations`}</div>
    ${menuItems.map((it, i) => `<button class="copy-menu-item" type="button" data-i="${i}" data-key="${it.key}">
      <span class="cm-icon">${icon(it.icon, 13)}</span>
      <span class="cm-main"><span class="cm-title">${it.title}</span><span class="cm-sub" data-cm-sub="${it.key}">${it.sub}</span></span>
    </button>`).join('')}`;
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let left = Math.min(innerWidth - mw - 9, Math.max(9, r.left));
  let top = r.bottom + 6;
  if (top + mh > innerHeight - 9) top = Math.max(9, r.top - mh - 6);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  const estCtrl = new AbortController();
  if (count <= 40) {
    const base = items ? { items, single: count === 1, copy: true } : { ids, single: count === 1, copy: true };
    Promise.all([
      exportEstimate({ ...base, format: 'md', options: { thinking: true, tools: true, attachments: true, meta: true } }, estCtrl.signal).catch(() => null),
      exportEstimate({ ...base, format: 'md', options: { thinking: true, tools: false, attachments: true, meta: true } }, estCtrl.signal).catch(() => null),
    ]).then(([fullEst, cleanEst]) => {
      if (!menu.isConnected) return;
      if (fullEst?.current) {
        const el = menu.querySelector('[data-cm-sub="md-full"]');
        if (el) el.textContent = `${fmtExact(fullEst.current.words)} words · ${fmtBytes(fullEst.current.bytes)}`;
      }
      if (cleanEst?.current) {
        const el = menu.querySelector('[data-cm-sub="md-clean"]');
        const saved = cleanEst.saved?.pct > 0 ? ` (−${cleanEst.saved.pct}%)` : '';
        if (el) el.textContent = `${fmtExact(cleanEst.current.words)} words · ${fmtBytes(cleanEst.current.bytes)}${saved}`;
      }
    });
  }

  const close = () => {
    estCtrl.abort();
    menu.remove();
    document.removeEventListener('mousedown', onDoc, true);
    document.removeEventListener('keydown', onKey, true);
    if (copyMenuClose === close) copyMenuClose = null;
  };
  const onDoc = (e) => { if (!menu.contains(e.target) && e.target !== anchor) close(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  setTimeout(() => {
    document.addEventListener('mousedown', onDoc, true);
    document.addEventListener('keydown', onKey, true);
  }, 0);
  menu.querySelectorAll('[data-i]').forEach((b) => {
    b.onclick = () => {
      const it = menuItems[Number(b.dataset.i)];
      close();
      copySelection(ids, { items, format: it.format, options: it.options, label: it.format === 'json' ? 'JSON' : it.format === 'txt' ? 'plain text' : 'Markdown' });
    };
  });
  copyMenuClose = close;
  return close;
}

/* ── Export ─────────────────────────────────────────────────────── */
const FORMATS = {
  md: { name: 'Markdown', sub: 'Readable .md · best for notes & Obsidian', ext: 'zip' },
  txt: { name: 'Plain text', sub: 'No formatting, easy to read anywhere', ext: 'zip' },
  json: { name: 'JSON', sub: 'Complete structured data, lossless', ext: 'json' },
  html: { name: 'HTML', sub: 'Self-contained web pages', ext: 'zip' },
};

const OPT_META = [
  { key: 'thinking', label: 'Thinking blocks' },
  { key: 'tools', label: 'Tool calls & results' },
  { key: 'attachments', label: 'Attachments' },
  { key: 'meta', label: 'Dates & metadata' },
];

export function openExportModal({ ids = [...S.selection], items = null, title = null, subtitle = null } = {}) {
  const hasItems = Array.isArray(items) && items.length > 0;
  ids = hasItems ? [] : ids.filter(Boolean);
  const count = hasItems ? items.length : ids.length;
  if (!count) { toast('Select at least one conversation first', 'error'); return; }
  const single = count === 1;
  const chat = single && !hasItems ? S.chatMap.get(ids[0]) : null;
  let format = 'md';
  let busy = false;
  let estCtrl = null;
  const estCache = new Map();

  const formatCards = Object.entries(FORMATS).map(([k, f]) => `
    <label class="option-card">
      <input type="radio" name="fmt" value="${k}" ${k === 'md' ? 'checked' : ''}>
      <span><span class="oc-title">${f.name}</span><span class="oc-sub">${f.sub}</span></span>
    </label>`).join('');

  const toggleRows = OPT_META.map((o) => `
    <label class="toggle-card" data-opt-card="${o.key}">
      <span class="tc-top">
        <input type="checkbox" data-opt="${o.key}" checked>
        <span class="tc-label">${o.label}</span>
      </span>
      <span class="tc-delta" data-delta="${o.key}">Measuring…</span>
    </label>`).join('');

  const bodyHTML = `
    <div class="export-section-title">Format</div>
    <div class="export-options">${formatCards}</div>
    <div class="export-section-title">Include <span class="export-presets">
      <button type="button" class="chip tiny" data-preset="full">Everything</button>
      <button type="button" class="chip tiny" data-preset="clean">No tool calls</button>
      <button type="button" class="chip tiny" data-preset="text">Messages only</button>
    </span></div>
    <div class="toggle-grid">${toggleRows}</div>
    <div class="export-summary" data-summary>
      <div class="es-row">
        <span class="es-label">Estimated output</span>
        <span class="es-metrics" data-metrics>Calculating size…</span>
      </div>
      <div class="es-sub" data-summary-sub></div>
    </div>
    <div class="export-hint" data-hint></div>`;

  const reqPayload = (opts) => (hasItems
    ? { items, format, options: opts, single }
    : { ids, format, options: opts, single, all: false });

  const { body, close } = openModal({
    title: title || (single ? 'Export conversation' : `Export ${plural(count, 'conversation')}`),
    sub: subtitle || (single ? esc(chat?.title || '') : `${fmtNum(count)} selected · toggle options to see exact word count & file size`),
    bodyHTML,
    onClose: () => { estCtrl?.abort(); },
    footer: [
      { label: 'Cancel', kind: 'ghost' },
      {
        label: `${icon('copy', 13)} Copy`,
        onClick: async ({ modal }) => {
          if (busy) return false;
          const opts = readOpts(modal);
          const btn = modal.querySelector('.modal-foot .btn:nth-last-child(2)');
          busy = true; btn.disabled = true; btn.innerHTML = 'Preparing…';
          try {
            const { text, words, bytes } = await exportTextWithMeta(reqPayload(opts));
            const ok = await copyText(text);
            if (!ok) throw new Error('Clipboard unavailable');
            toast(`Copied ${plural(count, 'conversation')} · ${fmtExact(words)} words · ${fmtBytes(bytes || text.length)}`);
            busy = false;
            return true;
          } catch (err) {
            toast(err.message, 'error'); busy = false; btn.disabled = false; btn.innerHTML = `${icon('copy', 13)} Copy`;
            return false;
          }
        },
      },
      {
        label: `${icon('download', 13)} Download`,
        kind: 'primary',
        onClick: async ({ modal }) => {
          if (busy) return false;
          const opts = readOpts(modal);
          const btn = modal.querySelector('.modal-foot .btn.primary');
          busy = true; btn.disabled = true; btn.innerHTML = 'Preparing…';
          try {
            const res = await exportChats(reqPayload(opts));
            const blob = await res.blob();
            const cd = res.headers.get('content-disposition') || '';
            const m = cd.match(/filename="([^"]+)"/);
            let name = m ? m[1] : single ? `${(chat?.title || 'conversation').replace(/[^\w\- ]+/g, '') || 'conversation'}.${format}` : `claude-archive.${FORMATS[format].ext}`;
            downloadBlob(blob, name);
            toast(`Downloaded ${name} · ${fmtBytes(blob.size)}`);
            busy = false;
            return true;
          } catch (err) {
            toast(err.message, 'error'); busy = false; btn.disabled = false; btn.innerHTML = `${icon('download', 13)} Download`;
            return false;
          }
        },
      },
    ],
    onMount: ({ modal }) => {
      const hint = modal.querySelector('[data-hint]');
      const metricsEl = modal.querySelector('[data-metrics]');
      const subEl = modal.querySelector('[data-summary-sub]');

      const renderEstimate = (est, opts, f) => {
        if (!est) return;
        const approx = est.sampled ? '~' : '';
        const tokLabel = est.current.tokens >= 1000
          ? `~${(est.current.tokens / 1000).toFixed(est.current.tokens >= 10000 ? 0 : 1)}k tokens`
          : `~${fmtExact(est.current.tokens)} tokens`;
        const sizeBits = [
          `<b>${approx}${fmtExact(est.current.words)} words</b>`,
          `<span>${tokLabel}</span>`,
          `<span>${approx}${fmtBytes(est.current.bytes)}</span>`,
        ];
        if (est.isZip && est.zipBytes) {
          sizeBits.push(`<span>~${fmtBytes(est.zipBytes)} ZIP</span>`);
        }
        metricsEl.innerHTML = sizeBits.join('<span class="es-dot">·</span>');

        if (f === 'json') {
          subEl.innerHTML = `<span class="es-note">Lossless JSON always includes every field. Toggles above are disabled.</span>`;
        } else if (est.saved.words > 0 || est.saved.bytes > 0) {
          subEl.innerHTML = `<span class="badge green">−${est.saved.pct}% smaller</span> <span class="es-note">Saves ${approx}${fmtExact(est.saved.words)} words (${approx}${fmtBytes(est.saved.bytes)}) vs full ${approx}${fmtExact(est.full.words)} words</span>`;
        } else {
          subEl.innerHTML = `<span class="es-note">Full output · ${fmtExact(est.messages)} messages across ${plural(est.conversations, 'conversation')}${est.sampled ? ' (sampled)' : ''}</span>`;
        }

        for (const o of OPT_META) {
          const d = est.deltas?.[o.key];
          const el = modal.querySelector(`[data-delta="${o.key}"]`);
          const card = modal.querySelector(`[data-opt-card="${o.key}"]`);
          if (!el) continue;
          const on = f === 'json' ? true : !!opts[o.key];
          card?.classList.toggle('off', !on && f !== 'json');
          card?.classList.toggle('disabled', f === 'json');
          if (!d || (d.words === 0 && d.bytes === 0)) {
            el.textContent = 'None in selection';
            el.classList.add('is-zero');
          } else {
            el.classList.remove('is-zero');
            const prefix = f === 'json' ? 'included · ' : on ? '+' : 'excluded · −';
            el.textContent = `${prefix}${approx}${fmtExact(d.words)} words · ${approx}${fmtBytes(d.bytes)}`;
          }
        }
      };

      const refreshEstimate = async () => {
        const f = modal.querySelector('input[name=fmt]:checked')?.value || 'md';
        const opts = readOpts(modal);
        const key = `${f}:${opts.thinking ? 1 : 0}${opts.tools ? 1 : 0}${opts.attachments ? 1 : 0}${opts.meta ? 1 : 0}`;
        if (estCache.has(key)) {
          renderEstimate(estCache.get(key), opts, f);
          return;
        }
        estCtrl?.abort();
        estCtrl = new AbortController();
        metricsEl.textContent = 'Calculating size…';
        try {
          const est = await exportEstimate(reqPayload(opts), estCtrl.signal);
          estCache.set(key, est);
          if (modal.isConnected) renderEstimate(est, opts, f);
        } catch (err) {
          if (err.name === 'AbortError') return;
          if (modal.isConnected) metricsEl.textContent = 'Size unavailable';
        }
      };

      const update = () => {
        const f = modal.querySelector('input[name=fmt]:checked')?.value || 'md';
        hint.textContent = f === 'json'
          ? (count > 1 ? 'One JSON file containing every selected conversation, with all data intact.' : 'A complete, lossless JSON object for this conversation.')
          : f === 'html'
            ? (count > 1 ? 'A ZIP of self-contained HTML pages.' : 'A single self-contained HTML page with embedded styles.')
            : count > 1 ? `A ZIP of ${count} ${f === 'md' ? 'Markdown' : 'text'} files plus a manifest.` : `A single ${f === 'md' ? 'Markdown' : 'plain-text'} file.`;
        modal.querySelectorAll('.toggle-card input').forEach((el) => { el.disabled = f === 'json'; });
        refreshEstimate();
      };

      modal.querySelectorAll('input[name=fmt]').forEach((el) => el.addEventListener('change', () => { format = el.value; update(); }));
      const setPreset = (kind) => {
        modal.querySelectorAll('[data-opt]').forEach((el) => { el.checked = true; });
        if (kind === 'clean') modal.querySelector('[data-opt=tools]').checked = false;
        if (kind === 'text') {
          modal.querySelector('[data-opt=tools]').checked = false;
          modal.querySelector('[data-opt=thinking]').checked = false;
          modal.querySelector('[data-opt=attachments]').checked = false;
          modal.querySelector('[data-opt=meta]').checked = false;
        }
        modal.querySelectorAll('[data-preset]').forEach((b) => b.classList.toggle('active', b.dataset.preset === kind));
        refreshEstimate();
      };
      modal.querySelectorAll('[data-preset]').forEach((b) => { b.onclick = () => setPreset(b.dataset.preset); });
      modal.querySelectorAll('[data-opt]').forEach((el) => el.addEventListener('change', () => {
        modal.querySelectorAll('[data-preset]').forEach((b) => b.classList.remove('active'));
        refreshEstimate();
      }));
      setPreset('full');
      update();
    },
  });

  function readOpts(modal) {
    const o = {};
    modal.querySelectorAll('[data-opt]').forEach((el) => { o[el.dataset.opt] = el.checked; });
    return o;
  }
  return { close, body };
}

/* ── Copy a single chat ─────────────────────────────────────────── */
export async function copyConversation(id) {
  const c = S.chatMap.get(id);
  try {
    const text = await exportText({ ids: [id], format: 'md', options: {}, single: true });
    if (await copyText(text)) toast(`Copied “${c?.title || 'conversation'}” as Markdown`);
    else throw new Error('Clipboard unavailable');
  } catch (err) { toast(err.message, 'error'); }
}

/* ── Command palette ───────────────────────────────────────────── */
let paletteClose = null;

export function openPalette() {
  if (paletteClose) { paletteClose(); paletteClose = null; }
  const root = document.getElementById('palette-root');
  root.innerHTML = '';
  const backdrop = document.createElement('div');
  backdrop.className = 'palette-backdrop';
  backdrop.innerHTML = `
    <div class="palette" role="dialog" aria-modal="true" aria-label="Command palette">
      <div class="palette-input">
        ${icon('search', 17)}
        <input id="palette-input" type="text" placeholder="Search conversations or jump to…" autocomplete="off" spellcheck="false">
        <span class="kbd">esc</span>
      </div>
      <div class="palette-list" id="palette-list"></div>
      <div class="palette-foot"><span>↑↓ navigate</span><span>↵ open</span><span>${modKey}+K toggle</span></div>
    </div>`;
  root.appendChild(backdrop);
  const input = backdrop.querySelector('#palette-input');
  const list = backdrop.querySelector('#palette-list');
  let items = [];
  let active = 0;
  let searchTimer = null;
  let searchSeq = 0;

  const actions = [
    { title: 'Overview', sub: 'Archive dashboard', icon: 'overview', run: () => navigate('/') },
    { title: 'Conversations', sub: 'Browse the full library', icon: 'chats', run: () => navigate('/chats') },
    { title: 'Search everything', sub: 'Full-text + fuzzy search', icon: 'search', run: () => navigate('/search') },
    { title: 'Projects', sub: 'Project docs & instructions', icon: 'projects', run: () => navigate('/projects') },
    { title: 'Artifacts', sub: 'Generated pages & versions', icon: 'artifacts', run: () => navigate('/artifacts') },
    { title: 'Memories', sub: 'Memory files & project context', icon: 'memory', run: () => navigate('/memories') },
    { title: 'Account', sub: 'Profile & login history', icon: 'account', run: () => navigate('/account') },
    { title: 'Import & libraries', sub: 'Add another Claude export', icon: 'upload', run: () => navigate('/import') },
    { title: S.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', sub: 'Appearance', icon: S.theme === 'dark' ? 'sun' : 'moon', run: () => document.getElementById('theme-toggle')?.click() },
  ];

  function section(title) { return `<div class="palette-section">${title}</div>`; }

  const allLibs = S.boot?.libraries || [];
  const multiLib = allLibs.length > 1;
  const archiveActions = multiLib ? allLibs.filter((l) => l.id !== S.libId).map((l) => ({
    title: `Switch to ${l.name}`,
    sub: `${fmtNum(l.counts.chats)} conversations · ${fmtNum(l.counts.messages)} messages`,
    icon: 'archive',
    kind: 'action',
    run: () => window.dispatchEvent(new CustomEvent('ca:library', { detail: l.id })),
  })) : [];

  function render() {
    const q = input.value.trim();
    const seen = new Set();
    let local = [];
    if (!q) {
      const recent = S.chats.slice(0, 5).map((c) => ({
        title: c.title, sub: `${fmtRelative(c.updated)} · ${plural(c.msgs, 'message')}`, icon: 'chats',
        kind: 'chat', run: () => navigate(conversationUrl(c.id)),
      }));
      const act = actions.map((a) => ({ ...a, kind: 'action' }));
      items = [...recent, ...archiveActions, ...act];
      list.innerHTML = section('Recent') + recent.map(itemHTML).join('')
        + (archiveActions.length ? section('Switch archive') + archiveActions.map(itemHTML).join('') : '')
        + section('Actions') + act.map(itemHTML).join('');
    } else {
      local = S.chats.map((c) => ({ c, s: fuzzyScore(q, `${c.title} ${c.preview}`) }))
        .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 6)
        .map(({ c }) => {
          seen.add(`${S.libId}:${c.id}`);
          return { title: c.title, sub: `${fmtRelative(c.updated)} · ${plural(c.msgs, 'message')}`, icon: 'chats', kind: 'chat', run: () => navigate(conversationUrl(c.id)) };
        });
      const matchedActions = [...archiveActions, ...actions.map((a) => ({ ...a, kind: 'action' }))]
        .filter((a) => fuzzyScore(q, `${a.title} ${a.sub}`) > 0);
      items = [...local, ...matchedActions];
      items.push({
        title: multiLib ? `Search all ${allLibs.length} archives for “${q}”` : `Search everything for “${q}”`,
        sub: multiLib ? allLibs.map((l) => l.name).join(' + ') : 'Full archive · messages, projects, memories, artifacts',
        icon: 'search', kind: 'search',
        run: () => navigate(`/search?q=${encodeURIComponent(q)}${multiLib ? '&libs=all' : ''}`),
      });
      if (active >= items.length) active = Math.max(0, items.length - 1);
      list.innerHTML = (local.length ? section('Conversations') + local.map(itemHTML).join('') : '')
        + section('Go to') + items.filter((x) => x.kind !== 'chat').map(itemHTML).join('');
    }
    if (!items.length) list.innerHTML = `<div class="empty" style="padding:26px"><p>No matches</p></div>`;
    updateActive();
    clearTimeout(searchTimer);
    if (q.length >= 2) {
      const seq = ++searchSeq;
      searchTimer = setTimeout(async () => {
        try {
          const { search } = await import('./api.js?v=20261212a');
          const res = await search({ q, type: 'conversations', limit: 120, ...(multiLib ? { libs: 'all' } : {}) });
          if (seq !== searchSeq || !backdrop.isConnected) return;
          const extra = res.groups.filter((g) => g.type === 'chat' && !seen.has(`${g.libId || S.libId}:${g.id}`)).slice(0, 5).map((g) => ({
            title: g.title,
            sub: `${multiLib && g.libName ? `${g.libName} · ` : ''}${plural(g.chat?.msgs || 0, 'message')}`,
            icon: 'search',
            kind: 'chat',
            run: () => navigate(conversationUrl(g.id, matchIndex(g), g.libId)),
          }));
          if (extra.length) {
            const base = items.filter((x) => x.kind !== 'search');
            const searchItem = items.find((x) => x.kind === 'search');
            items = [...base, ...extra, ...(searchItem ? [searchItem] : [])];
            list.innerHTML = (local.length ? section('Conversations') + local.map(itemHTML).join('') : '')
              + section(multiLib ? 'Matches across archives' : 'More matches') + extra.map(itemHTML).join('')
              + section('Go to') + items.filter((x) => x.kind !== 'chat').map(itemHTML).join('');
            updateActive();
          }
        } catch {}
      }, 240);
    }
  }

  function matchIndex(g) {
    const s = g.snippets?.[0];
    if (!s?.ref || s.kind !== 'message') return null;
    const n = Number(String(s.ref).split(':').pop());
    return Number.isFinite(n) ? n : null;
  }

  function itemHTML(it, i) {
    return `<button class="palette-item" data-i="${items.indexOf(it)}" type="button">
      <span class="pi-icon">${icon(it.icon || 'search', 13)}</span>
      <span class="pi-main"><span class="pi-title">${esc(it.title)}</span><span class="pi-sub">${esc(it.sub || '')}</span></span>
      ${it.kind === 'search' ? `<span class="kbd">↵</span>` : ''}
    </button>`;
  }

  function updateActive() {
    list.querySelectorAll('.palette-item').forEach((el) => {
      const on = Number(el.dataset.i) === active;
      el.classList.toggle('active', on);
      if (on) el.scrollIntoView({ block: 'nearest' });
    });
  }

  function runActive() {
    const it = items[active];
    if (!it) return;
    close();
    it.run();
  }

  function close() {
    backdrop.remove();
    document.removeEventListener('keydown', onKey, true);
    paletteClose = null;
  }

  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(items.length - 1, active + 1); updateActive(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); updateActive(); }
    else if (e.key === 'Enter') { e.preventDefault(); runActive(); }
  };
  document.addEventListener('keydown', onKey, true);
  input.addEventListener('input', () => { active = 0; render(); });
  list.addEventListener('click', (e) => {
    const btn = e.target.closest('.palette-item');
    if (!btn) return;
    const i = Number(btn.dataset.i);
    const it = items[i];
    if (!it) return;
    close(); it.run();
  });
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
  paletteClose = close;
  render();
  setTimeout(() => input.focus(), 20);
}
