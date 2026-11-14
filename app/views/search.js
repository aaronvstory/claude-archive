import { S, conversationUrl, toggleSelect } from '../state.js?v=20261114e';
import { search } from '../api.js?v=20261114e';
import { icon } from '../icons.js?v=20261114e';
import { esc, fmtNum, fmtDate, fmtRelative, plural, navigate, debounce, highlight, parseRoute } from '../util.js?v=20261114e';
import { renderSelectionBar, openExportModal } from '../ui.js?v=20261114e';

const TYPES = [
  { id: 'all', label: 'Everything' },
  { id: 'conversations', label: 'Conversations' },
  { id: 'projects', label: 'Projects' },
  { id: 'memories', label: 'Memories' },
  { id: 'artifacts', label: 'Artifacts' },
];

const groupUrl = (g) => {
  if (g.type === 'chat') {
    const s = g.snippets?.find((x) => x.kind === 'message');
    const idx = s ? Number(String(s.ref).split(':').pop()) : null;
    return conversationUrl(g.id, Number.isFinite(idx) ? idx : null);
  }
  if (g.type === 'project') return `#/projects/${encodeURIComponent(g.id)}`;
  if (g.type === 'artifact') return `#/artifacts/${encodeURIComponent(g.id)}`;
  if (g.type === 'memory') return `#/memories?path=${encodeURIComponent(g.id)}`;
  return '#/';
};

function groupIcon(g) {
  return g.type === 'chat' ? 'chats' : g.type === 'project' ? 'projects' : g.type === 'artifact' ? 'artifacts' : 'memory';
}

