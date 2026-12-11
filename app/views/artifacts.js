import { S } from '../state.js?v=20261212a';
import { getArtifacts, artifactFileUrl } from '../api.js?v=20261212a';
import { icon } from '../icons.js?v=20261212a';
import { renderMarkdown, enhanceMarkdown } from '../markdown.js?v=20261212a';
import { esc, fmtDate, fmtRelative, plural, fuzzyScore, debounce, fmtBytes, copyText, downloadBlob, scrollTop, plainPreview } from '../util.js?v=20261212a';
import { toast } from '../ui.js?v=20261212a';

async function artifacts() {
  if (!S.artifacts) S.artifacts = await getArtifacts();
  return S.artifacts;
}

export async function renderArtifacts(ctx) {
  const { view } = ctx;
  let data;
  try { data = await artifacts(); } catch (err) {
    view.innerHTML = `<div class="page"><div class="empty"><div class="empty-icon">${icon('alert', 20)}</div><h3>Could not load artifacts</h3><p>${esc(err.message)}</p></div></div>`;
    return;
  }
  let filter = '';
  let previewObserver = null;
  const cardPreview = (a) => {
    const htmlVersion = a.versions.find((v) => v.html) || a.versions.find((v) => v.id === a.activeVersion && v.html);
    if (htmlVersion?.html) return { kind: 'html', src: artifactFileUrl(S.libId, a.id, htmlVersion.html) };
    if (a.page) return { kind: 'md', src: artifactFileUrl(S.libId, a.id, a.page) };
    return { kind: 'none' };
  };
  const loadPreview = (el) => {
    if (el.dataset.loaded) return;
    el.dataset.loaded = '1';
    const kind = el.dataset.kind;
    if (kind === 'html') {
      const frame = document.createElement('iframe');
      frame.className = 'at-frame';
      frame.setAttribute('sandbox', '');
      frame.setAttribute('scrolling', 'no');
      frame.setAttribute('tabindex', '-1');
      frame.setAttribute('aria-hidden', 'true');
      frame.src = el.dataset.src;
      frame.addEventListener('load', () => {
        el.classList.add('loaded');
        const w = el.clientWidth || 360;
        const h = el.clientHeight || 150;
        const scale = w / 1000;
        frame.style.transform = `scale(${scale})`;
        frame.style.height = `${Math.ceil(h / scale)}px`;
      });
      el.prepend(frame);
    } else if (kind === 'md') {
      fetch(el.dataset.src).then((r) => r.text()).then((text) => {
        if (!el.isConnected) return;
        el.insertAdjacentHTML('beforeend', `<div class="at-page-preview">${esc(plainPreview(text, 900))}</div>`);
        el.classList.add('loaded');
      }).catch(() => {});
    }
  };
  const observePreviews = () => {
    previewObserver?.disconnect();
    const thumbs = view.querySelectorAll('.artifact-thumb[data-src]');
    if (!thumbs.length) return;
    if (!('IntersectionObserver' in window)) { thumbs.forEach(loadPreview); return; }
    previewObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.isIntersecting) { loadPreview(entry.target); previewObserver.unobserve(entry.target); }
    }, { root: view, rootMargin: '300px 0px' });
    thumbs.forEach((el) => previewObserver.observe(el));
  };
  const render = () => {
    const q = filter.trim();
    const list = q
      ? data.map((a) => ({ a, s: fuzzyScore(q, `${a.title} ${a.description} ${a.versions.map((v) => v.title).join(' ')}`) }))
        .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.a)
      : data;
    view.querySelector('#art-grid').innerHTML = list.map((a) => {
      const pv = cardPreview(a);
      return `<a class="artifact-card" href="#/artifacts/${encodeURIComponent(a.id)}">
      <div class="artifact-thumb ${pv.kind}" ${pv.src ? `data-src="${esc(pv.src)}" data-kind="${pv.kind}"` : ''}>
        <div class="at-lines"></div>
        ${pv.kind === 'none' ? `<span class="at-mark">◫</span>` : ''}
        <span class="at-kind">${pv.kind === 'html' ? 'HTML' : pv.kind === 'md' ? 'MD' : 'ART'}</span>
      </div>
      <div class="ac-body"><h3>${esc(a.title)}</h3><p>${esc(a.description || 'No description.')}</p>
        <div class="ac-foot"><span>${plural(a.versions.length, 'version')}</span><span>·</span><span>${fmtDate(a.updated, { year: false })}</span>${a.visibility === 'public' ? '<span class="badge green" style="margin-left:auto">Public</span>' : '<span class="badge" style="margin-left:auto">Private</span>'}</div>
      </div>
    </a>`;
    }).join('') || `<div class="empty" style="grid-column:1/-1"><div class="empty-icon">${icon('artifacts', 20)}</div><h3>No artifacts match</h3><p>Try another phrase.</p></div>`;
    view.querySelector('#art-count').textContent = `${list.length} of ${data.length}`;
    observePreviews();
  };
  view.innerHTML = `<div class="page wide">
    <div class="page-head">
      <div class="titles">
        <div class="eyebrow"><span class="rule"></span> Collections · ${fmtNum(data.reduce((n, a) => n + a.versions.length, 0))} versions</div>
        <h1 class="display">Artifacts</h1>
        <p class="page-sub">Generated pages exported from Claude, with every saved version. Previews run sandboxed.</p>
      </div>
      <div class="page-actions"><label class="field">${icon('search', 14)}<input class="input" id="art-filter" placeholder="Filter artifacts…" style="width:220px"></label></div>
    </div>
    <div id="art-count" style="color:var(--faint);font-size:11px;margin:-12px 0 14px"></div>
    <div class="artifact-grid" id="art-grid"></div>
  </div>`;
  const input = view.querySelector('#art-filter');
  input.addEventListener('input', debounce(() => { filter = input.value; render(); }, 130));
  render();
  ctx.setCleanup(() => { previewObserver?.disconnect(); S.viewState.scroll = view.scrollTop; });
}
const fmtNum = (n) => Number(n).toLocaleString('en-US');

