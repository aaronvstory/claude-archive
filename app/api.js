let currentLib = null;

export function setLibrary(id) { currentLib = id || null; }
export function getLibrary() { return currentLib; }

function withLib(url) {
  if (!currentLib) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}lib=${encodeURIComponent(currentLib)}`;
}

export async function apiJSON(url, opts = {}) {
  const res = await fetch(withLib(url), {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  return res.json();
}

export const getBootstrap = () => apiJSON('/api/bootstrap');
export const getIndex = () => apiJSON('/api/index');
export const getChat = (id) => apiJSON(`/api/chat/${encodeURIComponent(id)}`);
export const getProjects = () => apiJSON('/api/projects');
export const getMemories = () => apiJSON('/api/memories');
export const getArtifacts = () => apiJSON('/api/artifacts');
export const getAccount = () => apiJSON('/api/account');

export async function search(params, signal) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') qs.set(k, v);
  return apiJSON(`/api/search?${qs}`, { signal });
}

export async function exportChats(body) {
  const res = await fetch(withLib('/api/export'), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  return res;
}

export async function exportEstimate(body, signal) {
  const res = await fetch(withLib('/api/export/estimate'), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  return res.json();
}

export async function exportText(body) {
  const res = await exportChats({ ...body, copy: true });
  return res.text();
}

export async function exportTextWithMeta(body) {
  const res = await exportChats({ ...body, copy: true });
  const text = await res.text();
  const words = Number(res.headers.get('x-word-count') || 0);
  const bytes = Number(res.headers.get('x-content-length') || text.length);
  return { text, words, bytes };
}

export async function deleteLibrary(id) {
  const res = await fetch('/api/libraries/delete', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
  });
  if (!res.ok) throw new Error('Could not delete library');
  return res.json();
}

export async function revealLibrary(opts = {}) {
  const res = await fetch('/api/libraries/reveal', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opts),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not open folder');
  return res.json();
}

export async function startScan(pathOrPaths, name) {
  const payload = Array.isArray(pathOrPaths) ? { paths: pathOrPaths, name } : { path: pathOrPaths, name };
  const res = await fetch('/api/import/scan', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not start import');
  return res.json();
}

export async function startImport(job, name) {
  const res = await fetch('/api/import/start', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job, name }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not start import');
  return res.json();
}

export function uploadFile(jobId, file, relPath, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const qs = new URLSearchParams({ job: jobId, path: relPath || file.name });
    xhr.open('POST', `/api/import/upload?${qs}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try { resolve(JSON.parse(xhr.responseText)); } catch { resolve({ ok: true }); }
      } else reject(new Error(`Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('Upload failed'));
    xhr.send(file);
  });
}

export async function importStatus(id) {
  return apiJSON(`/api/import/status?id=${encodeURIComponent(id)}`);
}

export function artifactFileUrl(lib, id, rel) {
  return `/api/artifact-file/${encodeURIComponent(lib)}/${encodeURIComponent(id)}/${rel.split('/').map(encodeURIComponent).join('/')}`;
}