export async function renderSearch(ctx) {
  const { view, route } = ctx;
  let q = route.query.get('q') || '';
  let type = route.query.get('type') || 'all';
  let year = route.query.get('year') || 'all';
  let sort = 'relevance';
  let res = null;
  let loading = false;
  let controller = null;
  const years = [...new Set(S.chats.map((c) => c.created?.slice(0, 4)).filter(Boolean))].sort().reverse();

  view.innerHTML = `<div class="search-page">
    <div class="search-hero">
      <div class="eyebrow"><span class="rule"></span> Full archive · fuzzy matching</div>
      <h1>Search</h1>
      <form class="search-big" id="search-form">
        ${icon('search', 19)}
        <input id="search-q" type="search" placeholder="Search messages, projects, memories, artifacts…" value="${esc(q)}" autocomplete="off" spellcheck="false" autofocus>
        <span class="kbd">↵</span>
      </form>
      <div class="search-filters">
        ${TYPES.map((t) => `<button class="chip ${type === t.id ? 'active' : ''}" data-type="${t.id}">${esc(t.label)}</button>`).join('')}
        <span class="divider" style="width:1px;height:18px;background:var(--line);margin:0 4px"></span>
        <select class="select" id="search-year" aria-label="Year">
          <option value="all">All time</option>
          ${years.map((y) => `<option value="${y}" ${year === y ? 'selected' : ''}>${y}</option>`).join('')}
        </select>
        <select class="select" id="search-sort" aria-label="Sort">
          <option value="relevance">Relevance</option>
          <option value="newest">Newest first</option>
        </select>
      </div>
    </div>
    <div id="search-meta" class="search-meta"></div>
    <div id="search-results"></div>
  </div>`;

  const input = view.querySelector('#search-q');
  const resultsEl = view.querySelector('#search-results');
  const metaEl = view.querySelector('#search-meta');

  const syncUrl = () => {
    const qs = new URLSearchParams();
    if (q) qs.set('q', q);
    if (type !== 'all') qs.set('type', type);
    if (year !== 'all') qs.set('year', year);
    history.replaceState(null, '', `#/search${qs.toString() ? `?${qs}` : ''}`);
  };

  const updateMeta = () => {
    const selected = S.selection.size;
    metaEl.innerHTML = `${res ? `<span>${fmtNum(res.hitCount)}${res.hasMore ? '+' : ''} matches</span><span>·</span><span>${res.groups.length} ${res.groups.length === 1 ? 'result' : 'results'}</span><span>·</span><span>${res.tookMs} ms</span>` : ''}
      ${selected ? `<span class="spacer"></span><span class="badge accent">${selected} selected</span><button class="btn small primary" id="search-export">${icon('download', 12)} Export selected</button>` : ''}`;
    metaEl.querySelector('#search-export')?.addEventListener('click', () => openExportModal({ ids: [...S.selection] }));
  };

  const renderGroups = () => {
    updateMeta();
    if (!q) {
      resultsEl.innerHTML = `<div class="empty search-empty">
        <div class="empty-icon">${icon('search', 20)}</div>
        <h3>Search the whole archive</h3>
        <p>Full-text search across every message, tool call, project document, memory file and artifact. Typos are fuzzy-matched against the vocabulary.</p>
        <div class="search-tips"><span><kbd>“exact phrase”</kbd> for phrases</span><span>Try <kbd>pinoiko</kbd> or <kbd>cloudflare tunnle</kbd></span><span><kbd>⌘K</kbd> command palette</span></div>
      </div>`;
      return;
    }
    if (loading && !res) {
      resultsEl.innerHTML = Array.from({ length: 5 }, (_, i) => `<div class="result-group"><div class="result-head"><div class="skeleton" style="width:30px;height:30px;border-radius:8px"></div><div style="flex:1"><div class="skeleton" style="width:${50 - i * 5}%;height:14px;margin-bottom:8px"></div><div class="skeleton" style="width:32%;height:10px"></div></div></div><div class="result-snippets"><div class="skeleton" style="width:80%;height:30px"></div><div class="skeleton" style="width:64%;height:30px"></div></div></div>`).join('');
      return;
    }
    if (!res || !res.groups.length) {
      resultsEl.innerHTML = `<div class="empty search-empty"><div class="empty-icon">${icon('search', 20)}</div><h3>No matches for “${esc(q)}”</h3><p>Try fewer words, a different spelling, or one of the filters above. Search matches message bodies, titles, project docs, memories and artifact pages.</p></div>`;
      return;
    }
    let groups = [...res.groups];
    if (sort === 'newest') {
      groups.sort((a, b) => {
        const da = a.chat?.updated || a.meta?.updated || '';
        const db = b.chat?.updated || b.meta?.updated || '';
        return String(db).localeCompare(String(da));
      });
    }
    const terms = [...new Set([...(res.terms || []), ...(res.corrections || []).map((c) => c.to)])];
    const correction = res.corrections?.length
      ? `<span class="correct-note">${icon('spark', 12)} Also matching ${res.corrections.slice(0, 2).map((c) => `<b>${esc(c.to)}</b>`).join(', ')}</span>` : '';
    const note = res.note ? `<span class="correct-note">${icon('info', 12)} ${esc(res.note)}</span>` : '';
    resultsEl.innerHTML = `${correction || note ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:6px">${correction}${note}</div>` : ''}
      ${groups.map((g) => {
        const selected = g.type === 'chat' && S.selection.has(g.id);
        const meta = g.type === 'chat'
          ? `${plural(g.chat.msgs, 'message')} · ${fmtRelative(g.chat.updated)}${g.chat.source === 'design' ? ' · Design chat' : ''}`
          : `${esc(g.subtitle || '')}${g.meta?.updated ? ` · ${fmtDate(g.meta.updated)}` : ''}`;
        return `<div class="result-group" data-group="${esc(g.type)}:${esc(g.id)}">
          <div class="result-head">
            <span class="result-icon ${g.type === 'chat' ? 'chat' : ''}">${icon(groupIcon(g), 14)}</span>
            <div class="rh-main">
              <a class="result-title" href="${groupUrl(g)}">${highlight(g.title, terms)}</a>
              <div class="result-sub"><span>${meta}</span><span>·</span><span>${g.hits} hit${g.hits === 1 ? '' : 's'}</span></div>
            </div>
            <div class="result-actions">
              ${g.type === 'chat' ? `<button class="check ${selected ? 'on' : ''}" data-select="${esc(g.id)}" title="${selected ? 'Deselect' : 'Select conversation'}">${icon('check', 12)}</button>` : ''}
              <a class="icon-btn" href="${groupUrl(g)}" title="Open">${icon('external', 14)}</a>
            </div>
          </div>
          ${g.snippets?.length ? `<div class="result-snippets">${g.snippets.map((s) => `<a class="snippet" href="${s.ref && s.kind === 'message' ? conversationUrl(g.id, Number(String(s.ref).split(':').pop())) : groupUrl(g)}"><span>${s.html}</span></a>`).join('')}</div>` : ''}
        </div>`;
      }).join('')}`;
  };

  const run = async () => {
    controller?.abort();
    controller = new AbortController();
    if (!q) { res = null; loading = false; renderGroups(); return; }
    loading = true;
    if (!res) renderGroups();
    try {
      const params = { q, type, limit: 600 };
      if (year !== 'all') { params.from = `${year}-01-01`; params.to = `${year}-12-31`; }
      const r = await search(params, controller.signal);
      res = r;
      loading = false;
      renderGroups();
    } catch (err) {
      if (err.name === 'AbortError') return;
      loading = false;
      resultsEl.innerHTML = `<div class="empty search-empty"><div class="empty-icon">${icon('alert', 20)}</div><h3>Search failed</h3><p>${esc(err.message)}</p></div>`;
    }
  };

  const debouncedRun = debounce(() => { run(); }, 220);
  input.addEventListener('input', () => {
    q = input.value;
    syncUrl();
    debouncedRun();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); debouncedRun.cancel(); run(); }
  });
  view.querySelector('#search-form').onsubmit = (e) => { e.preventDefault(); debouncedRun.cancel(); run(); };
  view.querySelectorAll('[data-type]').forEach((b) => {
    b.onclick = () => {
      type = b.dataset.type;
      view.querySelectorAll('[data-type]').forEach((x) => x.classList.toggle('active', x === b));
      syncUrl(); run();
    };
  });
  view.querySelector('#search-year').onchange = (e) => { year = e.target.value; syncUrl(); run(); };
  view.querySelector('#search-sort').onchange = (e) => { sort = e.target.value; renderGroups(); };

  resultsEl.addEventListener('click', (e) => {
    const sel = e.target.closest('[data-select]');
    if (sel) {
      e.preventDefault();
      const on = toggleSelect(sel.dataset.select);
      sel.classList.toggle('on', on);
      renderSelectionBar();
      updateMeta();
      return;
    }
    if (e.target.closest('.snippet') || e.target.closest('.result-title') || e.target.closest('a.icon-btn')) {
      // Default anchor navigation handles it.
    }
  });

  renderGroups();
  run();
  setTimeout(() => {
    if (!q) input.focus();
  }, 30);
  ctx.setCleanup(() => { controller?.abort(); });
}
