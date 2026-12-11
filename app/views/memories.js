import { S } from '../state.js?v=20261212a';
import { getMemories } from '../api.js?v=20261212a';
import { icon } from '../icons.js?v=20261212a';
import { renderMarkdown, enhanceMarkdown } from '../markdown.js?v=20261212a';
import { esc, fmtDate, plural, debounce, fuzzyScore, copyText, downloadBlob, fmtBytes } from '../util.js?v=20261212a';
import { toast } from '../ui.js?v=20261212a';

export async function renderMemories(ctx) {
  const { view, route } = ctx;
  view.innerHTML = `<div class="page"><div class="skeleton" style="height:34px;width:30%;margin-bottom:14px"></div><div class="skeleton" style="height:50vh"></div></div>`;
  let data;
  try { data = S.memories || await getMemories(); S.memories = data; } catch (err) {
    view.innerHTML = `<div class="page"><div class="empty"><div class="empty-icon">${icon('alert', 20)}</div><h3>Could not load memories</h3><p>${esc(err.message)}</p></div></div>`;
    return;
  }
  const files = data.files || [];
  const projectMems = data.projectMemories || [];
  S.viewState.projectName = '';
  const groups = new Map();
  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean);
    const group = parts.length > 1 ? parts[0] : 'root';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(f);
  }
  let activeId = route.query.get('path') || files[0]?.path || (projectMems[0] ? `project:${projectMems[0].projectId}` : null);
  let filter = '';

  const allEntries = [
    ...files.map((f) => ({ id: f.path, path: f.path, title: f.path.split('/').pop(), type: 'file', content: f.content, group: f.path.split('/').filter(Boolean)[0] || 'root' })),
    ...projectMems.map((p) => ({ id: `project:${p.projectId}`, path: `project:${p.projectId}`, title: `${p.projectName || 'Project'} memory`, type: 'project', content: p.content, group: 'project memories' })),
  ];

  view.innerHTML = `<div class="page wide">
    <div class="page-head">
      <div class="titles">
        <div class="eyebrow"><span class="rule"></span> Collections · ${fmtNum(files.length)} memory files</div>
        <h1 class="display">Memories</h1>
        <p class="page-sub">The memory store Claude assembled for you and your projects. Files are stored exactly as exported.</p>
      </div>
      <div class="page-actions"><span class="badge">${plural(projectMems.length, 'project memory', 'project memories')}</span></div>
    </div>
    <div class="mem-layout">
      <div class="mem-tree">
        <div class="mt-search"><label class="field">${icon('search', 13)}<input class="input" id="mem-filter" placeholder="Filter memory files…"></label></div>
        <div class="mt-list" id="mem-list"></div>
      </div>
      <div class="mem-content" id="mem-content"></div>
    </div>
  </div>`;

  const listEl = view.querySelector('#mem-list');
  const contentEl = view.querySelector('#mem-content');
  const renderList = () => {
    const q = filter.trim().toLowerCase();
    const matched = q ? allEntries.filter((e) => `${e.path} ${e.content}`.toLowerCase().includes(q)) : allEntries;
    const byGroup = new Map();
    for (const e of matched) {
      const g = e.group;
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g).push(e);
    }
    listEl.innerHTML = [...byGroup.entries()].map(([g, items]) => `<div class="mem-group-label">${esc(g)}</div>${items.map((e) => `<button class="mem-item ${e.id === activeId ? 'active' : ''}" data-id="${esc(e.id)}" title="${esc(e.path)}">${icon(e.type === 'project' ? 'projects' : 'file', 10)} ${esc(e.title)}</button>`).join('')}`).join('')
      || `<div class="empty" style="padding:20px"><p>No memory files match.</p></div>`;
    listEl.querySelectorAll('[data-id]').forEach((b) => {
      b.onclick = () => show(b.dataset.id);
    });
  };

  const show = (id) => {
    const e = allEntries.find((x) => x.id === id) || allEntries[0];
    if (!e) {
      contentEl.innerHTML = `<div class="empty"><div class="empty-icon">${icon('memory', 20)}</div><h3>No memories</h3><p>This export doesn't contain a memory store.</p></div>`;
      return;
    }
    activeId = e.id;
    contentEl.innerHTML = `<div class="mem-head">${icon(e.type === 'project' ? 'projects' : 'file', 14)}<span class="mem-path">${esc(e.path)}</span><span class="spacer"></span><span class="badge">${fmtBytes((e.content || '').length)}</span><button class="btn small ghost" id="mem-copy">${icon('copy', 12)} Copy</button><button class="btn small ghost" id="mem-dl">${icon('download', 12)} .md</button></div><div class="md" id="mem-md"></div>`;
    contentEl.querySelector('#mem-md').innerHTML = renderMarkdown(e.content || '_(empty)_');
    enhanceMarkdown(contentEl);
    contentEl.querySelector('#mem-copy').onclick = async () => { if (await copyText(e.content || '')) toast('Copied memory file'); };
    contentEl.querySelector('#mem-dl').onclick = () => downloadBlob(new Blob([e.content || ''], { type: 'text/markdown' }), `${(e.title || 'memory').replace(/[^\w\- .]+/g, '')}.md`);
    renderList();
    history.replaceState(null, '', `#/memories?path=${encodeURIComponent(e.id)}`);
  };

  view.querySelector('#mem-filter').addEventListener('input', debounce((e) => { filter = e.target.value; renderList(); }, 120));
  renderList();
  show(activeId);
  ctx.setCleanup(() => { S.viewState.scroll = view.scrollTop; });
}
const fmtNum = (n) => Number(n).toLocaleString('en-US');
