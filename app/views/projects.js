import { S } from '../state.js?v=20261114e';
import { getProjects } from '../api.js?v=20261114e';
import { icon } from '../icons.js?v=20261114e';
import { renderMarkdown, enhanceMarkdown } from '../markdown.js?v=20261114e';
import { esc, fmtNum, fmtDate, fmtRelative, plural, navigate, fuzzyScore, copyText, downloadBlob, debounce, fmtBytes, plainPreview } from '../util.js?v=20261114e';
import { toast } from '../ui.js?v=20261114e';

async function projects() {
  if (!S.projects) S.projects = await getProjects();
  return S.projects;
}

export async function renderProjects(ctx) {
  const { view } = ctx;
  let data = await projects();
  let filter = '';
  const render = () => {
    const q = filter.trim();
    const list = q
      ? data.map((p) => ({ p, s: fuzzyScore(q, `${p.name} ${p.description} ${p.docs.map((d) => d.filename).join(' ')}`) }))
        .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.p)
      : data;
    view.querySelector('#proj-grid').innerHTML = list.map((p) => `<a class="project-card" href="#/projects/${encodeURIComponent(p.id)}">
      <div class="pc-top"><span class="pc-icon">${icon('projects', 14)}</span>${p.private ? `<span class="badge">Private</span>` : ''}<span class="pc-date">${fmtDate(p.updated, { year: false })}</span></div>
      <h3>${esc(p.name)}</h3>
      <p>${esc(plainPreview(p.description, 220) || 'No description.')}</p>
      <div class="pc-foot"><span>${plural(p.docs.length, 'document')}</span><span>·</span><span>${p.docs.reduce((n, d) => n + (d.content?.length || 0), 0).toLocaleString()} chars</span></div>
    </a>`).join('') || `<div class="empty" style="grid-column:1/-1"><div class="empty-icon">${icon('projects', 20)}</div><h3>No projects match</h3><p>Try another phrase.</p></div>`;
    const count = view.querySelector('#proj-count');
    if (count) count.textContent = `${list.length} of ${data.length}`;
  };
  view.innerHTML = `<div class="page wide">
    <div class="page-head">
      <div class="titles">
        <div class="eyebrow"><span class="rule"></span> Collections · ${fmtNum(data.length)} projects</div>
        <h1 class="display">Projects</h1>
        <p class="page-sub">Project instructions, knowledge documents and prompt templates from your Claude account.</p>
      </div>
      <div class="page-actions"><label class="field">${icon('search', 14)}<input class="input" id="proj-filter" placeholder="Filter projects…" style="width:220px"></label></div>
    </div>
    <div id="proj-count" style="color:var(--faint);font-size:11px;margin:-12px 0 14px"></div>
    <div class="project-grid" id="proj-grid"></div>
  </div>`;
  const input = view.querySelector('#proj-filter');
  input.addEventListener('input', debounce(() => { filter = input.value; render(); }, 130));
  render();
  view.scrollTop = S.viewState.scroll || 0;
  ctx.setCleanup(() => { S.viewState.scroll = view.scrollTop; });
}

