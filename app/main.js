import { S, bootstrap, loadLibrary, currentLibrary, setTheme, persistCollapsed } from './state.js?v=20261114e';
import { icon } from './icons.js?v=20261114e';
import {
  $, esc, fmtNum, parseRoute, navigate, modKey, isMac,
} from './util.js?v=20261114e';
import { renderSelectionBar, openPalette, toast } from './ui.js?v=20261114e';

import { renderOverview } from './views/overview.js?v=20261114e';
import { renderChats, renderReader } from './views/chats.js?v=20261114e';
import { renderSearch } from './views/search.js?v=20261114e';
import { renderProjects, renderProject } from './views/projects.js?v=20261114e';
import { renderArtifacts, renderArtifact } from './views/artifacts.js?v=20261114e';
import { renderMemories } from './views/memories.js?v=20261114e';
import { renderAccount } from './views/account.js?v=20261114e';
import { renderImport } from './views/import.js?v=20261114e';

const NAV = [
  { group: 'Library', items: [
    { id: 'overview', label: 'Overview', icon: 'overview', path: '/', count: null },
    { id: 'chats', label: 'Conversations', icon: 'chats', path: '/chats', count: () => S.meta?.counts?.chats },
    { id: 'search', label: 'Search', icon: 'search', path: '/search', count: null },
  ] },
  { group: 'Collections', items: [
    { id: 'projects', label: 'Projects', icon: 'projects', path: '/projects', count: () => S.meta?.counts?.projects },
    { id: 'artifacts', label: 'Artifacts', icon: 'artifacts', path: '/artifacts', count: () => S.meta?.counts?.artifacts },
    { id: 'memories', label: 'Memories', icon: 'memory', path: '/memories', count: () => S.meta?.counts?.memories },
  ] },
  { group: 'Account', items: [
    { id: 'account', label: 'Account', icon: 'account', path: '/account', count: null },
    { id: 'import', label: 'Import & libraries', icon: 'upload', path: '/import', count: null },
  ] },
];

export function activeNav(route) {
  const base = route.segments[0] || '';
  return { '': 'overview', chats: 'chats', search: 'search', projects: 'projects', artifacts: 'artifacts', memories: 'memories', account: 'account', import: 'import' }[base] || '';
}

export function renderSidebar(route = parseRoute()) {
  const side = $('#sidebar');
  const lib = currentLibrary();
  const active = activeNav(route);
  const name = S.meta?.library?.name || 'Claude Archive';
  const account = S.meta?.account;
  side.innerHTML = `
    <div class="brand">
      <div class="brand-mark">${icon('archive', 17)}</div>
      <div class="brand-copy">
        <div class="brand-name">Claude Archive</div>
        <div class="brand-sub">${esc(lib ? name : 'Local viewer')}</div>
      </div>
    </div>
    <nav class="nav">
      ${NAV.map((g) => `
        <div class="nav-group">
          <div class="nav-group-title">${g.group}</div>
          ${g.items.map((it) => {
            const c = it.count?.();
            return `<a class="nav-item ${active === it.id ? 'active' : ''}" href="#${it.path}" data-nav="${it.id}">
              ${icon(it.icon, 16)}<span>${it.label}</span>
              ${c != null ? `<span class="count">${fmtNum(c)}</span>` : ''}
            </a>`;
          }).join('')}
        </div>`).join('')}
    </nav>
    <div class="sidebar-foot">
      <button class="library-pill" id="library-pill" title="Switch or import a library">
        <span class="dot"></span><span>${esc(lib ? name : 'No library loaded')}</span>
        ${icon('down', 12)}
      </button>
      <div class="sidebar-row">
        <button class="icon-btn" id="theme-toggle" title="Toggle theme" aria-label="Toggle theme">
          ${icon(S.theme === 'dark' ? 'sun' : 'moon', 15)}
        </button>
        <button class="icon-btn" id="collapse-btn" title="Collapse sidebar" aria-label="Collapse sidebar">
          ${icon('sidebar', 15)}
        </button>
        <span class="only-expanded" style="margin-left:auto;color:var(--faint);font-size:9.5px;padding-right:6px" title="${esc(account?.email || '')}">local · v1</span>
      </div>
    </div>`;
  side.querySelector('#theme-toggle').onclick = () => {
    setTheme(S.theme === 'dark' ? 'light' : 'dark');
    renderSidebar(parseRoute());
  };
  side.querySelector('#collapse-btn').onclick = () => {
    S.collapsed = !S.collapsed;
    persistCollapsed();
    applyCollapsed();
    renderSelectionBar();
  };
  side.querySelector('#library-pill').onclick = openLibraryPicker;
  side.querySelectorAll('[data-nav]').forEach((a) => {
    a.onclick = () => document.getElementById('app').classList.remove('nav-open');
  });
}

