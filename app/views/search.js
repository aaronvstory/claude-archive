import { S, conversationUrl } from '../state.js?v=20261212a';
import { search } from '../api.js?v=20261212a';
import { icon } from '../icons.js?v=20261212a';
import { esc, fmtNum, fmtDate, fmtRelative, plural, debounce, highlight } from '../util.js?v=20261212a';
import { openExportModal } from '../ui.js?v=20261212a';

const TYPES = [
  { id: 'all', label: 'Everything' },
  { id: 'conversations', label: 'Conversations' },
  { id: 'projects', label: 'Projects' },
  { id: 'memories', label: 'Memories' },
  { id: 'artifacts', label: 'Artifacts' },
];

const SCOPE_KEY = 'ca.searchLibs';

function loadSavedScope() {
  try { return localStorage.getItem(SCOPE_KEY) || ''; } catch { return ''; }
}
function saveScope(v) {
  try { localStorage.setItem(SCOPE_KEY, v); } catch {}
}

function itemLibQuery(libId, existingHasQuery = false) {
  if (!libId || libId === S.libId) return '';
  return `${existingHasQuery ? '&' : '?'}lib=${encodeURIComponent(libId)}`;
}

const groupUrl = (g) => {
  const libId = g.libId || S.libId;
  if (g.type === 'chat') {
    const s = g.snippets?.find((x) => x.kind === 'message');
    const idx = s ? Number(String(s.ref).split(':').pop()) : null;
    return conversationUrl(g.id, Number.isFinite(idx) ? idx : null, libId);
  }
  if (g.type === 'project') return `#/projects/${encodeURIComponent(g.id)}${itemLibQuery(libId)}`;
  if (g.type === 'artifact') return `#/artifacts/${encodeURIComponent(g.id)}${itemLibQuery(libId)}`;
  if (g.type === 'memory') return `#/memories?path=${encodeURIComponent(g.id)}${itemLibQuery(libId, true)}`;
  return '#/';
};

function groupIcon(g) {
  return g.type === 'chat' ? 'chats' : g.type === 'project' ? 'projects' : g.type === 'artifact' ? 'artifacts' : 'memory';
}

function collectYearsForLibs(allLibs, selectedIds) {
  const set = new Set();
  const chosen = allLibs.filter((l) => selectedIds.has(l.id));
  for (const l of chosen) {
    const fromY = Number(String(l.span?.from || '').slice(0, 4));
    const toY = Number(String(l.span?.to || '').slice(0, 4));
    if (fromY && toY && fromY <= toY) {
      for (let y = fromY; y <= toY; y++) set.add(String(y));
    }
  }
  if (!set.size) {
    for (const c of S.chats) if (c.created) set.add(c.created.slice(0, 4));
  }
  return [...set].sort().reverse();
}