export async function renderProject(ctx, id) {
  const { view, route } = ctx;
  view.innerHTML = `<div class="page"><div class="skeleton" style="height:34px;width:35%;margin-bottom:14px"></div><div class="skeleton" style="height:260px"></div></div>`;
  let data;
  try { data = await projects(); } catch (err) {
    view.innerHTML = `<div class="page"><div class="empty"><div class="empty-icon">${icon('alert', 20)}</div><h3>Could not load projects</h3><p>${esc(err.message)}</p></div></div>`;
    return;
  }
  const p = data.find((x) => x.id === id);
  const projectMarkdown = (proj) => `# ${proj.name}\n\n${proj.description || ''}\n\n${proj.prompt ? `## Prompt template\n\n${proj.prompt}\n\n` : ''}${proj.docs.map((d) => `## ${d.filename}\n\n${d.content}`).join('\n\n---\n\n')}`.trim() + '\n';
  if (!p) {
    view.innerHTML = `<div class="page"><div class="empty"><div class="empty-icon">${icon('projects', 20)}</div><h3>Project not found</h3><a class="btn" href="#/projects">All projects</a></div></div>`;
    return;
  }
  S.viewState.projectName = p.name;
  document.title = `${p.name} · Claude Archive`;
  const crumb = document.querySelector('.crumbs .current');
  if (crumb) crumb.textContent = p.name;
  const requested = route.query.get('doc');
  let active = p.docs.find((d) => d.id === requested || d.filename === requested) || p.docs[0] || null;
  view.innerHTML = `<div class="page wide">
    <div style="margin-bottom:18px"><a class="btn small ghost" href="#/projects">${icon('left', 12)} All projects</a></div>
    <div class="project-detail-head">
      <div class="titles">
        <div class="eyebrow"><span class="rule"></span> Project</div>
        <h1>${esc(p.name)}</h1>
        ${p.description ? `<div class="desc">${esc(p.description)}</div>` : ''}
        <div class="meta"><span>${plural(p.docs.length, 'document')}</span><span>·</span><span>Created ${fmtDate(p.created)}</span><span>·</span><span>Updated ${fmtRelative(p.updated)}</span>${p.private ? '<span>·</span><span class="badge">Private</span>' : ''}</div>
      </div>
      <div class="page-actions" style="padding-top:0">
        <button class="btn small primary" id="copy-all">${icon('copy', 12)} Copy Markdown</button>
        <button class="btn small" id="download-proj">${icon('download', 12)} Download .md</button>
        <button class="btn small ghost" id="copy-prompt">Copy prompt</button>
      </div>
    </div>
    ${p.prompt ? `<details class="project-prompt" ${p.prompt.length < 600 ? 'open' : ''}>
      <summary>${icon('terminal', 13)} Project instructions <span class="muted">${fmtBytes(p.prompt.length)}</span><span class="spacer"></span><button class="btn small ghost" type="button" id="copy-prompt-inline">${icon('copy', 12)} Copy</button></summary>
      <pre class="project-prompt-body">${esc(p.prompt)}</pre>
    </details>` : ''}
    ${p.docs.length ? `<div class="proj-layout">
      <div class="doc-list"><div class="dl-head">Documents</div>
        ${p.docs.map((d) => `<button class="doc-item ${d.id === active?.id ? 'active' : ''}" data-doc="${esc(d.id)}"><div class="di-name">${esc(d.filename)}</div><div style="color:var(--faint);font-size:9.5px;margin-top:2px">${fmtNum(d.content.length)} chars</div></button>`).join('')}
      </div>
      <div class="doc-content" id="doc-content"></div>
    </div>` : `<div class="card"><div class="empty"><div class="empty-icon">${icon('file', 20)}</div><h3>No documents</h3><p>This project has no knowledge documents.${p.prompt ? ' It does have a prompt template.' : ''}</p></div>${p.prompt ? `<div style="padding:0 26px 26px"><pre class="raw-json">${esc(p.prompt)}</pre></div>` : ''}</div>`}
  </div>`;

  const content = view.querySelector('#doc-content');
  const showDoc = (d) => {
    if (!content) return;
    active = d;
    content.innerHTML = `<div class="doc-toolbar"><span class="name">${esc(d.filename)}</span><span class="spacer"></span><button class="btn small ghost" id="doc-copy">${icon('copy', 12)} Copy</button><a class="btn small ghost" id="doc-dl">${icon('download', 12)} .md</a></div><div class="md" id="doc-md"></div>`;
    content.querySelector('#doc-md').innerHTML = renderMarkdown(d.content || '_(empty document)_');
    enhanceMarkdown(content);
    content.querySelector('#doc-copy').onclick = async () => {
      if (await copyText(d.content || '')) toast('Copied document');
    };
    content.querySelector('#doc-dl').onclick = () => downloadBlob(new Blob([d.content || ''], { type: 'text/markdown' }), d.filename.split('/').pop().endsWith('.md') ? d.filename.split('/').pop() : `${d.filename}.md`);
    view.querySelectorAll('[data-doc]').forEach((b) => b.classList.toggle('active', b.dataset.doc === d.id));
    history.replaceState(null, '', `#/projects/${encodeURIComponent(p.id)}?doc=${encodeURIComponent(d.id)}`);
    view.scrollTop = 0;
  };
  if (active) showDoc(active);
  view.querySelectorAll('[data-doc]').forEach((b) => {
    b.onclick = () => showDoc(p.docs.find((d) => d.id === b.dataset.doc));
  });
  view.querySelector('#copy-prompt').onclick = async () => {
    const text = p.prompt || p.docs.map((d) => `## ${d.filename}\n\n${d.content}`).join('\n\n---\n\n') || p.description;
    if (await copyText(text)) toast('Copied project prompt');
  };
  view.querySelector('#copy-prompt-inline')?.addEventListener('click', async (e) => {
    e.preventDefault();
    if (await copyText(p.prompt || '')) toast('Copied project instructions');
  });
  view.querySelector('#copy-all').onclick = async () => {
    const text = projectMarkdown(p);
    if (await copyText(text)) toast(`Copied entire project as Markdown (${fmtBytes(text.length)})`);
    else toast('Clipboard unavailable', 'error');
  };
  view.querySelector('#download-proj').onclick = () => {
    const text = projectMarkdown(p);
    downloadBlob(new Blob([text], { type: 'text/markdown' }), `${p.name.replace(/[^\w\- ]+/g, '').trim() || 'project'}.md`);
  };
  ctx.setCleanup(() => { S.viewState.scroll = view.scrollTop; });
}
