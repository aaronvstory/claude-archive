import { S, currentLibrary } from '../state.js?v=20261212a';
import { uploadFile, startImport, startScan, importStatus, deleteLibrary, revealLibrary } from '../api.js?v=20261212a';
import { icon } from '../icons.js?v=20261212a';
import { esc, fmtNum, fmtBytes, fmtDate, plural, isMac } from '../util.js?v=20261212a';
import { confirmModal, toast } from '../ui.js?v=20261212a';

export async function renderImport(ctx) {
  const { view } = ctx;
  const libs = S.boot?.libraries || [];
  const current = currentLibrary();
  const m = S.meta;
  const desktop = !!window.claudeArchive?.isDesktop;
  const fmName = isMac ? 'Finder' : 'File Explorer';
  const revealVerb = isMac ? 'Reveal in Finder' : 'Show in Explorer';
  const totalDiskBytes = libs.reduce((n, l) => n + (l.diskBytes || 0), 0);
  let busy = false;
  let pollTimer = null;

  view.innerHTML = `<div class="page">
    <div class="page-head">
      <div class="titles">
        <h1 class="display">Import &amp; libraries</h1>
        <p class="page-sub">Import Claude account exports into your local library folder. Original export files are never modified, so you can delete them after importing.</p>
      </div>
      <div class="page-actions">
        <button class="btn small" id="open-libs-folder">${icon('folder', 13)} Open in ${fmName}</button>
      </div>
    </div>

    ${current ? `<div class="card import-current" style="margin-bottom:18px">
      <div style="display:flex;align-items:center;gap:12px">
        <span class="li-icon" style="width:36px;height:36px;border-radius:9px;background:var(--accent-soft);color:var(--accent-text);display:grid;place-items:center">${icon('archive', 16)}</span>
        <div style="min-width:0;flex:1"><div style="font-size:14px;font-weight:600">${esc(m.library?.name || '')}</div><div style="font-size:10.5px;color:var(--faint);margin-top:2px">${esc(m.library?.id || '')} · imported ${fmtDate(m.importedAt)}${m.exportCreatedAt ? ` · export ${fmtDate(m.exportCreatedAt)}` : ''}</div></div>
        <button class="btn small ghost" data-reveal="${esc(m.library?.id || '')}" title="${revealVerb}">${icon('folder', 12)} ${revealVerb}</button>
        <a class="btn small" href="#/chats">${icon('chats', 12)} Open</a>
      </div>
      <div class="ic-stats">
        <span><b>${fmtNum(m.counts.chats)}</b> ${m.counts.chats === 1 ? 'conversation' : 'conversations'}</span>
        <span><b>${fmtNum(m.counts.messages)}</b> ${m.counts.messages === 1 ? 'message' : 'messages'}</span>
        <span><b>${fmtNum(m.counts.projects)}</b> ${m.counts.projects === 1 ? 'project' : 'projects'}</span>
        <span><b>${fmtNum(m.counts.artifacts)}</b> ${m.counts.artifacts === 1 ? 'artifact' : 'artifacts'}</span>
        <span><b>${fmtNum(m.counts.memories)}</b> ${m.counts.memories === 1 ? 'memory' : 'memories'}</span>
        <span><b>${fmtBytes(current.diskBytes || m.counts.artifactBytes)}</b> on disk</span>
      </div>
    </div>` : ''}

    <div class="import-grid">
      <div class="card" style="padding:20px">
        <div style="font-size:14px;font-weight:600;margin-bottom:3px">Add an archive</div>
        <div style="color:var(--muted);font-size:11.5px;margin-bottom:16px">Claude → Settings → Export data. Pick the folder, manifest + ZIPs, or an older Claude Archive folder.</div>
        <div class="dropzone" id="dropzone">
          <div class="dz-icon">${icon('upload', 20)}</div>
          <h3>${desktop ? 'Choose files or drop an export' : 'Drop files here'}</h3>
          <p>Manifest, <span class="code-inline">conversations-*.zip</span>, extracted folders, or an existing indexed <span class="code-inline">libraries/</span> archive.</p>
          <div class="dz-actions">
            <button class="btn primary small" id="pick-files">${icon('file', 12)} Choose files</button>
            <button class="btn small" id="pick-folder">${icon('folder', 12)} Choose folder</button>
          </div>
          <input type="file" id="file-input" multiple hidden>
          <input type="file" id="folder-input" webkitdirectory directory multiple hidden>
        </div>
        <div style="margin-top:14px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <label style="font-size:11px;color:var(--muted)" for="import-name">Archive name</label>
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
          <div style="font-size:12.5px;font-weight:600">Central library storage</div>
          <ul class="hint-list">
            <li>Archives are copied into one self-contained folder so original export ZIPs can be safely deleted afterward.</li>
            <li>Each archive keeps its own SQLite full-text index. Search can query one archive or all archives together.</li>
            <li>Every archive below can be opened in ${fmName} or deleted individually.</li>
          </ul>
          ${S.boot?.librariesDir ? `<div class="storage-path-row">
            <span class="code-inline storage-path" title="${esc(S.boot.librariesDir)}">${esc(S.boot.librariesDir)}</span>
          </div>` : ''}
        </div>
        <div class="card" style="padding:16px 18px;margin-top:12px">
          <div style="font-size:12.5px;font-weight:600;margin-bottom:8px">Import from a folder path</div>
          <div style="color:var(--muted);font-size:11px;line-height:1.55;margin-bottom:10px">Paste a local export folder, manifest path, or an existing library folder.</div>
          <div style="display:flex;gap:6px">
            <input class="input" id="scan-path" placeholder="${isMac ? '/path/to/claude-export' : 'B:/claude-export'}" style="flex:1;min-width:0">
            <button class="btn small" id="scan-btn">${icon('terminal', 12)} Import</button>
          </div>
        </div>
      </div>
    </div>

    <div class="section-head"><h2>Installed archives</h2><span class="line"></span><span class="more">${plural(libs.length, 'archive')}${totalDiskBytes ? ` · ${fmtBytes(totalDiskBytes)} total` : ''}</span></div>
    <div class="library-list" id="library-list">
      ${libs.map((l) => `<div class="library-item ${l.id === S.libId ? 'current' : ''}">
        <span class="li-icon">${icon('archive', 14)}</span>
        <span class="li-main"><span class="li-name">${esc(l.name)}</span><span class="li-meta">${plural(l.counts.chats, 'conversation')} · ${plural(l.counts.messages, 'message')}${l.diskBytes ? ` · ${fmtBytes(l.diskBytes)}` : ''} · imported ${fmtDate(l.importedAt)}</span></span>
        <span class="li-actions">
          ${l.id === S.libId ? '<span class="badge green">Current</span>' : `<button class="btn small" data-switch="${esc(l.id)}">Open</button>`}
          <button class="btn small ghost" data-reveal="${esc(l.id)}" title="${revealVerb}">${icon('folder', 12)} ${fmName}</button>
          <button class="icon-btn danger-hover" data-delete="${esc(l.id)}" title="Delete archive">${icon('trash', 14)}</button>
        </span>
      </div>`).join('') || `<div class="empty" style="padding:30px"><div class="empty-icon">${icon('archive', 20)}</div><h3>No archives yet</h3><p>Import a Claude export above to get started.</p></div>`}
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

  const runScanPaths = async (paths, name) => {
    if (!paths || !paths.length || busy) return;
    setBusy(true);
    uploadList.innerHTML = '';
    progress.hidden = false;
    fill.style.background = 'var(--accent)';
    fill.style.width = '5%';
    pmsg.textContent = 'Starting local import…';
    pphase.textContent = `${paths.length} selected`;
    try {
      const { id } = await startScan(paths, name);
      await pollJob(id);
    } catch (err) {
      pmsg.textContent = err.message;
      pphase.textContent = 'Error';
      fill.style.background = 'var(--red)';
      toast(err.message, 'error');
      setBusy(false);
    }
  };

  view.querySelector('#open-libs-folder').onclick = async () => {
    try { await revealLibrary({ root: true }); } catch (err) { toast(err.message, 'error'); }
  };

  view.querySelector('#pick-files').onclick = async () => {
    if (desktop && window.claudeArchive.pickFiles) {
      const paths = await window.claudeArchive.pickFiles();
      if (paths?.length) runScanPaths(paths, view.querySelector('#import-name').value.trim());
      return;
    }
    fileInput.click();
  };
  view.querySelector('#pick-folder').onclick = async () => {
    if (desktop && window.claudeArchive.pickFolder) {
      const folder = await window.claudeArchive.pickFolder();
      if (folder) runScanPaths([folder], view.querySelector('#import-name').value.trim());
      return;
    }
    folderInput.click();
  };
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
    const p = view.querySelector('#scan-path').value.trim();
    if (!p) return toast('Enter a folder or manifest path', 'error');
    await runScanPaths([p], view.querySelector('#import-name').value.trim());
  };

  view.querySelectorAll('[data-switch]').forEach((b) => {
    b.onclick = () => window.dispatchEvent(new CustomEvent('ca:library', { detail: b.dataset.switch }));
  });
  view.querySelectorAll('[data-reveal]').forEach((b) => {
    b.onclick = async () => {
      try { await revealLibrary({ id: b.dataset.reveal }); } catch (err) { toast(err.message, 'error'); }
    };
  });
  view.querySelectorAll('[data-delete]').forEach((b) => {
    b.onclick = async () => {
      const l = libs.find((x) => x.id === b.dataset.delete);
      const sizeBit = l?.diskBytes ? ` (${fmtBytes(l.diskBytes)})` : '';
      const ok = await confirmModal({
        title: `Delete “${l?.name || b.dataset.delete}”?`,
        message: `This permanently deletes the indexed library and files${sizeBit} from Claude Archive. Any original export files elsewhere on your computer stay untouched.`,
        confirmLabel: 'Delete archive', danger: true,
      });
      if (!ok) return;
      try {
        const res = await deleteLibrary(b.dataset.delete);
        S.boot = res.bootstrap;
        toast(`Deleted ${l?.name || 'archive'}`);
        window.dispatchEvent(new Event('ca:reload'));
      } catch (err) { toast(err.message, 'error'); }
    };
  });

  ctx.setCleanup(() => { clearTimeout(pollTimer); });
}
