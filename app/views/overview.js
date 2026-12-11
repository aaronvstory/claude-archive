import { S, currentLibrary, conversationUrl } from '../state.js?v=20261212a';
import { getProjects, getArtifacts } from '../api.js?v=20261212a';
import { icon } from '../icons.js?v=20261212a';
import { esc, fmtNum, fmtDate, fmtRelative, fmtBytes, plural, monthLabel, navigate } from '../util.js?v=20261212a';
import { openModal, openExportModal } from '../ui.js?v=20261212a';

function statCard(label, value, sub, iconName) {
  return `<div class="stat">
    <div class="label">${esc(label)}</div>
    <div class="value">${value}</div>
    <div class="sub">${sub}</div>
  </div>`;
}

function monthTitle(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function buildChart(months, year) {
  const filled = Array.from({ length: 12 }, (_, i) => {
    const key = `${year}-${String(i + 1).padStart(2, '0')}`;
    const found = months.find((x) => x.month === key);
    return { month: key, chats: found?.chats || 0, messages: found?.messages || 0, chars: found?.chars || 0 };
  });
  const W = 760, H = 232, padL = 38, padB = 34, padT = 14, padR = 8;
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const max = Math.max(1, ...filled.map((d) => d.chats));
  const step = innerW / 12;
  const barW = Math.max(7, Math.min(26, step * 0.5));
  const ticks = 4;
  let grid = '', labels = '';
  for (let i = 0; i <= ticks; i++) {
    const v = Math.round((max / ticks) * i);
    const y = padT + innerH - (v / max) * innerH;
    grid += `<line class="gridline" x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}"/>`;
    grid += `<text class="axis" x="${padL - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end">${v}</text>`;
  }
  let bars = '';
  filled.forEach((d, i) => {
    const h = (d.chats / max) * innerH;
    const x = padL + i * step + (step - barW) / 2;
    const y = padT + innerH - h;
    bars += `<rect class="bar" data-month="${d.month}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(h, 0.01).toFixed(1)}" rx="3"/>`;
    labels += `<text class="axis axis-label" x="${(padL + i * step + step / 2).toFixed(1)}" y="${H - 10}" text-anchor="middle">${monthLabel(d.month).split(' ')[0]}</text>`;
  });
  let hits = '';
  filled.forEach((d, i) => {
    const x = padL + i * step;
    hits += `<rect class="bar-hit" data-month="${d.month}" x="${x.toFixed(1)}" y="${padT}" width="${step.toFixed(1)}" height="${innerH}" rx="4" tabindex="-1" role="button" aria-label="${esc(monthTitle(d.month))}"></rect>`;
  });
  return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Conversations started per month in ${year}">
    ${grid}${bars}${labels}${hits}
  </svg>`;
}

export async function renderOverview(ctx) {
  const { view } = ctx;
  view.classList.add('page-wrap');
  const m = S.meta;
  const c = m.counts;
  const name = m.account?.name || m.library?.name || 'your archive';
  const first = m.span?.from ? fmtDate(m.span.from) : '—';
  const last = m.span?.to ? fmtDate(m.span.to) : '—';
  const [projects, artifacts] = await Promise.all([
    S.projects || getProjects().then((d) => (S.projects = d)).catch(() => []),
    S.artifacts || getArtifacts().then((d) => (S.artifacts = d)).catch(() => []),
  ]);
  const recent = S.chats.slice(0, 7);
  const longest = [...S.chats].sort((a, b) => b.msgs - a.msgs).slice(0, 5);
  const topProjects = [...projects].sort((a, b) => b.docs.length - a.docs.length).slice(0, 5);
  const topArtifacts = artifacts.slice(0, 4);

  view.innerHTML = `<div class="page wide">
    <div class="overview-hero">
      <div class="titles">
        <div class="eyebrow"><span class="rule"></span> Archive · ${esc(first)} — ${esc(last)}</div>
        <h1>${esc(name)}’s<br>Claude archive.</h1>
        <p>Every conversation, tool call, project and artifact from ${esc(m.account?.email || 'this account')}, indexed for fast local browsing. ${c.chats > 0 ? `${fmtNum(c.messages)} messages across ${fmtNum(c.chats)} conversations.` : 'Import an export to get started.'}</p>
      </div>
      <div class="hero-date">Imported ${fmtDate(m.importedAt)}<br>${esc(m.library?.id || '')}</div>
    </div>

    <div class="stat-grid">
      ${statCard('Conversations', fmtNum(c.chats), `${fmtNum(c.userMessages)} from you · ${fmtNum(c.assistantMessages)} replies`, 'chats')}
      ${statCard('Messages', fmtNum(c.messages), `${fmtNum(c.tools)} tool calls · ${fmtNum(c.attachments)} attachments`, 'terminal')}
      ${statCard('Projects & docs', fmtNum(c.projects), `${fmtNum(c.projectDocs)} project documents`, 'projects')}
      ${statCard('Artifacts', fmtNum(c.artifacts), `${fmtNum(c.artifactVersions)} versions · ${fmtBytes(c.artifactBytes)}`, 'artifacts')}
    </div>

    <div class="overview-grid">
      <div class="card chart-card">
        <div class="chart-head">
          <h3>Activity by month</h3>
          <div class="chart-year">
            <button class="chart-year-btn" data-year-step="-1" aria-label="Previous year">${icon('left', 11)}</button>
            <select class="select chart-year-select" id="chart-year-select" aria-label="Chart year"></select>
            <button class="chart-year-btn" data-year-step="1" aria-label="Next year">${icon('right', 11)}</button>
          </div>
          <span class="chart-sub">${fmtNum(c.messages)} messages · ${fmtBytes(c.chars)} of text</span>
        </div>
        <div class="chart-wrap" id="chart-wrap">
          <div class="chart-tip" id="chart-tip" hidden></div>
        </div>
        <div class="chart-legend"><span><i></i>Conversations started · click a month to open its list</span><span>${plural(c.memories, 'memory file')} · ${plural(c.loginEvents, 'login event')}</span></div>
      </div>
      <div class="card recent-card">
        <div class="card-head"><h3>Recently active</h3><a class="more" href="#/chats">All conversations →</a></div>
        ${recent.map((chat) => `<a class="recent-row" href="${conversationUrl(chat.id)}">
          <span class="dot"></span>
          <span class="rt"><span class="rt-title">${esc(chat.title)}</span><span class="rt-meta">${plural(chat.msgs, 'message')} · ${esc(chat.source === 'design' ? 'Design chat' : 'Conversation')}</span></span>
          <span class="date">${fmtRelative(chat.updated)}</span>
        </a>`).join('') || `<div class="empty"><p>No conversations yet.</p></div>`}
      </div>
    </div>

    <div class="overview-bottom">
      <div class="card">
        <div class="card-head" style="display:flex;align-items:center;padding:14px 16px;border-bottom:1px solid var(--line)"><h3 style="font-size:12.5px;font-weight:600">Longest conversations</h3><a class="more" href="#/chats" style="margin-left:auto;color:var(--muted);font-size:11px">Browse →</a></div>
        <div class="mini-list">
          ${longest.map((chat) => `<a class="mini-item" href="${conversationUrl(chat.id)}">
            <span class="mi-icon">${icon('chats', 13)}</span>
            <span class="mi-body"><span class="mi-title">${esc(chat.title)}</span><span class="mi-sub">${fmtDate(chat.updated)} · ${fmtBytes(chat.size)}</span></span>
            <span class="mi-right">${fmtNum(chat.msgs)} msg</span>
          </a>`).join('')}
        </div>
      </div>
      <div class="card">
        <div class="card-head" style="display:flex;align-items:center;padding:14px 16px;border-bottom:1px solid var(--line)"><h3 style="font-size:12.5px;font-weight:600">Project shelf</h3><a class="more" href="#/projects" style="margin-left:auto;color:var(--muted);font-size:11px">All ${fmtNum(c.projects)} →</a></div>
        <div class="mini-list">
          ${topProjects.map((p) => `<a class="mini-item" href="#/projects/${encodeURIComponent(p.id)}">
            <span class="mi-icon">${icon('projects', 13)}</span>
            <span class="mi-body"><span class="mi-title">${esc(p.name)}</span><span class="mi-sub">${p.docs.length} docs · updated ${fmtDate(p.updated, { year: false })}</span></span>
            <span class="mi-right">${icon('right', 12)}</span>
          </a>`).join('') || `<div class="empty" style="padding:20px"><p>No projects.</p></div>`}
        </div>
      </div>
    </div>

    ${topArtifacts.length ? `<div class="section-head"><h2>Recent artifacts</h2><span class="line"></span><a class="more" href="#/artifacts">View all →</a></div>
    <div class="artifact-grid">
      ${topArtifacts.map((a) => `<a class="artifact-card" href="#/artifacts/${encodeURIComponent(a.id)}">
        <div class="artifact-thumb"><div class="at-lines"></div><span class="at-mark">◫</span></div>
        <div class="ac-body"><h3>${esc(a.title)}</h3><p>${esc(a.description || '')}</p>
        <div class="ac-foot"><span>${plural(a.versions.length, 'version')}</span><span>·</span><span>${fmtDate(a.updated, { year: false })}</span>${a.visibility === 'public' ? '<span class="badge green" style="margin-left:auto">Public</span>' : ''}</div></div>
      </a>`).join('')}
    </div>` : ''}
  </div>`;
  const chartWrap = view.querySelector('#chart-wrap');
  const chartTip = view.querySelector('#chart-tip');
  const yearSelect = view.querySelector('#chart-year-select');
  const chartYears = [...new Set((m.months || []).map((x) => x.month.slice(0, 4)))].sort();
  let chartYear = chartYears.at(-1) || String(new Date().getFullYear());
  const setChartYear = (year) => {
    if (!chartYears.includes(year)) return;
    chartYear = year;
    yearSelect.value = year;
    chartWrap.querySelector('svg')?.remove();
    chartWrap.insertAdjacentHTML('afterbegin', buildChart(m.months || [], year));
    view.querySelectorAll('[data-year-step]').forEach((b) => {
      const idx = chartYears.indexOf(chartYear) + Number(b.dataset.yearStep);
      b.disabled = !chartYears[idx];
    });
    chartTip.hidden = true;
    chartWrap.querySelectorAll('.bar').forEach((b) => b.classList.remove('hot'));
  };
  yearSelect.innerHTML = chartYears.map((y) => `<option value="${y}">${y}</option>`).join('');
  if (chartYears.length) setChartYear(chartYear); else chartWrap.insertAdjacentHTML('afterbegin', buildChart([], new Date().getFullYear()));
  yearSelect.onchange = () => setChartYear(yearSelect.value);
  view.querySelectorAll('[data-year-step]').forEach((b) => {
    b.onclick = () => {
      const idx = chartYears.indexOf(chartYear) + Number(b.dataset.yearStep);
      if (chartYears[idx]) setChartYear(chartYears[idx]);
    };
  });

  const monthChats = (month) => S.chats.filter((x) => (x.created || '').slice(0, 7) === month).sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
  const openMonth = (month) => {
    const chats = monthChats(month);
    const msgs = chats.reduce((n, x) => n + x.msgs, 0);
    const { body, close } = openModal({
      title: monthTitle(month),
      sub: `${plural(chats.length, 'conversation')} · ${plural(msgs, 'message')} · ${fmtBytes(chats.reduce((n, x) => n + x.size, 0))}`,
      bodyHTML: chats.length ? `<div class="month-list">${chats.map((x) => `<button class="month-row" data-open-month="${esc(x.id)}">
        <span class="mr-main"><span class="mr-title">${esc(x.title)}</span><span class="mr-meta">${fmtDate(x.created)} · ${plural(x.msgs, 'message')}${x.tools ? ` · ${fmtNum(x.tools)} tools` : ''}</span></span>
        <span class="mr-right">${fmtBytes(x.size)}</span>
      </button>`).join('')}</div>` : `<div class="empty" style="padding:24px"><div class="empty-icon">${icon('calendar', 18)}</div><h3>No conversations started</h3><p>This month is quiet in this archive.</p></div>`,
      footer: chats.length ? [
        { label: 'Close', kind: 'ghost' },
        { label: `${icon('download', 12)} Export month`, kind: 'primary', onClick: () => { close(); openExportModal({ ids: chats.map((x) => x.id), subtitle: `${chats.length} conversations from ${monthTitle(month)}` }); return false; } },
      ] : [{ label: 'Close', kind: 'ghost' }],
    });
    body.querySelectorAll('[data-open-month]').forEach((b) => {
      b.onclick = () => { close(); navigate(conversationUrl(b.dataset.openMonth)); };
    });
  };

  chartWrap.addEventListener('mousemove', (e) => {
    const hit = e.target.closest('.bar-hit');
    if (!hit) { chartTip.hidden = true; chartWrap.querySelectorAll('.bar').forEach((b) => b.classList.remove('hot')); return; }
    const month = hit.dataset.month;
    const d = monthChats(month);
    const count = d.length;
    const msgs = d.reduce((n, x) => n + x.msgs, 0);
    const chars = (m.months || []).find((x) => x.month === month)?.chars || 0;
    chartTip.hidden = false;
    chartTip.innerHTML = `<strong>${esc(monthTitle(month))}</strong><span>${plural(count, 'conversation')} · ${plural(msgs, 'message')}</span><span>${fmtBytes(chars)} of text · click to open</span>`;
    const wr = chartWrap.getBoundingClientRect();
    const tw = chartTip.offsetWidth || 190;
    const left = Math.max(6, Math.min(wr.width - tw - 6, e.clientX - wr.left - tw / 2));
    chartTip.style.left = `${left}px`;
    chartTip.style.top = `${Math.max(6, e.clientY - wr.top - 62)}px`;
    chartWrap.querySelectorAll('.bar').forEach((b) => b.classList.toggle('hot', b.dataset.month === month));
  });
  chartWrap.addEventListener('mouseleave', () => {
    chartTip.hidden = true;
    chartWrap.querySelectorAll('.bar').forEach((b) => b.classList.remove('hot'));
  });
  chartWrap.addEventListener('click', (e) => {
    const hit = e.target.closest('.bar-hit');
    if (hit) openMonth(hit.dataset.month);
  });
  chartWrap.addEventListener('wheel', (e) => {
    if (!chartYears.length) return;
    const dir = e.deltaY > 0 ? 1 : -1;
    const idx = chartYears.indexOf(chartYear) + dir;
    if (!chartYears[idx]) return;
    e.preventDefault();
    setChartYear(chartYears[idx]);
  }, { passive: false });

  view.scrollTop = S.viewState.scroll || 0;
  ctx.setCleanup(() => { S.viewState.scroll = view.scrollTop; });
}
