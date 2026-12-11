import { S } from '../state.js?v=20261212a';
import { getAccount } from '../api.js?v=20261212a';
import { icon } from '../icons.js?v=20261212a';
import { esc, fmtNum, fmtDate, fmtDateTime, fmtBytes, downloadBlob, plural } from '../util.js?v=20261212a';
import { toast } from '../ui.js?v=20261212a';

export async function renderAccount(ctx) {
  const { view } = ctx;
  view.innerHTML = `<div class="page"><div class="skeleton" style="height:34px;width:30%;margin-bottom:14px"></div><div class="skeleton" style="height:260px"></div></div>`;
  let data;
  try { data = S.account || await getAccount(); S.account = data; } catch (err) {
    view.innerHTML = `<div class="page"><div class="empty"><div class="empty-icon">${icon('alert', 20)}</div><h3>Could not load account</h3><p>${esc(err.message)}</p></div></div>`;
    return;
  }
  const m = S.meta;
  const c = m.counts;
  const users = data.users || [];
  const events = (data.loginEvents || []).slice().sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
  const user = users[0] || {};
  let sortKey = 'timestamp';
  let sortDir = -1;
  let filter = '';
  const initial = (user.full_name || m.account?.name || 'C').trim().charAt(0).toUpperCase();

  view.innerHTML = `<div class="page">
    <div class="page-head">
      <div class="titles">
        <div class="eyebrow"><span class="rule"></span> Account & security</div>
        <h1 class="display">Account</h1>
        <p class="page-sub">Profile and login history from the light metadata portion of the export.</p>
      </div>
      <div class="page-actions"><button class="btn small" id="csv-btn">${icon('download', 12)} Login CSV</button></div>
    </div>

    <div class="account-head">
      <div class="account-avatar">${esc(initial)}</div>
      <div><h2>${esc(user.full_name || m.account?.name || 'Account')}</h2>
        <div class="email">${esc(user.email_address || m.account?.email || '')}</div>
        <div class="uuid">${esc(user.uuid || m.account?.uuid || '')}</div>
      </div>
      <div style="margin-left:auto;text-align:right;color:var(--faint);font-size:10.5px">
        <div>Imported ${fmtDate(m.importedAt)}</div>
        <div>Export ${m.exportCreatedAt ? fmtDate(m.exportCreatedAt) : '—'}</div>
      </div>
    </div>

    <div class="stat-grid" style="margin-top:14px">
      <div class="stat"><div class="label">Conversations</div><div class="value">${fmtNum(c.chats)}</div><div class="sub">${fmtNum(c.messages)} messages</div></div>
      <div class="stat"><div class="label">Text volume</div><div class="value">${fmtBytes(c.chars)}</div><div class="sub">${fmtNum(c.tools)} tool calls</div></div>
      <div class="stat"><div class="label">Artifacts</div><div class="value">${fmtNum(c.artifacts)}</div><div class="sub">${fmtNum(c.artifactVersions)} versions · ${fmtBytes(c.artifactBytes)}</div></div>
      <div class="stat"><div class="label">Logins</div><div class="value">${fmtNum(c.loginEvents)}</div><div class="sub">${data.loginEvents?.length ? `last ${fmtDate(events[0]?.timestamp)}` : 'none in export'}</div></div>
    </div>

    <div class="account-grid">
      <div class="card">
        <div style="padding:14px 18px;border-bottom:1px solid var(--line);font-size:12.5px;font-weight:600">Archive details</div>
        <div class="detail-list">
          <div class="detail-row"><span class="k">Library</span><span class="v">${esc(m.library?.name || '')} <span class="mono" style="color:var(--faint);font-size:10px">${esc(m.library?.id || '')}</span></span></div>
          <div class="detail-row"><span class="k">Conversations</span><span class="v">${plural(c.chats, 'conversation')} · ${plural(c.messages, 'message')}</span></div>
          <div class="detail-row"><span class="k">Date span</span><span class="v">${fmtDate(m.span?.from)} — ${fmtDate(m.span?.to)}</span></div>
          <div class="detail-row"><span class="k">Projects</span><span class="v">${plural(c.projects, 'project')} · ${plural(c.projectDocs, 'document')}</span></div>
          <div class="detail-row"><span class="k">Memory files</span><span class="v">${plural(c.memories, 'file')} · ${plural(c.projectMemories, 'project memory', 'project memories')}</span></div>
          <div class="detail-row"><span class="k">Logins</span><span class="v">${plural(c.loginEvents, 'event')}</span></div>
          <div class="detail-row"><span class="k">Import time</span><span class="v">${m.buildSeconds ? `${m.buildSeconds.toFixed(1)}s` : '—'}</span></div>
        </div>
      </div>
      <div class="card" style="padding:18px 20px">
        <div style="font-size:12.5px;font-weight:600;margin-bottom:10px">What's in this export</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          ${(m.sourceCategories || []).map((cat) => `<span class="badge outline">${esc(cat)}</span>`).join('') || '<span class="badge outline">conversations</span>'}
        </div>
        <p style="color:var(--muted);font-size:11.5px;line-height:1.65;margin-top:14px">Everything here is read directly from your local export. Search, summaries and exports run on this machine. Artifact previews are sandboxed and may load their own external assets.</p>
        <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
          <a class="btn small" href="#/import">${icon('upload', 12)} Import another export</a>
          <button class="btn small ghost" id="copy-summary">${icon('copy', 12)} Copy summary</button>
        </div>
      </div>
    </div>

    <div class="card login-card">
      <div class="login-toolbar">
        <label class="field">${icon('search', 13)}<input class="input" id="login-filter" placeholder="Filter by browser, OS, IP, location…"></label>
        <span class="count-label" id="login-count"></span>
      </div>
      <div class="table-wrap"><table class="data" id="login-table">
        <thead><tr>
          <th data-sort="timestamp">When <span class="sort-arrow"></span></th>
          <th data-sort="browser">Browser <span class="sort-arrow"></span></th>
          <th data-sort="os">OS <span class="sort-arrow"></span></th>
          <th data-sort="method">Method <span class="sort-arrow"></span></th>
          <th data-sort="location">Location <span class="sort-arrow"></span></th>
          <th data-sort="ip">IP <span class="sort-arrow"></span></th>
        </tr></thead>
        <tbody></tbody>
      </table></div>
    </div>
  </div>`;

  const tbody = view.querySelector('#login-table tbody');
  const count = view.querySelector('#login-count');
  const get = (e, k) => {
    if (k === 'timestamp') return e.timestamp || '';
    if (k === 'browser') return `${e.user_agent?.browser_family || ''} ${e.user_agent?.browser_version || ''}`;
    if (k === 'os') return `${e.user_agent?.os_family || ''} ${e.user_agent?.os_version || ''}`;
    if (k === 'method') return e.method || '';
    if (k === 'location') return [e.location_info?.city, e.location_info?.region, e.location_info?.country].filter(Boolean).join(', ');
    if (k === 'ip') return e.ip_address || '';
    return '';
  };
  const render = () => {
    let list = events;
    const q = filter.trim().toLowerCase();
    if (q) list = list.filter((e) => ['browser', 'os', 'method', 'location', 'ip'].some((k) => get(e, k).toLowerCase().includes(q)));
    list = [...list].sort((a, b) => {
      const va = get(a, sortKey), vb = get(b, sortKey);
      return va < vb ? -sortDir : va > vb ? sortDir : 0;
    });
    tbody.innerHTML = list.map((e) => `<tr>
      <td style="white-space:nowrap">${fmtDateTime(e.timestamp)}</td>
      <td>${esc(e.user_agent?.browser_family || '')} <span class="muted">${esc(e.user_agent?.browser_version || '')}</span></td>
      <td>${esc(e.user_agent?.os_family || '')}</td>
      <td>${esc(e.method || '')}</td>
      <td>${esc([e.location_info?.city, e.location_info?.region, e.location_info?.country].filter(Boolean).join(', ') || '—')}</td>
      <td class="mono">${esc(e.ip_address || '')}</td>
    </tr>`).join('') || `<tr><td colspan="6" style="text-align:center;color:var(--faint);padding:24px">No login events match.</td></tr>`;
    count.textContent = `${list.length} of ${events.length} events`;
    view.querySelectorAll('th[data-sort]').forEach((th) => {
      th.querySelector('.sort-arrow').textContent = th.dataset.sort === sortKey ? (sortDir === 1 ? '↑' : '↓') : '';
    });
  };
  view.querySelectorAll('th[data-sort]').forEach((th) => {
    th.onclick = () => {
      if (sortKey === th.dataset.sort) sortDir *= -1;
      else { sortKey = th.dataset.sort; sortDir = 1; }
      render();
    };
  });
  view.querySelector('#login-filter').addEventListener('input', (e) => { filter = e.target.value; render(); });
  view.querySelector('#csv-btn').onclick = () => {
    const rows = [['timestamp', 'browser', 'browser_version', 'os', 'os_version', 'method', 'city', 'region', 'country', 'ip']];
    for (const e of events) rows.push([e.timestamp, e.user_agent?.browser_family, e.user_agent?.browser_version, e.user_agent?.os_family, e.user_agent?.os_version, e.method, e.location_info?.city, e.location_info?.region, e.location_info?.country, e.ip_address]);
    const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replaceAll('"', '""')}"`).join(',')).join('\n');
    downloadBlob(new Blob([csv], { type: 'text/csv' }), 'claude-login-history.csv');
  };
  view.querySelector('#copy-summary').onclick = async () => {
    const text = `Claude archive: ${c.chats} conversations, ${c.messages} messages, ${c.artifacts} artifacts, ${c.projects} projects.\nSpan: ${fmtDate(m.span?.from)} — ${fmtDate(m.span?.to)}\nImported: ${fmtDateTime(m.importedAt)}`;
    try { await navigator.clipboard.writeText(text); toast('Copied archive summary'); } catch { toast('Clipboard unavailable', 'error'); }
  };
  render();
  ctx.setCleanup(() => { S.viewState.scroll = view.scrollTop; });
}