export function applyCollapsed() {
  document.getElementById('app').classList.toggle('nav-collapsed', !!S.collapsed && window.innerWidth > 900);
}

async function openLibraryPicker() {
  const { openModal } = await import('./ui.js?v=20261114e');
  const libs = S.boot?.libraries || [];
  const rows = libs.map((l) => `
    <button class="library-item ${l.id === S.libId ? 'current' : ''}" data-lib="${esc(l.id)}" style="width:100%;text-align:left">
      <span class="li-icon">${icon('archive', 14)}</span>
      <span class="li-main"><span class="li-name">${esc(l.name)}</span>
      <span class="li-meta">${fmtNum(l.counts.chats)} conversations · ${fmtNum(l.counts.messages)} messages · imported ${new Date(l.importedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span></span>
      ${l.id === S.libId ? `<span class="badge green">Current</span>` : icon('right', 13)}
    </button>`).join('');
  const { body, close } = openModal({
    title: 'Libraries',
    sub: 'Each library is an independent, indexed Claude export.',
    bodyHTML: `<div class="library-list">${rows || '<div class="empty"><p>No libraries yet.</p></div>'}</div>`,
    footer: [{ label: 'Import another export', kind: 'primary', onClick: () => navigate('/import') }],
  });
  body?.querySelectorAll('[data-lib]').forEach((b) => {
    b.onclick = () => {
      close();
      if (b.dataset.lib !== S.libId) switchLibrary(b.dataset.lib);
    };
  });
}

export async function switchLibrary(id) {
  try {
    S.boot = await bootstrap();
    await loadLibrary(id);
    renderSidebar();
    renderTopbar(parseRoute());
    renderSelectionBar();
    navigate('/');
    toast(`Loaded ${S.meta?.library?.name || 'library'}`);
  } catch (err) {
    toast(err.message, 'error');
  }
}

export function renderTopbar(route = parseRoute()) {
  const bar = $('#topbar');
  const base = route.segments[0] || '';
  const names = { '': 'Overview', chats: 'Conversations', search: 'Search', projects: 'Projects', artifacts: 'Artifacts', memories: 'Memories', account: 'Account', import: 'Import & libraries' };
  let current = names[base] || 'Overview';
  if (base === 'chats' && route.segments[1]) current = S.chatMap.get(route.segments[1])?.title || 'Conversation';
  if (base === 'projects' && route.segments[1]) current = S.viewState.projectName || 'Project';
  if (base === 'artifacts' && route.segments[1]) current = S.viewState.artifactName || 'Artifact';
  if (base === 'search') current = 'Search';
  const q = base === 'search' ? (route.query.get('q') || '') : '';
  bar.innerHTML = `
    <button class="icon-btn mobile-menu" id="mobile-menu" aria-label="Menu">${icon('menu', 18)}</button>
    <button class="icon-btn" id="top-collapse" title="Toggle sidebar">${icon('sidebar', 16)}</button>
    <div class="crumbs">
      <span class="crumb">${esc(S.meta?.library?.name || 'Archive')}</span>
      <span class="sep">/</span>
      <span class="current crumb">${esc(current)}</span>
    </div>
    <span class="spacer"></span>
    <form class="global-search" id="global-search">
      ${icon('search', 14)}
      <input type="search" name="q" placeholder="Search archive…" value="${esc(q)}" autocomplete="off" spellcheck="false" aria-label="Search">
      <span class="kbd">${isMac ? '⌘K' : 'Ctrl K'}</span>
    </form>
    <button class="icon-btn" id="palette-btn" title="Command palette (${modKey}+K)">${icon('command', 16)}</button>
    <button class="icon-btn" id="top-theme" title="Toggle theme">${icon(S.theme === 'dark' ? 'sun' : 'moon', 16)}</button>
    <button class="icon-btn" id="top-import" title="Import & libraries">${icon('upload', 16)}</button>`;
  bar.querySelector('#mobile-menu').onclick = () => document.getElementById('app').classList.toggle('nav-open');
  bar.querySelector('#top-collapse').onclick = () => {
    S.collapsed = !S.collapsed; persistCollapsed(); applyCollapsed(); renderSelectionBar();
  };
  bar.querySelector('#palette-btn').onclick = openPalette;
  bar.querySelector('#top-theme').onclick = () => { setTheme(S.theme === 'dark' ? 'light' : 'dark'); renderSidebar(); renderTopbar(); };
  bar.querySelector('#top-import').onclick = () => navigate('/import');
  bar.querySelector('#global-search').onsubmit = (e) => {
    e.preventDefault();
    const value = bar.querySelector('input[name=q]').value.trim();
    navigate(`/search${value ? `?q=${encodeURIComponent(value)}` : ''}`);
  };
  bar.querySelector('input[name=q]').onkeydown = (e) => {
    if (e.key === 'Escape') { e.target.value = ''; e.target.blur(); }
  };
}