export async function renderSearch(ctx) {
  const { view, route } = ctx;
  const allLibs = S.boot?.libraries || [];
  const multiLib = allLibs.length > 1;
  const validLibIds = new Set(allLibs.map((l) => l.id));

  let q = route.query.get('q') || '';
  let type = route.query.get('type') || 'all';
  let year = route.query.get('year') || 'all';
  let sort = 'relevance';
  let res = null;
  let loading = false;
  let controller = null;
  const pickedChats = new Map();

  // Resolve initial archive scope: URL param > saved preference > all archives (when 2+) > current.
  const resolveInitialLibs = () => {
    if (!multiLib) return new Set(S.libId ? [S.libId] : []);
    const raw = (route.query.get('libs') || loadSavedScope() || 'all').trim();
    if (raw === 'all') return new Set(allLibs.map((l) => l.id));
    const parsed = raw.split(',').map((s) => s.trim()).filter((id) => validLibIds.has(id));
    return parsed.length ? new Set(parsed) : new Set(allLibs.map((l) => l.id));
  };

  let selectedLibs = resolveInitialLibs();
  const isAllLibs = () => !multiLib || selectedLibs.size >= allLibs.length;
  const libsParamValue = () => (isAllLibs() ? 'all' : [...selectedLibs].join(','));
  const scopeLabel = () => {
    if (!multiLib) return S.meta?.library?.name || 'Current archive';
    if (isAllLibs()) return `All ${allLibs.length} archives`;
    return allLibs.filter((l) => selectedLibs.has(l.id)).map((l) => l.name).join(' + ');
  };

  const renderScopeBar = () => {
    if (!multiLib) return '';
    const allOn = isAllLibs();
    return `<div class="search-scope" id="search-scope" role="group" aria-label="Archives to search">
      <span class="scope-label">Archives</span>
      <button type="button" class="scope-btn ${allOn ? 'active' : ''}" data-scope="all">All (${allLibs.length})</button>
      ${allLibs.map((l) => {
        const active = !allOn && selectedLibs.has(l.id);
        return `<button type="button" class="scope-btn ${active ? 'active' : ''}" data-scope-lib="${esc(l.id)}" title="${fmtNum(l.counts.chats)} conversations">${esc(l.name)}</button>`;
      }).join('')}
    </div>`;
  };

  const renderYearOptions = () => {
    const years = collectYearsForLibs(allLibs, selectedLibs);
    if (year !== 'all' && !years.includes(year)) year = 'all';
    return `<option value="all">All time</option>${years.map((y) => `<option value="${y}" ${year === y ? 'selected' : ''}>${y}</option>`).join('')}`;
  };

  view.innerHTML = `<div class="search-page">
    <div class="search-hero">
      <h1>Search</h1>
      <form class="search-big" id="search-form">
        ${icon('search', 19)}
        <input id="search-q" type="search" placeholder="Search messages, projects, memories, artifacts…" value="${esc(q)}" autocomplete="off" spellcheck="false" autofocus>
        <span class="kbd">↵</span>
      </form>
      ${renderScopeBar()}
      <div class="search-filters">
        ${TYPES.map((t) => `<button class="chip ${type === t.id ? 'active' : ''}" data-type="${t.id}">${esc(t.label)}</button>`).join('')}
        <span class="divider" style="width:1px;height:18px;background:var(--line);margin:0 4px"></span>
        <select class="select" id="search-year" aria-label="Year">
          ${renderYearOptions()}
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
  const yearSel = view.querySelector('#search-year');

  const syncScopeButtons = () => {
    if (!multiLib) return;
    const allOn = isAllLibs();
    const allBtn = view.querySelector('[data-scope="all"]');
    if (allBtn) allBtn.classList.toggle('active', allOn);
    view.querySelectorAll('[data-scope-lib]').forEach((b) => {
      b.classList.toggle('active', !allOn && selectedLibs.has(b.dataset.scopeLib));
    });
    yearSel.innerHTML = renderYearOptions();
  };

  const syncUrl = () => {
    const qs = new URLSearchParams();
    if (q) qs.set('q', q);
    if (type !== 'all') qs.set('type', type);
    if (year !== 'all') qs.set('year', year);
    if (multiLib) qs.set('libs', libsParamValue());
    history.replaceState(null, '', `#/search${qs.toString() ? `?${qs}` : ''}`);
  };

  const updateMeta = () => {
    const selected = pickedChats.size;
    const scopeTxt = multiLib ? `<span>Searching ${esc(scopeLabel())}</span>` : '';
    const countsTxt = res
      ? `<span>${fmtNum(res.hitCount)}${res.hasMore ? '+' : ''} matches</span><span>·</span><span>${res.groups.length} ${res.groups.length === 1 ? 'result' : 'results'}</span><span>·</span><span>${res.tookMs} ms</span>`
      : '';
    metaEl.innerHTML = `${[scopeTxt, countsTxt].filter(Boolean).join('<span>·</span>')}
      ${selected ? `<span class="spacer"></span><span class="badge accent">${selected} selected</span><button class="btn small ghost" id="search-clear-sel">Clear</button><button class="btn small primary" id="search-export">${icon('download', 12)} Export selected</button>` : ''}`;
    metaEl.querySelector('#search-export')?.addEventListener('click', () => {
      openExportModal({ items: [...pickedChats.values()] });
    });
    metaEl.querySelector('#search-clear-sel')?.addEventListener('click', () => {
      pickedChats.clear();
      renderGroups();
    });
  };

  const renderGroups = () => {
    updateMeta();
    if (!q) {
      resultsEl.innerHTML = `<div class="empty search-empty">
        <div class="empty-icon">${icon('search', 20)}</div>
        <h3>${multiLib ? `Search ${esc(scopeLabel())}` : 'Search the whole archive'}</h3>
        <p>Full-text search across messages, tool calls, project documents, memories, and artifacts. Typos are fuzzy-matched automatically.</p>
        <div class="search-tips"><span><kbd>“exact phrase”</kbd> for phrases</span><span><kbd>⌘K</kbd> command palette</span>${multiLib ? '<span>Toggle archives above to search together or separately</span>' : ''}</div>
      </div>`;
      return;
    }
    if (loading && !res) {
      resultsEl.innerHTML = Array.from({ length: 5 }, (_, i) => `<div class="result-group"><div class="result-head"><div class="skeleton" style="width:30px;height:30px;border-radius:8px"></div><div style="flex:1"><div class="skeleton" style="width:${50 - i * 5}%;height:14px;margin-bottom:8px"></div><div class="skeleton" style="width:32%;height:10px"></div></div></div><div class="result-snippets"><div class="skeleton" style="width:80%;height:30px"></div><div class="skeleton" style="width:64%;height:30px"></div></div></div>`).join('');
      return;
    }
    if (!res || !res.groups.length) {
      resultsEl.innerHTML = `<div class="empty search-empty"><div class="empty-icon">${icon('search', 20)}</div><h3>No matches for “${esc(q)}”</h3><p>Try fewer words, a different spelling, or widen the archive and date filters above.</p></div>`;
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
    const showLibBadge = (res.searchedLibs?.length || 0) > 1;
    const terms = [...new Set([...(res.terms || []), ...(res.corrections || []).map((c) => c.to)])];
    const correction = res.corrections?.length
      ? `<span class="correct-note">${icon('spark', 12)} Also matching ${res.corrections.slice(0, 2).map((c) => `<b>${esc(c.to)}</b>`).join(', ')}</span>` : '';
    const note = res.note ? `<span class="correct-note">${icon('info', 12)} ${esc(res.note)}</span>` : '';
    resultsEl.innerHTML = `${correction || note ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:6px">${correction}${note}</div>` : ''}
      ${groups.map((g) => {
        const libId = g.libId || S.libId;
        const pickKey = `${libId}:${g.id}`;
        const selected = g.type === 'chat' && pickedChats.has(pickKey);
        const meta = g.type === 'chat'
          ? `${plural(g.chat.msgs, 'message')} · ${fmtRelative(g.chat.updated)}${g.chat.source === 'design' ? ' · Design chat' : ''}`
          : `${esc(g.subtitle || '')}${g.meta?.updated ? ` · ${fmtDate(g.meta.updated)}` : ''}`;
        const badge = showLibBadge && g.libName ? `<span class="badge lib-badge">${esc(g.libName)}</span>` : '';
        return `<div class="result-group" data-group="${esc(g.type)}:${esc(pickKey)}">
          <div class="result-head">
            <span class="result-icon ${g.type === 'chat' ? 'chat' : ''}">${icon(groupIcon(g), 14)}</span>
            <div class="rh-main">
              <a class="result-title" href="${groupUrl(g)}">${highlight(g.title, terms)}</a>
              <div class="result-sub">${badge}<span>${meta}</span><span>·</span><span>${g.hits} hit${g.hits === 1 ? '' : 's'}</span></div>
            </div>
            <div class="result-actions">
              ${g.type === 'chat' ? `<button class="check ${selected ? 'on' : ''}" data-select="${esc(g.id)}" data-select-lib="${esc(libId)}" title="${selected ? 'Deselect' : 'Select conversation'}">${icon('check', 12)}</button>` : ''}
              <a class="icon-btn" href="${groupUrl(g)}" title="Open">${icon('external', 14)}</a>
            </div>
          </div>
          ${g.snippets?.length ? `<div class="result-snippets">${g.snippets.map((s) => `<a class="snippet" href="${s.ref && s.kind === 'message' ? conversationUrl(g.id, Number(String(s.ref).split(':').pop()), libId) : groupUrl(g)}"><span>${s.html}</span></a>`).join('')}</div>` : ''}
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
      if (multiLib) params.libs = libsParamValue();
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

  if (multiLib) {
    view.querySelector('[data-scope="all"]')?.addEventListener('click', () => {
      selectedLibs = new Set(allLibs.map((l) => l.id));
      pickedChats.clear();
      saveScope('all');
      syncScopeButtons();
      syncUrl();
      run();
    });
    view.querySelectorAll('[data-scope-lib]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.scopeLib;
        if (isAllLibs()) {
          selectedLibs = new Set([id]);
        } else if (selectedLibs.has(id)) {
          selectedLibs.delete(id);
          if (!selectedLibs.size) selectedLibs = new Set(allLibs.map((l) => l.id));
        } else {
          selectedLibs.add(id);
        }
        pickedChats.clear();
        saveScope(libsParamValue());
        syncScopeButtons();
        syncUrl();
        run();
      });
    });
  }

  view.querySelectorAll('[data-type]').forEach((b) => {
    b.onclick = () => {
      type = b.dataset.type;
      view.querySelectorAll('[data-type]').forEach((x) => x.classList.toggle('active', x === b));
      syncUrl(); run();
    };
  });
  yearSel.onchange = (e) => { year = e.target.value; syncUrl(); run(); };
  view.querySelector('#search-sort').onchange = (e) => { sort = e.target.value; renderGroups(); };

  resultsEl.addEventListener('click', (e) => {
    const sel = e.target.closest('[data-select]');
    if (sel) {
      e.preventDefault();
      const id = sel.dataset.select;
      const lib = sel.dataset.selectLib || S.libId;
      const key = `${lib}:${id}`;
      if (pickedChats.has(key)) {
        pickedChats.delete(key);
        sel.classList.remove('on');
      } else {
        pickedChats.set(key, { lib, id });
        sel.classList.add('on');
      }
      updateMeta();
      return;
    }
  });

  renderGroups();
  run();
  setTimeout(() => {
    if (!q) input.focus();
  }, 30);
  ctx.setCleanup(() => { controller?.abort(); });
}
