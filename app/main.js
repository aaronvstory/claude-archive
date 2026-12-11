import { S, bootstrap, loadLibrary, currentLibrary, setTheme, persistCollapsed } from './state.js?v=20261212a';
import { deleteLibrary, revealLibrary } from './api.js?v=20261212a';
import { icon } from './icons.js?v=20261212a';
import {
  $, esc, fmtNum, fmtBytes, parseRoute, navigate, modKey, isMac,
} from './util.js?v=20261212a';
import { renderSelectionBar, openPalette, toast, confirmModal } from './ui.js?v=20261212a';

import { renderOverview } from './views/overview.js?v=20261212a';
import { renderChats, renderReader } from './views/chats.js?v=20261212a';
import { renderSearch } from './views/search.js?v=20261212a';
import { renderProjects, renderProject } from './views/projects.js?v=20261212a';
import { renderArtifacts, renderArtifact } from './views/artifacts.js?v=20261212a';
import { renderMemories } from './views/memories.js?v=20261212a';
import { renderAccount } from './views/account.js?v=20261212a';
import { renderImport } from './views/import.js?v=20261212a';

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
  const libs = S.boot?.libraries || [];
  const active = activeNav(route);
  const name = S.meta?.library?.name || 'Claude Archive';
  const account = S.meta?.account;
  const appVer = window.claudeArchive?.version ? `v${window.claudeArchive.version}` : 'v2';
  const switcherSub = !lib
    ? 'Import an export'
    : libs.length > 1
      ? `${fmtNum(lib.counts.chats)} ${lib.counts.chats === 1 ? 'chat' : 'chats'} · ${libs.length} archives`
      : `${fmtNum(lib.counts.chats)} ${lib.counts.chats === 1 ? 'conversation' : 'conversations'}`;

  side.innerHTML = `
    <div class="brand">
      <div class="brand-mark">${icon('archive', 17)}</div>
      <div class="brand-copy">
        <div class="brand-name">Claude Archive</div>
        <div class="brand-sub">${window.claudeArchive?.isDesktop ? 'Desktop' : 'Local viewer'}</div>
      </div>
    </div>
    <button class="archive-switcher" id="library-pill" type="button" title="Switch or manage archives">
      <span class="dot ${lib ? '' : 'empty'}"></span>
      <span class="as-main">
        <span class="as-name">${esc(lib ? name : 'No archive loaded')}</span>
        <span class="as-sub">${esc(switcherSub)}</span>
      </span>
      ${icon('down', 12)}
    </button>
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
      <div class="sidebar-row">
        <button class="icon-btn" id="theme-toggle" title="Toggle theme" aria-label="Toggle theme">
          ${icon(S.theme === 'dark' ? 'sun' : 'moon', 15)}
        </button>
        <button class="icon-btn" id="collapse-btn" title="Collapse sidebar" aria-label="Collapse sidebar">
          ${icon('sidebar', 15)}
        </button>
        <span class="only-expanded" style="margin-left:auto;color:var(--faint);font-size:9.5px;padding-right:6px" title="${esc(account?.email || '')}">${window.claudeArchive?.isDesktop ? 'desktop' : 'local'} · ${esc(appVer)}</span>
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

export async function openLibraryPicker() {
  const { openModal } = await import('./ui.js?v=20261212a');
  const libs = S.boot?.libraries || [];
  const fmLabel = isMac ? 'Reveal in Finder' : 'Show in Explorer';
  const rows = libs.map((l) => `
    <div class="library-item ${l.id === S.libId ? 'current' : ''}">
      <button class="li-select" type="button" data-lib="${esc(l.id)}">
        <span class="li-icon">${icon('archive', 14)}</span>
        <span class="li-main">
          <span class="li-name">${esc(l.name)}</span>
          <span class="li-meta">${fmtNum(l.counts.chats)} chats · ${fmtNum(l.counts.messages)} msgs${l.diskBytes ? ` · ${fmtBytes(l.diskBytes)}` : ''}</span>
        </span>
      </button>
      <span class="li-actions">
        ${l.id === S.libId ? `<span class="badge green">Current</span>` : `<button class="btn small" type="button" data-lib="${esc(l.id)}">Open</button>`}
        <button class="icon-btn" type="button" data-reveal="${esc(l.id)}" title="${fmLabel}">${icon('folder', 14)}</button>
        <button class="icon-btn" type="button" data-delete="${esc(l.id)}" title="Delete archive">${icon('trash', 14)}</button>
      </span>
    </div>`).join('');
  const { body, close } = openModal({
    title: 'Archives',
    sub: libs.length > 1 ? 'Switch archives, open their folder on disk, or search across all of them in Search.' : 'Each archive is an independent, indexed Claude export.',
    bodyHTML: `<div class="library-list">${rows || '<div class="empty"><p>No archives yet.</p></div>'}</div>`,
    footer: [
      {
        label: `${icon('folder', 13)} ${isMac ? 'Open in Finder' : 'Open folder'}`,
        kind: 'ghost',
        onClick: async () => {
          try { await revealLibrary({ root: true }); } catch (err) { toast(err.message, 'error'); }
          return false;
        },
      },
      { label: `${icon('plus', 13)} Import archive`, kind: 'primary', onClick: () => navigate('/import') },
    ],
  });
  body?.querySelectorAll('[data-lib]').forEach((b) => {
    b.onclick = () => {
      close();
      if (b.dataset.lib !== S.libId) switchLibrary(b.dataset.lib);
    };
  });
  body?.querySelectorAll('[data-reveal]').forEach((b) => {
    b.onclick = async () => {
      try { await revealLibrary({ id: b.dataset.reveal }); } catch (err) { toast(err.message, 'error'); }
    };
  });
  body?.querySelectorAll('[data-delete]').forEach((b) => {
    b.onclick = async () => {
      const id = b.dataset.delete;
      const l = libs.find((x) => x.id === id);
      close();
      const sizeBit = l?.diskBytes ? ` (${fmtBytes(l.diskBytes)})` : '';
      const ok = await confirmModal({
        title: `Delete “${l?.name || id}”?`,
        message: `This permanently deletes the indexed copy and files${sizeBit} from Claude Archive's library folder.`,
        confirmLabel: 'Delete archive', danger: true,
      });
      if (!ok) return;
      try {
        const res = await deleteLibrary(id);
        S.boot = res.bootstrap;
        toast(`Deleted ${l?.name || 'archive'}`);
        window.dispatchEvent(new Event('ca:reload'));
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

export async function switchLibrary(id, { targetHash = null } = {}) {
  try {
    S.boot = await bootstrap();
    await loadLibrary(id);
    renderSidebar();
    renderTopbar(parseRoute());
    renderSelectionBar();
    if (targetHash) {
      location.hash = targetHash;
    } else {
      const seg = parseRoute().segments;
      const stayable = ['', 'chats', 'search', 'projects', 'artifacts', 'memories', 'account', 'import'];
      const top = seg[0] || '';
      if (stayable.includes(top) && seg.length <= 1) {
        await renderRoute();
      } else {
        navigate(`/${top}`);
      }
    }
    toast(`Switched to ${S.meta?.library?.name || 'archive'}`);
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
      <button class="crumb crumb-btn" id="crumb-archive" type="button" title="Switch archive">${esc(S.meta?.library?.name || 'Archive')} ${icon('down', 11)}</button>
      <span class="sep">/</span>
      <span class="current crumb">${esc(current)}</span>
    </div>
    <span class="spacer"></span>
    <form class="global-search" id="global-search">
      ${icon('search', 14)}
      <input type="search" name="q" placeholder="${(S.boot?.libraries?.length || 0) > 1 ? 'Search all archives…' : 'Search archive…'}" value="${esc(q)}" autocomplete="off" spellcheck="false" aria-label="Search">
      <span class="kbd">${isMac ? '⌘K' : 'Ctrl K'}</span>
    </form>
    <button class="icon-btn" id="palette-btn" title="Command palette (${modKey}+K)">${icon('command', 16)}</button>
    <button class="icon-btn" id="top-theme" title="Toggle theme">${icon(S.theme === 'dark' ? 'sun' : 'moon', 16)}</button>
    <button class="icon-btn" id="top-import" title="Import & libraries">${icon('upload', 16)}</button>`;
  bar.querySelector('#mobile-menu').onclick = () => document.getElementById('app').classList.toggle('nav-open');
  bar.querySelector('#top-collapse').onclick = () => {
    S.collapsed = !S.collapsed; persistCollapsed(); applyCollapsed(); renderSelectionBar();
  };
  bar.querySelector('#crumb-archive').onclick = openLibraryPicker;
  bar.querySelector('#palette-btn').onclick = openPalette;
  bar.querySelector('#top-theme').onclick = () => { setTheme(S.theme === 'dark' ? 'light' : 'dark'); renderSidebar(); renderTopbar(); };
  bar.querySelector('#top-import').onclick = () => navigate('/import');
  bar.querySelector('#global-search').onsubmit = (e) => {
    e.preventDefault();
    const value = bar.querySelector('input[name=q]').value.trim();
    const multi = (S.boot?.libraries?.length || 0) > 1;
    navigate(`/search${value ? `?q=${encodeURIComponent(value)}${multi ? '&libs=all' : ''}` : ''}`);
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
  const routeLib = route.query.get('lib');
  if (routeLib && routeLib !== S.libId && S.boot.libraries?.some((l) => l.id === routeLib)) {
    await loadLibrary(routeLib);
  }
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
  if (window.claudeArchive?.isDesktop) {
    document.documentElement.dataset.desktop = window.claudeArchive.platform || 'desktop';
  }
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

window.claudeArchive?.onMenuAction?.((action) => {
  if (action === 'import') navigate('/import');
  else if (action === 'switch-archive') openLibraryPicker();
  else if (action === 'search') navigate('/search');
  else if (action === 'palette') openPalette();
  else if (action === 'toggle-theme') { setTheme(S.theme === 'dark' ? 'light' : 'dark'); renderSidebar(); renderTopbar(); }
  else if (action === 'toggle-sidebar') { S.collapsed = !S.collapsed; persistCollapsed(); applyCollapsed(); renderSelectionBar(); }
  else if (action === 'open-data-dir') revealLibrary({ root: true }).catch((err) => toast(err.message, 'error'));
});

init();