export async function renderArtifact(ctx, id) {
  const { view, route } = ctx;
  view.innerHTML = `<div class="page"><div class="skeleton" style="height:34px;width:40%;margin-bottom:14px"></div><div class="skeleton" style="height:60vh"></div></div>`;
  let data;
  try { data = await artifacts(); } catch (err) {
    view.innerHTML = `<div class="page"><div class="empty"><div class="empty-icon">${icon('alert', 20)}</div><h3>Could not load artifacts</h3><p>${esc(err.message)}</p></div></div>`;
    return;
  }
  const a = data.find((x) => x.id === id);
  if (!a) {
    view.innerHTML = `<div class="page"><div class="empty"><div class="empty-icon">${icon('artifacts', 20)}</div><h3>Artifact not found</h3><a class="btn" href="#/artifacts">All artifacts</a></div></div>`;
    return;
  }
  S.viewState.artifactName = a.title;
  document.title = `${a.title} · Claude Archive`;
  const crumb = document.querySelector('.crumbs .current');
  if (crumb) crumb.textContent = a.title;
  const requestedVersion = route.query.get('v');
  let active = a.versions.find((v) => v.id === requestedVersion) || a.versions.find((v) => v.id === a.activeVersion) || a.versions[0] || null;
  let mode = route.query.get('mode') === 'page' ? 'page' : 'preview';

  const pageUrl = artifactFileUrl(S.libId, a.id, 'page.md');
  const versionUrl = (v) => (v?.html ? artifactFileUrl(S.libId, a.id, v.html) : null);

  view.innerHTML = `<div class="page wide">
    <div style="margin-bottom:18px"><a class="btn small ghost" href="#/artifacts">${icon('left', 12)} All artifacts</a></div>
    <div class="artifact-detail-head">
      <div class="titles">
        <div class="eyebrow"><span class="rule"></span> Artifact</div>
        <h1>${esc(a.title)}</h1>
        ${a.description ? `<div class="desc">${esc(a.description)}</div>` : ''}
        <div class="meta"><span class="badge ${a.visibility === 'public' ? 'green' : ''}">${a.visibility === 'public' ? 'Public' : 'Private'}</span><span>${active ? esc(active.title || '') : ''}</span><span>·</span><span>Updated ${fmtRelative(a.updated)}</span><span>·</span><span>${fmtBytes(a.size)}</span></div>
      </div>
      <div class="page-actions" style="padding-top:0">
        <button class="btn small primary" id="art-copy">${icon('copy', 12)} Copy Markdown</button>
        <a class="btn small" id="raw-link" target="_blank" rel="noopener">${icon('external', 12)} Open raw</a>
        <button class="btn small" id="art-download">${icon('download', 12)} Download</button>
      </div>
    </div>
    <div class="artifact-side">
      <div>
        <div class="artifact-frame-wrap">
          <div class="artifact-frame-bar">
            <span class="af-name" id="af-name">${esc(active?.html || 'page.md')}</span>
            <span class="spacer"></span>
            ${a.page ? `<div class="seg" style="height:28px"><button data-mode="preview" class="active">Preview</button><button data-mode="page">Markdown</button></div>` : ''}
            <button class="btn small" id="art-expand" title="Toggle height">${icon('maximize', 12)}</button>
          </div>
          <div id="art-stage"></div>
        </div>
        <div style="display:flex;align-items:center;gap:10px;margin-top:12px;color:var(--faint);font-size:10.5px;flex-wrap:wrap">
          <span>${plural(a.versions.length, 'saved version')}</span><span>·</span><span>${plural(a.files.length, 'file')}</span>
          ${a.comments ? `<span>·</span><span>Comments included</span>` : ''}
          <span style="margin-left:auto">Artifact ${esc(a.id)}</span>
        </div>
      </div>
      <div>
        <div class="version-list">
          <div class="vl-head">Versions</div>
          ${a.versions.map((v) => `<button class="version-item ${v.id === active?.id ? 'active' : ''}" data-version="${esc(v.id)}">
            <div class="vi-id">${esc(v.id)}</div><div class="vi-title">${esc(v.title || 'Untitled')}</div><div class="vi-date">${fmtDate(v.created)}${v.html ? '' : ' · no preview'}</div>
          </button>`).join('') || '<div class="empty" style="padding:20px"><p>No versions.</p></div>'}
        </div>
        ${a.page ? `<div class="card" style="margin-top:12px;padding:12px 14px"><div style="font-size:9.5px;text-transform:uppercase;letter-spacing:.09em;color:var(--faint);margin-bottom:5px">Page source</div><div class="mono" style="font-size:10.5px;color:var(--muted)">page.md · ${fmtBytes(a.files.includes('page.md') ? (a.versions.length ? a.size / Math.max(1, a.files.length) : 0) : 0)}</div></div>` : ''}
      </div>
    </div>
  </div>`;

  const stage = view.querySelector('#art-stage');
  const slider = (v) => {
    const url = versionUrl(v);
    view.querySelector('#af-name').textContent = v?.html || (a.page ? 'page.md' : '—');
    view.querySelector('#raw-link').href = url || pageUrl;
    if (mode === 'page' && a.page) {
      stage.innerHTML = `<div id="art-page" class="doc-content" style="border:0;border-radius:0;min-height:400px"></div>`;
      const el = stage.querySelector('#art-page');
      fetch(pageUrl).then((r) => r.text()).then((text) => { el.innerHTML = `<div class="md">${renderMarkdown(text)}</div>`; enhanceMarkdown(el); }).catch(() => { el.textContent = 'Could not load page.md'; });
      view.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === 'page'));
      return;
    }
    if (url) {
      stage.innerHTML = `<iframe class="artifact-frame" id="art-frame" sandbox="allow-scripts allow-forms allow-popups allow-modals" src="${url}" title="${esc(v.title || a.title)}"></iframe>`;
      view.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === 'preview'));
    } else if (a.page) {
      mode = 'page';
      slider(v);
    } else {
      stage.innerHTML = `<div class="empty" style="min-height:340px"><div class="empty-icon">${icon('file', 20)}</div><h3>No preview available</h3><p>This version has no HTML file.</p></div>`;
    }
  };
  slider(active);

  view.querySelectorAll('[data-version]').forEach((b) => {
    b.onclick = () => {
      active = a.versions.find((v) => v.id === b.dataset.version);
      view.querySelectorAll('[data-version]').forEach((x) => x.classList.toggle('active', x === b));
      const qs = new URLSearchParams({ v: active.id });
      if (mode === 'page') qs.set('mode', 'page');
      history.replaceState(null, '', `#/artifacts/${encodeURIComponent(a.id)}?${qs}`);
      slider(active);
    };
  });
  view.querySelectorAll('[data-mode]').forEach((b) => {
    b.onclick = () => {
      mode = b.dataset.mode;
      const qs = new URLSearchParams({ v: active.id });
      if (mode === 'page') qs.set('mode', 'page');
      history.replaceState(null, '', `#/artifacts/${encodeURIComponent(a.id)}?${qs}`);
      slider(active);
    };
  });
  view.querySelector('#art-expand').onclick = () => {
    const frame = view.querySelector('#art-frame') || view.querySelector('#art-page');
    if (!frame) return;
    const tall = frame.dataset.tall === '1';
    frame.style.height = tall ? '' : '86vh';
    frame.dataset.tall = tall ? '0' : '1';
  };
  view.querySelector('#art-copy').onclick = async () => {
    try {
      let text;
      if (a.page) {
        text = await (await fetch(pageUrl)).text();
      } else if (versionUrl(active)) {
        const html = await (await fetch(versionUrl(active))).text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        doc.querySelectorAll('script,style,noscript').forEach((el) => el.remove());
        const body = (doc.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
        text = `# ${a.title}\n\n${a.description || ''}\n\n${body}`.trim() + '\n';
      } else {
        text = `# ${a.title}\n\n${a.description || ''}\n\n${active ? `Version ${active.id} · ${active.created || ''}` : ''}`.trim() + '\n';
      }
      if (await copyText(text)) toast(`Copied artifact Markdown (${fmtBytes(text.length)})`);
      else toast('Clipboard unavailable', 'error');
    } catch { toast('Could not copy Markdown', 'error'); }
  };
  view.querySelector('#art-download').onclick = async () => {
    const v = active;
    const url = versionUrl(v) || pageUrl;
    try {
      const r = await fetch(url);
      const blob = await r.blob();
      const ext = v?.html ? 'html' : 'md';
      downloadBlob(blob, `${a.title.replace(/[^\w\- ]+/g, '').trim() || 'artifact'}-${v?.id || 'page'}.${ext}`);
      toast('Downloaded artifact');
    } catch { toast('Download failed', 'error'); }
  };
  stage.addEventListener('click', (e) => {
    const link = e.target.closest('a');
    if (!link) return;
  });
  ctx.setCleanup(() => { S.viewState.scroll = view.scrollTop; });
}
