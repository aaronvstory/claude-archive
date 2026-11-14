import { S, currentLibrary } from '../state.js?v=20261114e';
import { uploadFile, startImport, startScan, importStatus, deleteLibrary } from '../api.js?v=20261114e';
import { icon } from '../icons.js?v=20261114e';
import { esc, fmtNum, fmtBytes, fmtDate, plural, navigate, debounce } from '../util.js?v=20261114e';
import { openModal, confirmModal, toast } from '../ui.js?v=20261114e';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function renderImport(ctx) {
  const { view } = ctx;
  const libs = S.boot?.libraries || [];
  const current = currentLibrary();
  const m = S.meta;
  let busy = false;
  let pollTimer = null;

  view.innerHTML = `<div class="page">
    <div class="page-head">
      <div class="titles">
        <div class="eyebrow"><span class="rule"></span> Local · portable · offline</div>
        <h1 class="display">Import & libraries</h1>
        <p class="page-sub">Load another Claude account export. Drop the manifest and ZIP files together — the app indexes everything locally.</p>
      </div>
    </div>

    ${current ? `<div class="card import-current" style="margin-bottom:18px">
      <div style="display:flex;align-items:center;gap:12px">
        <span class="li-icon" style="width:36px;height:36px;border-radius:9px;background:var(--accent-soft);color:var(--accent-text);display:grid;place-items:center">${icon('archive', 16)}</span>
        <div style="min-width:0;flex:1"><div style="font-size:14px;font-weight:600">${esc(m.library?.name || '')}</div><div style="font-size:10.5px;color:var(--faint);margin-top:2px">${esc(m.library?.id || '')} · imported ${fmtDate(m.importedAt)}${m.exportCreatedAt ? ` · export ${fmtDate(m.exportCreatedAt)}` : ''}</div></div>
        <a class="btn small" href="#/chats">${icon('chats', 12)} Open</a>
      </div>
      <div class="ic-stats">
        <span><b>${fmtNum(m.counts.chats)}</b> conversations</span>
        <span><b>${fmtNum(m.counts.messages)}</b> messages</span>
        <span><b>${fmtNum(m.counts.projects)}</b> projects</span>
        <span><b>${fmtNum(m.counts.artifacts)}</b> artifacts</span>
        <span><b>${fmtNum(m.counts.memories)}</b> memories</span>
        <span><b>${fmtBytes(m.counts.artifactBytes)}</b> artifact files</span>
      </div>
    </div>` : ''}

    <div class="import-grid">
      <div class="card" style="padding:20px">
        <div style="font-size:14px;font-weight:600;margin-bottom:3px">Add an export</div>
        <div style="color:var(--muted);font-size:11.5px;margin-bottom:16px">Claude → Settings → Export data. Download the manifest and all ZIPs.</div>
        <div class="dropzone" id="dropzone">
          <div class="dz-icon">${icon('upload', 20)}</div>
          <h3>Drop files here</h3>
          <p>Manifest, <span class="code-inline">conversations-*.zip</span>, <span class="code-inline">projects-*.zip</span>, <span class="code-inline">frames-*.zip</span>, or individual extracted JSON files.</p>
          <div class="dz-actions">
            <button class="btn primary small" id="pick-files">${icon('file', 12)} Choose files</button>
            <button class="btn small" id="pick-folder">${icon('folder', 12)} Choose folder</button>
          </div>
          <input type="file" id="file-input" multiple hidden>
          <input type="file" id="folder-input" webkitdirectory directory multiple hidden>
        </div>
        <div style="margin-top:14px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <label style="font-size:11px;color:var(--muted)">Library name</label>
          <input class="input" id="import-name" placeholder="Optional — defaults to account name" style="flex:1;min-width:170px">
        </div>
        <div id="upload-list" class="upload-list"></div>
        <div id="import-progress" class="import-progress" hidden>
          <div class="progress-track"><div class="progress-fill" id="progress-fill"></div></div>
          <div class="progress-meta"><span id="progress-message">Preparing…</span><span class="phase" id="progress-phase"></span></div>
          <div class="import-log" id="import-log"></div>
        </div>
      </div>

      <div>
        <div class="card" style="padding:18px 20px">
          <div style="font-size:12.5px;font-weight:600">How it works</div>
          <ul class="hint-list">
            <li>Files are copied into a local library under <span class="code-inline">libraries/</span>; your original export is untouched.</li>
            <li>Each library gets its own SQLite full-text index. A 300&nbsp;MB export takes roughly 20–60 seconds.</li>
            <li>Use the whole set of ZIPs for complete data. A manifest alone only describes the parts.</li>
            <li>Already extracted? Choose the folder or drop loose <span class="code-inline">conversations.json</span> files.</li>
          </ul>
        </div>
        <div class="card" style="padding:16px 18px;margin-top:12px">
          <div style="font-size:12.5px;font-weight:600;margin-bottom:8px">Import from a server path</div>
          <div style="color:var(--muted);font-size:11px;line-height:1.55;margin-bottom:10px">For folders already on this machine, skip the upload.</div>
          <div style="display:flex;gap:6px">
            <input class="input" id="scan-path" placeholder="/Users/you/Downloads/export" style="flex:1;min-width:0">
            <button class="btn small" id="scan-btn">${icon('terminal', 12)} Import</button>
          </div>
        </div>
      </div>
    </div>

    <div class="section-head"><h2>Libraries</h2><span class="line"></span><span class="more">${plural(libs.length, 'library', 'libraries')}</span></div>
    <div class="library-list" id="library-list">
      ${libs.map((l) => `<div class="library-item ${l.id === S.libId ? 'current' : ''}">
        <span class="li-icon">${icon('archive', 14)}</span>
        <span class="li-main"><span class="li-name">${esc(l.name)}</span><span class="li-meta">${fmtNum(l.counts.chats)} conversations · ${fmtNum(l.counts.messages)} messages · ${fmtBytes(l.counts.artifactBytes)} artifacts · imported ${fmtDate(l.importedAt)}</span></span>
        <span class="li-actions">
          ${l.id === S.libId ? '<span class="badge green">Current</span>' : `<button class="btn small" data-switch="${esc(l.id)}">Open</button>`}
          <button class="icon-btn" data-delete="${esc(l.id)}" title="Delete library">${icon('trash', 14)}</button>
        </span>
      </div>`).join('') || `<div class="empty" style="padding:30px"><div class="empty-icon">${icon('archive', 20)}</div><h3>No library yet</h3><p>Add a Claude export above to get started.</p></div>`}
    </div>
  </div>`;

  const drop = view.querySelector('#dropzone');
  const fileInput = view.querySelector('#file-input');
  const folderInput = view.querySelector('#folder-input');
  const uploadList = view.querySelector('#upload-list');
  const progress = view.querySelector('#import-progress');
  const fill = view.querySelector('#progress-fill');
  const pmsg = view.querySelector('#progress-message');
  const pphase = view.querySelector('#progress-phase');
  const plog = view.querySelector('#import-log');

  const setBusy = (on) => {
    busy = on;
    view.querySelector('#pick-files').disabled = on;
    view.querySelector('#pick-folder').disabled = on;
    view.querySelector('#scan-btn').disabled = on;
  };

  const updateProgress = ({ pct, phase, message, logs }) => {
    progress.hidden = false;
    fill.style.width = `${Math.max(2, Math.min(100, pct * 100))}%`;
    pmsg.textContent = message || 'Working…';
    pphase.textContent = phase || '';
    if (logs) { plog.textContent = logs.join('\n'); plog.scrollTop = plog.scrollHeight; }
  };

  const uploadAndBuild = async (files, name) => {
    if (busy) return;
    files = [...files].filter((f) => f && f.size >= 0);
    if (!files.length) return;
    setBusy(true);
    uploadList.innerHTML = '';
    progress.hidden = false;
    fill.style.width = '2%';
    pmsg.textContent = 'Uploading files…';
    pphase.textContent = `${files.length} files`;
    const job = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));
    const totalBytes = files.reduce((n, f) => n + f.size, 0);
    let doneBytes = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const rel = f._caPath || f.webkitRelativePath || f.name;
        uploadList.insertAdjacentHTML('beforeend', `<div class="upload-item"><span class="u-name">${esc(rel)}</span><span class="u-size">${fmtBytes(f.size)}</span></div>`);
        await uploadFile(job, f, rel, (frac) => {
          const overall = (doneBytes + f.size * frac) / Math.max(1, totalBytes);
          fill.style.width = `${Math.min(70, 2 + overall * 68)}%`;
          pmsg.textContent = `Uploading ${i + 1} of ${files.length} · ${Math.round(overall * 100)}%`;
        });
        doneBytes += f.size;
        uploadList.lastElementChild.querySelector('.u-size').textContent = '✓';
      }
      pmsg.textContent = 'Starting index…';
      const { id } = await startImport(job, name);
      await pollJob(id);
    } catch (err) {
      pmsg.textContent = err.message;
      pphase.textContent = 'Error';
      fill.style.background = 'var(--red)';
      toast(err.message, 'error');
      setBusy(false);
    }
  };

  const pollJob = async (id) => {
    clearTimeout(pollTimer);
    const tick = async () => {
      try {
        const st = await importStatus(id);
        updateProgress({ pct: 0.7 + st.pct * 0.3, phase: st.phase, message: st.message, logs: st.logs });
        if (st.status === 'done') {
          fill.style.width = '100%';
          pmsg.textContent = `Library ready · ${fmtNum(st.meta?.counts?.chats || 0)} conversations`;
          pphase.textContent = 'Done';
          toast('Import complete — opening library');
          setTimeout(() => window.dispatchEvent(new CustomEvent('ca:library', { detail: st.library })), 500);
          return;
        }
        if (st.status === 'error') {
          pmsg.textContent = st.error || 'Import failed';
          pphase.textContent = 'Error';
          fill.style.background = 'var(--red)';
          setBusy(false);
          return;
        }
        pollTimer = setTimeout(tick, 550);
      } catch (err) {
        pphase.textContent = 'Reconnecting…';
        pollTimer = setTimeout(tick, 1200);
      }
    };
    tick();
  };

  view.querySelector('#pick-files').onclick = () => fileInput.click();
  view.querySelector('#pick-folder').onclick = () => folderInput.click();
  fileInput.onchange = () => uploadAndBuild(fileInput.files, view.querySelector('#import-name').value.trim());
  folderInput.onchange = () => uploadAndBuild(folderInput.files, view.querySelector('#import-name').value.trim());

  let dragDepth = 0;
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => { drop.classList.remove('over'); });
  drop.addEventListener('drop', async (e) => {
    e.preventDefault(); drop.classList.remove('over');
    const items = [...(e.dataTransfer?.items || [])];
    const files = [];
    for (const item of items) {
      if (item.kind !== 'file') continue;
      const entry = item.webkitGetAsEntry?.();
      if (entry?.isDirectory) {
        await readDir(entry, '', files).catch(() => {});
      } else {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    uploadAndBuild(files, view.querySelector('#import-name').value.trim());
  });

  async function readDir(entry, prefix, out) {
    if (entry.isFile) {
      await new Promise((res) => entry.file((f) => { try { f._caPath = prefix + entry.name; } catch {} out.push(f); res(); }, res));
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const base = prefix + entry.name + '/';
      while (true) {
        const entries = await new Promise((res) => reader.readEntries(res, res));
        if (!entries.length) break;
        for (const e of entries) await readDir(e, base, out);
      }
    }
  }

  view.querySelector('#scan-btn').onclick = async () => {
    const path = view.querySelector('#scan-path').value.trim();
    if (!path) return toast('Enter a folder or manifest path', 'error');
    if (busy) return;
    setBusy(true);
    progress.hidden = false;
    try {
      const { id } = await startScan(path, view.querySelector('#import-name').value.trim());
      await pollJob(id);
    } catch (err) {
      pmsg.textContent = err.message; pphase.textContent = 'Error';
      toast(err.message, 'error'); setBusy(false);
    }
  };

  view.querySelectorAll('[data-switch]').forEach((b) => {
    b.onclick = () => window.dispatchEvent(new CustomEvent('ca:library', { detail: b.dataset.switch }));
  });
  view.querySelectorAll('[data-delete]').forEach((b) => {
    b.onclick = async () => {
      const l = libs.find((x) => x.id === b.dataset.delete);
      const ok = await confirmModal({
        title: 'Delete library?',
        message: `This removes the local index and extracted files for <b>${esc(l?.name || b.dataset.delete)}</b>. Your original export is untouched.`,
        confirmLabel: 'Delete library', danger: true,
      });
      if (!ok) return;
      try {
        const res = await deleteLibrary(b.dataset.delete);
        S.boot = res.bootstrap;
        toast('Library deleted');
        window.dispatchEvent(new Event('ca:reload'));
      } catch (err) { toast(err.message, 'error'); }
    };
  });

  ctx.setCleanup(() => { clearTimeout(pollTimer); });
}
