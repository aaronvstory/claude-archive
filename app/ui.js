import { S, selectionStats, conversationUrl } from './state.js?v=20261114e';
import { exportChats, exportText } from './api.js?v=20261114e';
import {
  esc, fmtNum, fmtBytes, downloadBlob, copyText, navigate, plural, fmtRelative, fuzzyScore, modKey, isMac,
} from './util.js?v=20261114e';
import { icon } from './icons.js?v=20261114e';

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

export async function copySelection(ids = [...S.selection], { format = 'md', options = {}, label = 'Markdown' } = {}) {
  if (!ids.length) return;
  try {
    toast(`Preparing ${plural(ids.length, 'conversation')}…`);
    const text = await exportText({ ids, format, options, single: ids.length === 1 });
    if (!text) throw new Error('Nothing to copy');
    const ok = await copyText(text);
    if (!ok) throw new Error('Clipboard unavailable');
    const clean = options.tools === false ? ' · no tool calls' : '';
    toast(`Copied ${plural(ids.length, 'conversation')} as ${label}${clean} (${fmtBytes(text.length)})`);
  } catch (err) {
    toast(err.message, 'error');
  }
}

let copyMenuClose = null;

/** Small anchored menu for copying in different formats / without tool output. */
export function openCopyMenu(anchor, ids, { single = false } = {}) {
  copyMenuClose?.();
  if (!ids.length) return;
  const menu = document.createElement('div');
  menu.className = 'copy-menu';
  const items = [
    { icon: 'copy', title: 'Copy Markdown', sub: 'Everything, including tool calls', format: 'md', options: {} },
    { icon: 'tool', title: 'Copy Markdown', sub: 'Without tool calls & results', format: 'md', options: { tools: false } },
    { icon: 'file', title: 'Copy plain text', sub: 'Without tool calls & results', format: 'txt', options: { tools: false } },
    { icon: 'hash', title: 'Copy JSON', sub: 'Lossless structured data', format: 'json', options: {} },
  ];
  menu.innerHTML = `<div class="copy-menu-head">${icon('copy', 12)} Copy ${single ? 'conversation' : `${ids.length} conversations`}</div>
    ${items.map((it, i) => `<button class="copy-menu-item" type="button" data-i="${i}">
      <span class="cm-icon">${icon(it.icon, 13)}</span>
      <span class="cm-main"><span class="cm-title">${it.title}</span><span class="cm-sub">${it.sub}</span></span>
    </button>`).join('')}`;
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let left = Math.min(innerWidth - mw - 9, Math.max(9, r.left));
  let top = r.bottom + 6;
  if (top + mh > innerHeight - 9) top = Math.max(9, r.top - mh - 6);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  const close = () => {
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
      const it = items[Number(b.dataset.i)];
      close();
      copySelection(ids, { format: it.format, options: it.options, label: it.format === 'json' ? 'JSON' : it.format === 'txt' ? 'plain text' : 'Markdown' });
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

export function openExportModal({ ids = [...S.selection], title = null, subtitle = null } = {}) {
  ids = ids.filter(Boolean);
  if (!ids.length) { toast('Select at least one conversation first', 'error'); return; }
  const single = ids.length === 1;
  const chat = single ? S.chatMap.get(ids[0]) : null;
  let format = 'md';
  let busy = false;

  const formatCards = Object.entries(FORMATS).map(([k, f]) => `
    <label class="option-card">
      <input type="radio" name="fmt" value="${k}" ${k === 'md' ? 'checked' : ''}>
      <span><span class="oc-title">${f.name}</span><span class="oc-sub">${f.sub}</span></span>
    </label>`).join('');

  const bodyHTML = `
    <div class="export-section-title">Format</div>
    <div class="export-options">${formatCards}</div>
    <div class="export-section-title">Include <span class="export-presets">
      <button type="button" class="chip tiny" data-preset="full">Everything</button>
      <button type="button" class="chip tiny" data-preset="clean">No tool calls</button>
    </span></div>
    <div class="toggle-grid">
      <label class="toggle"><input type="checkbox" data-opt="thinking" checked> Thinking blocks</label>
      <label class="toggle"><input type="checkbox" data-opt="tools" checked> Tool calls & results</label>
      <label class="toggle"><input type="checkbox" data-opt="attachments" checked> Attachments</label>
      <label class="toggle"><input type="checkbox" data-opt="meta" checked> Dates & metadata</label>
    </div>
    <div class="export-hint" data-hint></div>`;

  const { body, close } = openModal({
    title: title || (single ? 'Export conversation' : `Export ${plural(ids.length, 'conversation')}`),
    sub: subtitle || (single ? esc(chat?.title || '') : `${fmtNum(ids.length)} selected · choose a format and destination`),
    bodyHTML,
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
            const text = await exportText({ ids, format, options: opts, single });
            const ok = await copyText(text);
            if (!ok) throw new Error('Clipboard unavailable');
            toast(`Copied ${plural(ids.length, 'conversation')} · ${fmtBytes(text.length)}`);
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
            const res = await exportChats({ ids, format, options: opts, single, all: false });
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
      const update = () => {
        const f = modal.querySelector('input[name=fmt]:checked')?.value || 'md';
        hint.textContent = f === 'json'
          ? (ids.length > 1 ? 'One JSON file containing every selected conversation, with all data intact.' : 'A complete, lossless JSON object for this conversation.')
          : f === 'html'
            ? (ids.length > 1 ? 'A ZIP of self-contained HTML pages.' : 'A single self-contained HTML page with embedded styles.')
            : ids.length > 1 ? `A ZIP of ${ids.length} ${f === 'md' ? 'Markdown' : 'text'} files plus a manifest.` : `A single ${f === 'md' ? 'Markdown' : 'plain-text'} file.`;
        modal.querySelectorAll('.toggle input').forEach((el) => { el.disabled = f === 'json'; });
      };
      modal.querySelectorAll('input[name=fmt]').forEach((el) => el.addEventListener('change', () => { format = el.value; update(); }));
      const setPreset = (kind) => {
        modal.querySelectorAll('[data-opt]').forEach((el) => { el.checked = true; });
        if (kind === 'clean') modal.querySelector('[data-opt=tools]').checked = false;
        modal.querySelectorAll('[data-preset]').forEach((b) => b.classList.toggle('active', b.dataset.preset === kind));
      };
      modal.querySelectorAll('[data-preset]').forEach((b) => { b.onclick = () => setPreset(b.dataset.preset); });
      modal.querySelectorAll('[data-opt]').forEach((el) => el.addEventListener('change', () => {
        modal.querySelectorAll('[data-preset]').forEach((b) => b.classList.remove('active'));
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

  function render() {
    const q = input.value.trim();
    if (!q) {
      items = actions.map((a) => ({ ...a, kind: 'action' }));
      const recent = S.chats.slice(0, 5).map((c) => ({
        title: c.title, sub: `${fmtRelative(c.updated)} · ${plural(c.msgs, 'message')}`, icon: 'chats',
        kind: 'chat', run: () => navigate(conversationUrl(c.id)),
      }));
      items = [...recent, ...items];
      list.innerHTML = section('Recent') + items.slice(0, 5).map(itemHTML).join('')
        + section('Actions') + items.slice(5).map(itemHTML).join('');
    } else {
      const seen = new Set();
      const local = S.chats.map((c) => ({ c, s: fuzzyScore(q, `${c.title} ${c.preview}`) }))
        .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 6)
        .map(({ c }) => {
          seen.add(c.id);
          return { title: c.title, sub: `${fmtRelative(c.updated)} · ${plural(c.msgs, 'message')}`, icon: 'chats', kind: 'chat', run: () => navigate(conversationUrl(c.id)) };
        });
      items = [...local, ...actions.filter((a) => fuzzyScore(q, `${a.title} ${a.sub}`) > 0)
        .map((a) => ({ ...a, kind: 'action' }))];
      items.push({
        title: `Search everything for “${q}”`, sub: 'Full archive · messages, projects, memories, artifacts',
        icon: 'search', kind: 'search', run: () => navigate(`/search?q=${encodeURIComponent(q)}`),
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
          const { search } = await import('./api.js?v=20261114e');
          const res = await search({ q, type: 'conversations', limit: 120 });
          if (seq !== searchSeq || !backdrop.isConnected) return;
          const extra = res.groups.filter((g) => g.type === 'chat' && !seen.has(g.id)).slice(0, 4).map((g) => ({
            title: g.title, sub: `Match in conversation · ${plural(g.chat?.msgs || 0, 'message')}`, icon: 'search',
            kind: 'chat', run: () => navigate(conversationUrl(g.id, matchIndex(g))),
          }));
          if (extra.length) {
            items = [...items];
            const base = items.filter((x) => x.kind !== 'search');
            items = [...base, ...extra, items.find((x) => x.kind === 'search')];
            list.innerHTML = (local.length ? section('Conversations') + local.map(itemHTML).join('') : '')
              + section('More matches') + extra.map(itemHTML).join('')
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