let previousView = null;

export async function renderRoute() {
  const route = parseRoute();
  S.currentRoute = route;
  if (!S.boot) return;
  if (!S.libId && route.path !== '/import') {
    if (location.hash !== '#/import') { location.replace('#/import'); return; }
  }
  if (previousView) {
    try { S.cleanup?.(); } catch {}
    S.cleanup = null;
    S.viewState.scroll = previousView.scrollTop;
  }
  renderSidebar(route);
  renderTopbar(route);
  renderSelectionBar();
  const view = $('#view');
  view.innerHTML = '';
  view.className = 'view';
  view.scrollTop = 0;
  document.getElementById('app').classList.remove('nav-open');
  const ctx = { route, view, setCleanup: (fn) => { S.cleanup = fn; } };
  const seg = route.segments;
  const docTitles = { '': 'Overview', chats: 'Conversations', search: 'Search', projects: 'Projects', artifacts: 'Artifacts', memories: 'Memories', account: 'Account', import: 'Import & libraries' };
  document.title = `${docTitles[seg[0] || ''] || 'Claude Archive'} · Claude Archive`;
  try {
    if (!seg.length) await renderOverview(ctx);
    else if (seg[0] === 'chats') {
      if (seg[1]) await renderReader(ctx, seg[1]);
      else await renderChats(ctx);
    } else if (seg[0] === 'search') await renderSearch(ctx);
    else if (seg[0] === 'projects') {
      if (seg[1]) await renderProject(ctx, seg[1]);
      else await renderProjects(ctx);
    } else if (seg[0] === 'artifacts') {
      if (seg[1]) await renderArtifact(ctx, seg[1]);
      else await renderArtifacts(ctx);
    } else if (seg[0] === 'memories') await renderMemories(ctx);
    else if (seg[0] === 'account') await renderAccount(ctx);
    else if (seg[0] === 'import') await renderImport(ctx);
    else { navigate('/'); return; }
  } catch (err) {
    console.error(err);
    view.innerHTML = `<div class="page"><div class="empty"><div class="empty-icon">${icon('alert', 20)}</div><h3>Something went wrong</h3><p>${esc(err.message)}</p><button class="btn" onclick="location.hash='#/'">Back to overview</button></div></div>`;
  }
  previousView = view;
}

async function init() {
  setTheme(S.theme);
  applyCollapsed();
  try {
    await bootstrap();
    const stored = (() => { try { return localStorage.getItem('ca.lib'); } catch { return null; } })();
    const wanted = S.boot.libraries.find((l) => l.id === stored)?.id || S.boot.current || S.boot.libraries[0]?.id;
    if (wanted) await loadLibrary(wanted);
    renderSidebar();
    renderTopbar();
    renderSelectionBar();
    await renderRoute();
  } catch (err) {
    console.error(err);
    document.getElementById('view').innerHTML = `<div class="page"><div class="empty"><div class="empty-icon">${icon('alert', 20)}</div><h3>Cannot reach the archive server</h3><p>${esc(err.message)}. Start it with <span class="code-inline">node server.mjs --open</span>.</p></div></div>`;
  }
}

window.addEventListener('hashchange', () => renderRoute().catch(console.error));
window.addEventListener('ca:selection', () => { renderSelectionBar(); });
window.addEventListener('ca:library', (e) => switchLibrary(e.detail));
window.addEventListener('ca:reload', async () => {
  try {
    S.boot = await bootstrap();
    if (S.libId && !S.boot.libraries.find((l) => l.id === S.libId)) {
      const id = S.boot.current || S.boot.libraries[0]?.id;
      if (id) await loadLibrary(id); else { S.libId = null; S.meta = null; S.chats = []; S.chatMap.clear(); }
    } else if (S.libId) {
      await loadLibrary(S.libId);
    }
    renderRoute();
  } catch (err) { toast(err.message, 'error'); }
});
window.addEventListener('resize', () => { applyCollapsed(); });

window.addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openPalette();
    return;
  }
  if (e.key === 'Escape') {
    document.getElementById('app').classList.remove('nav-open');
  }
  if (e.key === '/' && !mod && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) && !document.activeElement?.isContentEditable) {
    const f = document.querySelector('#chat-filter');
    if (f) { e.preventDefault(); f.focus(); f.select(); }
  }
});

init();
