import { S, filterChats, conversationUrl, toggleSelect, togglePin, persistList, persistReader } from '../state.js?v=20261114e';
import { getChat } from '../api.js?v=20261114e';
import { icon } from '../icons.js?v=20261114e';
import { renderMarkdown, enhanceMarkdown } from '../markdown.js?v=20261114e';
import {
  esc, fmtNum, fmtDate, fmtDateTime, fmtTime, fmtBytes, fmtRelative, plural, navigate,
  debounce, copyText, rafThrottle, scrollTop, highlight,
} from '../util.js?v=20261114e';
import { renderSelectionBar, openExportModal, openCopyMenu, copyConversation, copySelection, toast, openModal } from '../ui.js?v=20261114e';

const SORTS = {
  updated: 'Last updated',
  created: 'Newest created',
  oldest: 'Oldest created',
  msgs: 'Most messages',
  size: 'Largest',
  title: 'Title A–Z',
  relevance: 'Relevance',
};

function sortChats(items, q) {
  const out = [...items];
  const s = S.list.sort;
  if (s === 'relevance' && q) return out; // filterChats already ranked
  if (s === 'title') out.sort((a, b) => a.title.localeCompare(b.title));
  else if (s === 'created') out.sort((a, b) => String(b.created).localeCompare(String(a.created)));
  else if (s === 'oldest') out.sort((a, b) => String(a.created).localeCompare(String(b.created)));
  else if (s === 'msgs') out.sort((a, b) => b.msgs - a.msgs);
  else if (s === 'size') out.sort((a, b) => b.size - a.size);
  else out.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
  return out;
}

function filteredSorted() {
  const q = S.list.q.trim();
  let items = filterChats();
  if (q && S.list.sort === 'relevance') {
    // filterChats returns relevance order; keep it, but apply the remaining sort if changed.
    return items;
  }
  return sortChats(items, q);
}

export function rowHTML(c, rh, active, top = 0) {
  const pinned = S.pins.has(c.id);
  const checked = S.selection.has(c.id);
  return `<div class="chat-row ${S.list.compact ? 'compact' : ''} ${checked ? 'selected' : ''} ${active ? 'active' : ''}" data-id="${esc(c.id)}" style="height:${rh}px;top:${top}px" role="button" tabindex="-1">
    <div class="cr-check"><input class="checkbox" type="checkbox" data-check="${esc(c.id)}" ${checked ? 'checked' : ''} aria-label="Select ${esc(c.title)}"></div>
    <div class="cr-body">
      <div class="cr-title"><span class="title-text">${esc(c.title)}</span>
        ${c.source === 'design' ? '<span class="badge accent">Design</span>' : ''}
        ${c.derived ? '' : ''}
      </div>
      <div class="cr-preview">${esc(c.preview || c.summary || 'No messages')}</div>
      <div class="cr-meta">
        <span>${icon('clock', 10)} ${fmtRelative(c.updated)}</span>
        <span>·</span><span>${plural(c.msgs, 'message')}</span>
        ${c.tools ? `<span>·</span><span>${fmtNum(c.tools)} tools</span>` : ''}
        ${c.attachments ? `<span>·</span><span>${icon('paperclip', 10)} ${soic(c.attachments)}</span>` : ''}
      </div>
    </div>
    <div class="cr-right">
      <span class="cr-date">${fmtDate(c.updated, { year: false })}</span>
      <div class="cr-stats"><span>${fmtBytes(c.size)}</span><span>·</span><span>${fmtNum(c.chars)} chars</span></div>
      <button class="star ${pinned ? 'on' : ''}" data-pin="${esc(c.id)}" title="${pinned ? 'Unpin' : 'Pin'}">${icon('star', 13)}</button>
    </div>
  </div>`;
}
const soic = (n) => (n === 1 ? '1 file' : `${n} files`);

export async function renderChats(ctx) {
  const { view } = ctx;
  view.classList.add('fixed');
  let items = [];
  let rh = S.list.compact ? 62 : 96;
  let activeIndex = -1;
  let scrollEl, vlist, countLabel;

  const years = [...new Set(S.chats.map((c) => c.created?.slice(0, 4)).filter(Boolean))].sort().reverse();
  const totalMsgs = S.chats.reduce((n, c) => n + c.msgs, 0);

  view.innerHTML = `<div class="list-view">
    <div class="list-head">
      <div class="list-head-row">
        <div class="titles">
          <div class="eyebrow"><span class="rule"></span> Library</div>
          <h1>Conversations</h1>
          <div class="sub">
            <span data-total></span><span class="sep">·</span><span>${fmtNum(totalMsgs)} messages</span>
            ${S.meta?.span?.from ? `<span class="sep">·</span><span>${fmtDate(S.meta.span.from)} — ${fmtDate(S.meta.span.to)}</span>` : ''}
          </div>
        </div>
        <div class="list-actions">
          <button class="btn" data-copy-sel>${icon('copy', 13)} Copy</button>
          <button class="btn primary" data-export-sel>${icon('download', 13)} Export</button>
        </div>
      </div>
    </div>
    <div class="list-toolbar">
      <label class="field">${icon('search', 14)}<input class="input" id="chat-filter" type="search" placeholder="Filter chats…" value="${esc(S.list.q)}" autocomplete="off" spellcheck="false"></label>
      <select class="select" id="chat-sort" aria-label="Sort">
        ${Object.entries(SORTS).filter(([k]) => k !== 'relevance' || S.list.q.trim()).map(([k, v]) => `<option value="${k}" ${S.list.sort === k ? 'selected' : ''}>${v}</option>`).join('')}
      </select>
      <label class="chip" title="Select all visible"><input class="checkbox" type="checkbox" id="select-all"> <span>Select all</span></label>
      <button class="chip ${S.list.compact ? 'active' : ''}" id="compact-toggle" title="Toggle density">${icon('list', 13)} ${S.list.compact ? 'Compact' : 'Comfort'}</button>
      <span class="count-label" data-count></span>
    </div>
    <div class="filter-row">
      <select class="select" id="year-filter" style="height:27px;font-size:11px;border-radius:99px" aria-label="Year">
        <option value="all">All years</option>
        ${years.map((y) => `<option value="${y}" ${S.list.year === y ? 'selected' : ''}>${y}</option>`).join('')}
      </select>
      <button class="chip ${S.list.attachments ? 'active' : ''}" data-filter="attachments">${icon('paperclip', 12)} Attachments</button>
      <button class="chip ${S.list.starred ? 'active' : ''}" data-filter="starred">${icon('star', 12)} Pinned</button>
      <button class="chip ${S.list.empty ? 'active' : ''}" data-filter="empty">Empty chats</button>
      <span class="divider"></span>
      <button class="chip" id="clear-filters" style="display:${S.list.q || S.list.year !== 'all' || S.list.attachments || S.list.starred || S.list.empty ? 'inline-flex' : 'none'}">${icon('x', 12)} Clear filters</button>
    </div>
    <div class="list-scroll" id="list-scroll"><div class="vlist" id="vlist"></div><div class="vlist-foot"></div></div>
    <div class="list-footer"><span>Click a row to open · <span class="kbd">space</span> selects · <span class="kbd">↑↓</span> navigates</span><span style="margin-left:auto">${plural(S.pins.size, 'pinned')}</span></div>
  </div>`;

  scrollEl = view.querySelector('#list-scroll');
  vlist = view.querySelector('#vlist');
  countLabel = view.querySelector('[data-count]');
  const filterInput = view.querySelector('#chat-filter');

  const updateCounts = () => {
    const total = S.chats.length;
    countLabel.textContent = items.length === total ? `${fmtNum(total)} conversations` : `${fmtNum(items.length)} of ${fmtNum(total)}`;
    view.querySelector('[data-total]').textContent = `${fmtNum(total)} conversations`;
    const all = items.length > 0 && items.every((c) => S.selection.has(c.id));
    const some = items.some((c) => S.selection.has(c.id));
    const sa = view.querySelector('#select-all');
    sa.checked = all; sa.indeterminate = !all && some;
    view.querySelector('[data-copy-sel]').disabled = !S.selection.size;
    view.querySelector('[data-export-sel]').disabled = !S.selection.size && !items.length;
  };

  const renderWindow = () => {
    const top = scrollEl.scrollTop;
    const height = scrollEl.clientHeight;
    const start = Math.max(0, Math.floor(top / rh) - 4);
    const end = Math.min(items.length, Math.ceil((top + height) / rh) + 5);
    if (!items.length) {
      vlist.style.height = 'auto';
      vlist.innerHTML = `<div class="empty list-empty"><div class="empty-icon">${icon('search', 20)}</div><h3>No conversations match</h3><p>Try a different phrase, clear the filters, or switch the year.</p><button class="btn small" id="empty-clear">Clear filters</button></div>`;
      vlist.querySelector('#empty-clear')?.addEventListener('click', () => {
        Object.assign(S.list, { q: '', year: 'all', attachments: false, starred: false, empty: false });
        persistList(); filterInput.value = ''; rebuild();
      });
      updateCounts();
      return;
    }
    vlist.style.height = `${Math.max(0, items.length * rh)}px`;
    let html = '';
    for (let i = start; i < end; i++) html += rowHTML(items[i], rh, i === activeIndex, i * rh);
    vlist.innerHTML = html;
    updateCounts();
  };

  const rebuild = ({ resetScroll = true } = {}) => {
    items = filteredSorted();
    if (resetScroll) { scrollEl.scrollTop = 0; activeIndex = -1; }
    renderWindow();
    const yearSel = view.querySelector('#year-filter');
    if (yearSel) yearSel.value = S.list.year;
    view.querySelector('#clear-filters').style.display = S.list.q || S.list.year !== 'all' || S.list.attachments || S.list.starred || S.list.empty ? 'inline-flex' : 'none';
    view.querySelector('#compact-toggle').classList.toggle('active', S.list.compact);
  };

  const onScroll = rafThrottle(() => renderWindow());
  scrollEl.addEventListener('scroll', onScroll);

  filterInput.addEventListener('input', debounce(() => {
    S.list.q = filterInput.value;
    persistList();
    // Keep relevance available in sort immediately.
    const sel = view.querySelector('#chat-sort');
    if (![...sel.options].some((o) => o.value === 'relevance') && S.list.q.trim()) {
      sel.insertAdjacentHTML('beforeend', '<option value="relevance">Relevance</option>');
    } else if (!S.list.q.trim() && sel.value === 'relevance') {
      S.list.sort = 'updated'; sel.value = 'updated';
    }
    if (S.list.q.trim() && S.list.sort === 'updated') {
      // Keep last-updated unless the user explicitly picked relevance.
    }
    rebuild();
  }, 140));

  view.querySelector('#chat-sort').addEventListener('change', (e) => {
    S.list.sort = e.target.value; persistList(); rebuild();
  });
  view.querySelector('#year-filter').addEventListener('change', (e) => {
    S.list.year = e.target.value; persistList(); rebuild();
  });
  view.querySelectorAll('[data-filter]').forEach((b) => {
    b.addEventListener('click', () => {
      const k = b.dataset.filter;
      S.list[k] = !S.list[k]; persistList(); rebuild();
    });
  });
  view.querySelector('#clear-filters').addEventListener('click', () => {
    Object.assign(S.list, { q: '', year: 'all', attachments: false, starred: false, empty: false });
    persistList();
    filterInput.value = '';
    rebuild();
  });
  view.querySelector('#compact-toggle').addEventListener('click', () => {
    S.list.compact = !S.list.compact; persistList();
    rh = S.list.compact ? 62 : 96;
    view.querySelector('#compact-toggle').innerHTML = `${icon('list', 13)} ${S.list.compact ? 'Compact' : 'Comfort'}`;
    renderWindow();
  });
  view.querySelector('#select-all').addEventListener('change', (e) => {
    const on = e.target.checked;
    items.forEach((c) => toggleSelect(c.id, on));
    renderSelectionBar();
    renderWindow();
  });

  const openChat = (id) => {
    S.navOrder = items.map((c) => c.id);
    S.viewState.listScroll = scrollEl.scrollTop;
    navigate(conversationUrl(id));
  };

  view.querySelector('[data-export-sel]').addEventListener('click', () => {
    const ids = S.selection.size ? [...S.selection] : items.map((c) => c.id);
    if (!ids.length) return toast('No conversations to export', 'error');
    openExportModal({ ids, subtitle: `${fmtNum(ids.length)} ${S.selection.size ? 'selected' : 'filtered'} · choose a format` });
  });
  view.querySelector('[data-copy-sel]').addEventListener('click', () => {
    if (S.selection.size) copySelection();
    else toast('Select conversations to copy', 'error');
  });

  vlist.addEventListener('click', (e) => {
    const star = e.target.closest('[data-pin]');
    if (star) {
      e.stopPropagation();
      const on = togglePin(star.dataset.pin);
      star.classList.toggle('on', on);
      if (S.list.starred) rebuild({ resetScroll: false }); else updateCounts();
      return;
    }
    const check = e.target.closest('[data-check]');
    if (check) {
      e.stopPropagation();
      toggleSelect(check.dataset.check, check.checked);
      check.closest('.chat-row').classList.toggle('selected', check.checked);
      renderSelectionBar();
      updateCounts();
      return;
    }
    const row = e.target.closest('[data-id]');
    if (row) openChat(row.dataset.id);
  });

  scrollEl.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = Math.max(0, Math.min(items.length - 1, activeIndex + (e.key === 'ArrowDown' ? 1 : -1)));
      const top = activeIndex * rh;
      if (top < scrollEl.scrollTop) scrollEl.scrollTop = top;
      if (top + rh > scrollEl.scrollTop + scrollEl.clientHeight) scrollEl.scrollTop = top + rh - scrollEl.clientHeight;
      renderWindow();
      scrollEl.focus({ preventScroll: true });
    } else if (e.key === 'Enter' && activeIndex >= 0) {
      openChat(items[activeIndex].id);
    } else if (e.key === ' ' && activeIndex >= 0) {
      e.preventDefault();
      const c = items[activeIndex];
      toggleSelect(c.id);
      renderSelectionBar(); renderWindow();
    }
  });
  scrollEl.tabIndex = 0;

  rebuild({ resetScroll: !S.viewState.listScroll });
  if (S.viewState.listScroll) {
    scrollEl.scrollTop = S.viewState.listScroll;
    renderWindow();
  }
  ctx.setCleanup(() => {
    S.viewState.listScroll = scrollEl.scrollTop;
    scrollEl.removeEventListener('scroll', onScroll);
  });
}

/* ── Reader ─────────────────────────────────────────────────────── */

function escJson(v) {
  try { return typeof v === 'string' ? v : JSON.stringify(v, null, 2); } catch { return String(v); }
}

function toolItems(blocks) {
  const items = [];
  for (const b of blocks) {
    if (b.type === 'tool_use') {
      items.push({ name: b.name, input: b.input, result: null, error: false });
    } else if (b.type === 'tool_result') {
      let found = null;
      for (let i = items.length - 1; i >= 0 && i >= items.length - 4; i--) {
        if (items[i].name === b.name && items[i].result == null) { found = items[i]; break; }
      }
      if (found) { found.result = b.text; found.error = b.error; }
      else items.push({ name: b.name, input: null, result: b.text, error: b.error });
    }
  }
  return items;
}

function toolArg(input) {
  if (input == null) return '';
  const s = typeof input === 'string' ? input : JSON.stringify(input);
  return s.replace(/\s+/g, ' ').slice(0, 130);
}

function toolsHTML(blocks, pref) {
  if (pref === 'hidden') return '';
  const items = toolItems(blocks);
  if (!items.length) return '';
  const names = [...new Set(items.map((t) => t.name))];
  const open = pref === 'expanded';
  return `<details class="tool-group" ${open ? 'open' : ''}>
    <summary>${icon('chevronRight', 11, 'tw')} ${icon('terminal', 13)} <span class="tg-name">${items.length} tool call${items.length === 1 ? '' : 's'}</span><span class="tg-count">${esc(names.slice(0, 3).join(', '))}${names.length > 3 ? ` +${names.length - 3}` : ''}</span></summary>
    <div class="tool-list">
      ${items.map((t) => `<details class="tool">
        <summary>${icon('chevronRight', 10, 'tw')}<span class="tool-name">${esc(t.name)}</span><span class="tool-arg">${esc(toolArg(t.input))}</span>${t.error ? '<span class="badge red">error</span>' : ''}</summary>
        <div class="tool-body">
          ${t.input != null ? `<div class="tool-label">Input</div><pre>${esc(escJson(t.input))}</pre>` : ''}
          ${t.result != null ? `<div class="tool-label">Result</div><pre>${esc(t.result || '(empty)')}</pre>` : ''}
        </div>
      </details>`).join('')}
    </div>
  </details>`;
}

function flagsHTML(blocks) {
  return blocks.filter((b) => b.type === 'flag').map((b) => `<div class="flag-card">${icon('alert', 14)} <strong>Safety flag</strong> · ${esc(b.flag)}${b.helpline ? ` — ${esc(b.helpline.name || '')} ${esc(b.helpline.phone_number || '')}` : ''}</div>`).join('');
}

function messageHTML(m, chat, prefs) {
  const isUser = m.role === 'user';
  let content = '';
  let tools = [];
  const flush = () => {
    if (tools.length) { content += toolsHTML(tools, prefs.tools); tools = []; }
  };
  for (const b of m.blocks || []) {
    if (b.type === 'tool_use' || b.type === 'tool_result') { tools.push(b); continue; }
    flush();
    if (b.type === 'text') {
      if (b.text?.trim()) content += `<div class="md">${renderMarkdown(b.text)}</div>`;
    } else if (b.type === 'thinking') {
      if (prefs.thinking === 'hidden' || !b.text?.trim()) continue;
      content += `<details class="thinking" ${prefs.thinking === 'expanded' ? 'open' : ''}><summary>${icon('chevronRight', 10, 'tw')} ${icon('brain', 13)} Thinking</summary><div class="thinking-body"><div class="md">${renderMarkdown(b.text)}</div></div></details>`;
    } else if (b.type === 'prompt') {
      if (prefs.thinking === 'hidden') continue;
      content += `<details class="prompt-block"><summary>${icon('info', 12)} System context</summary><div class="prompt-body">${esc(b.text || '')}</div></details>`;
    } else if (b.type === 'image') {
      content += `<span class="file-chip">${icon('image', 12)} Image ${esc(b.uuid?.slice(0, 8) || '')}</span>`;
    } else if (b.type === 'document') {
      content += `<span class="file-chip">${icon('file', 12)} ${esc(b.title || 'Document')}</span>`;
    }
  }
  flush();
  content += flagsHTML(m.blocks || []);
  for (const a of m.attachments || []) {
    content += `<details class="attachment"><summary>${icon('paperclip', 12)} ${esc(a.name)}<span class="att-size">${a.size ? fmtBytes(a.size) : ''}</span></summary><div class="att-body"><pre>${esc(a.content || '(not included in export)')}</pre></div></details>`;
  }
  for (const f of m.files || []) {
    content += `<span class="file-chip" title="Binary file not included in this export">${icon('file', 11)} ${esc(f.name)}</span>`;
  }
  if (!content.trim()) content = `<div class="msg-empty">(empty message)</div>`;
  return `<article class="msg ${isUser ? 'user' : 'bot'}" id="m-${m.i}" data-i="${m.i}">
    <div class="avatar ${isUser ? 'user' : 'bot'}">${isUser ? 'Y' : icon('spark', 14)}</div>
    <div class="msg-main">
      <div class="msg-head">
        <span class="msg-role ${isUser ? 'user' : 'bot'}">${isUser ? 'You' : 'Claude'}</span>
        ${m.ts ? `<span class="msg-time" title="${esc(fmtDateTime(m.ts))}">${fmtTime(m.ts)}</span>` : ''}
        <span class="msg-actions">
          <button class="icon-btn" data-copy-msg="${m.i}" title="Copy message">${icon('copy', 12)}</button>
          <button class="icon-btn" data-link-msg="${m.i}" title="Copy link to message">${icon('link', 12)}</button>
        </span>
      </div>
      <div class="msg-content">${content}</div>
    </div>
  </article>`;
}

export async function renderReader(ctx, id, opts = {}) {
  const { route, view, setCleanup } = ctx;
  const indexChat = S.chatMap.get(id);
  if (!indexChat) {
    view.innerHTML = `<div class="page"><div class="empty"><div class="empty-icon">${icon('chats', 20)}</div><h3>Conversation not found</h3><p>It may belong to another library.</p><a class="btn" href="#/chats">Back to conversations</a></div></div>`;
    return;
  }
  view.innerHTML = `<div class="reader"><div class="reader-top"><span class="skeleton" style="width:200px;height:12px"></span></div><div class="reader-inner"><div class="skeleton" style="width:70%;height:34px;margin-bottom:12px"></div><div class="skeleton" style="width:40%;height:12px;margin-bottom:30px"></div>${Array.from({ length: 4 }, () => '<div class="skeleton" style="height:74px;margin:16px 0"></div>').join('')}</div></div>`;
  let chat;
  try {
    chat = S.chatCache.get(id) || await getChat(id);
    S.chatCache.set(id, chat);
    if (S.chatCache.size > 8) S.chatCache.delete(S.chatCache.keys().next().value);
  } catch (err) {
    view.innerHTML = `<div class="page"><div class="empty"><div class="empty-icon">${icon('alert', 20)}</div><h3>Could not load conversation</h3><p>${esc(err.message)}</p><a class="btn" href="#/chats">Back</a></div></div>`;
    return;
  }
  if (S.currentRoute.path !== `/chats/${id}`) return;

  document.title = `${chat.title} · Claude Archive`;
  const order = (S.navOrder && S.navOrder.includes(id)) ? S.navOrder : S.chats.map((c) => c.id);
  const pos = order.indexOf(id);
  const prev = pos > 0 ? order[pos - 1] : null;
  const next = pos >= 0 && pos < order.length - 1 ? order[pos + 1] : null;
  const pinned = S.pins.has(id);
  const deepLink = route.query.get('m');
  const deepIndex = deepLink != null ? Number(deepLink) : null;

  view.innerHTML = `<div class="reader">
    <div class="reader-top">
      <button class="icon-btn" id="back-btn" title="Back to conversations">${icon('left', 16)}</button>
      <span class="r-title">${esc(chat.title)}</span>
      <span class="spacer"></span>
      <button class="icon-btn" id="prev-btn" title="Previous conversation" ${prev ? '' : 'disabled'}>${icon('up', 15)}</button>
      <button class="icon-btn" id="next-btn" title="Next conversation" ${next ? '' : 'disabled'}>${icon('down', 15)}</button>
      <button class="icon-btn" id="star-btn" title="${pinned ? 'Unpin' : 'Pin'}" style="${pinned ? 'color:var(--amber)' : ''}">${icon('star', 15)}</button>
      <button class="icon-btn" id="find-btn" title="Find in conversation">${icon('search', 15)}</button>
      <button class="icon-btn" id="outline-btn" title="Message outline">${icon('list', 15)}</button>
      <button class="icon-btn" id="copy-btn" title="Copy as Markdown">${icon('copy', 15)}</button>
      <button class="icon-btn" id="export-btn" title="Export conversation">${icon('download', 15)}</button>
      <button class="icon-btn" id="raw-btn" title="View raw JSON">{ }</button>
      <div class="reader-progress" id="reader-progress"></div>
    </div>
    <div class="reader-inner">
      <header class="reader-head">
        <div class="eyebrow"><span class="rule"></span> ${chat.source === 'design' ? 'Design chat' : 'Conversation'} ${chat.project?.name ? `· ${esc(chat.project.name)}` : ''}</div>
        <h1>${esc(chat.title)}</h1>
        <div class="reader-meta">
          <span>${icon('calendar', 11)} ${fmtDate(chat.created)}</span>
          <span>·</span><span>Updated ${fmtDateTime(chat.updated)}</span>
          <span>·</span><span>${plural(chat.messages.length, 'message')}</span>
          ${indexChat.tools ? `<span>·</span><span>${fmtNum(indexChat.tools)} tool calls</span>` : ''}
          ${indexChat.attachments ? `<span>·</span><span>${icon('paperclip', 11)} ${plural(indexChat.attachments, 'attachment')}</span>` : ''}
          <span>·</span><span>${fmtBytes(indexChat.size)}</span>
        </div>
        ${chat.summary ? `<div class="reader-summary"><div class="label">Summary</div><div class="md">${renderMarkdown(chat.summary)}</div></div>` : ''}
        <div class="reader-tools">
          <span class="muted" style="font-size:10px;margin-right:2px">Tool calls</span>
          <select class="select" id="tools-pref" style="height:27px;font-size:11px;border-radius:7px">
            <option value="collapsed" ${S.reader.tools === 'collapsed' ? 'selected' : ''}>Collapsed</option>
            <option value="expanded" ${S.reader.tools === 'expanded' ? 'selected' : ''}>Expanded</option>
            <option value="hidden" ${S.reader.tools === 'hidden' ? 'selected' : ''}>Hidden</option>
          </select>
          <span class="muted" style="font-size:10px;margin-left:10px;margin-right:2px">Thinking</span>
          <select class="select" id="think-pref" style="height:27px;font-size:11px;border-radius:7px">
            <option value="collapsed" ${S.reader.thinking === 'collapsed' ? 'selected' : ''}>Collapsed</option>
            <option value="expanded" ${S.reader.thinking === 'expanded' ? 'selected' : ''}>Expanded</option>
            <option value="hidden" ${S.reader.thinking === 'hidden' ? 'selected' : ''}>Hidden</option>
          </select>
          <span class="spacer"></span>
          <button class="btn small ghost" id="copy-all-chat">${icon('copy', 12)} Copy Markdown ${icon('down', 10)}</button>
          <a class="btn small ghost" href="#/chats">${icon('left', 12)} All conversations</a>
        </div>
      </header>
      <div id="messages"></div>
      <div class="load-more" id="load-more"></div>
      <div class="reader-end">${chat.messages.length} messages · end of conversation</div>
    </div>
  </div>`;

  const reader = view.querySelector('.reader');
  const messagesEl = view.querySelector('#messages');
  const loadMore = view.querySelector('#load-more');
  const batch = 18;
  let rendered = 0;
  let initial = Math.min(batch, chat.messages.length);
  if (deepIndex != null && Number.isFinite(deepIndex)) initial = Math.max(initial, Math.min(chat.messages.length, deepIndex + 3));
  let observer = null;
  let flashTimer = null;

  const updateLoadMore = () => {
    if (rendered >= chat.messages.length) {
      loadMore.innerHTML = '';
      loadMore.style.display = 'none';
      return;
    }
    loadMore.style.display = 'flex';
    loadMore.innerHTML = `<button class="btn small" data-more>Load ${Math.min(batch, chat.messages.length - rendered)} more messages <span class="muted">(${chat.messages.length - rendered} left)</span></button>`;
  };

  const appendBatch = (count = batch) => {
    const start = rendered;
    const end = Math.min(chat.messages.length, start + count);
    if (start >= end) { updateLoadMore(); return; }
    const html = chat.messages.slice(start, end).map((m) => messageHTML(m, chat, S.reader)).join('');
    messagesEl.insertAdjacentHTML('beforeend', html);
    enhanceMarkdown(messagesEl);
    rendered = end;
    updateLoadMore();
  };

  const attachObserver = () => {
    observer?.disconnect();
    if (rendered >= chat.messages.length) return;
    observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) appendBatch();
    }, { root: view, rootMargin: '1000px 0px' });
    observer.observe(loadMore);
  };

  const scrollToMessage = (i, flash = true) => {
    if (i >= rendered) {
      const need = i + 3 - rendered;
      appendBatch(Math.max(need, batch));
    }
    const el = view.querySelector(`#m-${i}`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (flash) {
      el.classList.remove('flash');
      requestAnimationFrame(() => el.classList.add('flash'));
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => el.classList.remove('flash'), 1600);
    }
  };

  appendBatch(initial);
  attachObserver();

  const progressBar = view.querySelector('#reader-progress');
  const onScroll = rafThrottle(() => {
    const max = view.scrollHeight - view.clientHeight;
    progressBar.style.width = `${max > 0 ? Math.min(100, (view.scrollTop / max) * 100) : 0}%`;
  });
  view.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  view.querySelector('#back-btn').onclick = () => navigate('/chats');
  if (prev) view.querySelector('#prev-btn').onclick = () => { S.navOrder = order; navigate(conversationUrl(prev)); };
  if (next) view.querySelector('#next-btn').onclick = () => { S.navOrder = order; navigate(conversationUrl(next)); };
  view.querySelector('#star-btn').onclick = (e) => {
    const on = togglePin(id);
    e.currentTarget.style.color = on ? 'var(--amber)' : '';
    e.currentTarget.title = on ? 'Unpin' : 'Pin';
    toast(on ? 'Pinned conversation' : 'Unpinned');
  };
  view.querySelector('#copy-btn').onclick = () => copyConversation(id);
  view.querySelector('#copy-all-chat').onclick = (e) => openCopyMenu(e.currentTarget, [id], { single: true });
  view.querySelector('#export-btn').onclick = () => openExportModal({ ids: [id] });
  view.querySelector('#raw-btn').onclick = () => {
    const { close } = openModal({
      title: 'Raw JSON',
      sub: `${fmtBytes(indexChat.size)} · ${esc(chat.id)}`,
      wide: true,
      bodyHTML: `<pre class="raw-json" id="raw-json"></pre>`,
      footer: [{ label: `${icon('copy', 13)} Copy JSON`, kind: 'primary', onClick: async ({ body }) => { if (await copyText(body.querySelector('#raw-json').textContent)) toast('Copied raw JSON'); } }],
      onMount: ({ body }) => { body.querySelector('#raw-json').textContent = JSON.stringify(chat, null, 2); },
    });
    void close;
  };
  view.querySelector('#tools-pref').onchange = (e) => { S.reader.tools = e.target.value; persistReader(); rerenderMessages(); };
  view.querySelector('#think-pref').onchange = (e) => { S.reader.thinking = e.target.value; persistReader(); rerenderMessages(); };

  function rerenderMessages() {
    observer?.disconnect();
    messagesEl.innerHTML = '';
    rendered = 0;
    appendBatch(Math.min(batch, chat.messages.length));
    attachObserver();
  }

  loadMore.addEventListener('click', (e) => {
    if (e.target.closest('[data-more]')) appendBatch(Math.max(batch, 40));
  });
  messagesEl.addEventListener('click', (e) => {
    const copyBtn = e.target.closest('[data-copy-msg]');
    if (copyBtn) {
      const m = chat.messages[Number(copyBtn.dataset.copyMsg)];
      if (m) copyText(m.plainText || '').then((ok) => toast(ok ? 'Copied message' : 'Clipboard unavailable', ok ? 'ok' : 'error'));
      return;
    }
    const linkBtn = e.target.closest('[data-link-msg]');
    if (linkBtn) {
      const idx = Number(linkBtn.dataset.linkMsg);
      const url = `${location.origin}${location.pathname}#/chats/${id}?m=${idx}`;
      copyText(url).then((ok) => toast(ok ? 'Copied message link' : 'Clipboard unavailable', ok ? 'ok' : 'error'));
    }
  });

  /* Find in conversation */
  const openFind = () => {
    view.querySelector('.find-popover')?.remove();
    const pop = document.createElement('div');
    pop.className = 'find-popover';
    pop.innerHTML = `<div class="field">${icon('search', 13)}<input class="input" placeholder="Find in this conversation…" autofocus></div>
      <div class="find-row"><span class="find-count">Type to search</span><button class="btn small" data-prev>${icon('up', 11)}</button><button class="btn small" data-next>${icon('down', 11)}</button><button class="btn small ghost" data-close>${icon('x', 11)}</button></div>`;
    reader.appendChild(pop);
    const input = pop.querySelector('input');
    let matches = [], at = -1;
    const count = pop.querySelector('.find-count');
    const run = () => {
      const q = input.value.trim().toLowerCase();
      matches = [];
      if (q) chat.messages.forEach((m) => { if ((m.plainText || '').toLowerCase().includes(q)) matches.push(m.i); });
      at = matches.length ? 0 : -1;
      count.textContent = q ? (matches.length ? `1 of ${matches.length}` : 'No matches') : 'Type to search';
      if (at >= 0) scrollToMessage(matches[at]);
    };
    const move = (dir) => {
      if (!matches.length) return;
      at = (at + dir + matches.length) % matches.length;
      count.textContent = `${at + 1} of ${matches.length}`;
      scrollToMessage(matches[at]);
    };
    input.addEventListener('input', debounce(run, 160));
    pop.querySelector('[data-prev]').onclick = () => move(-1);
    pop.querySelector('[data-next]').onclick = () => move(1);
    pop.querySelector('[data-close]').onclick = () => pop.remove();
    input.focus();
  };
  view.querySelector('#find-btn').onclick = openFind;

  /* Outline */
  let outlineEl = null;
  const closeOutline = () => { outlineEl?.remove(); outlineEl = null; };
  view.querySelector('#outline-btn').onclick = () => {
    if (outlineEl) { closeOutline(); return; }
    const users = chat.messages.filter((m) => m.role === 'user');
    outlineEl = document.createElement('div');
    outlineEl.className = 'reader-outline';
    outlineEl.innerHTML = `<div class="ro-head">${icon('list', 14)} Message outline<span class="spacer"></span><button class="icon-btn" data-close>${icon('x', 14)}</button></div>
      <div class="ro-list">${users.map((m) => `<button class="ro-item" data-jump="${m.i}"><span class="ro-num">${String(m.i + 1).padStart(2, '0')}</span>${esc((m.plainText || '').replace(/\s+/g, ' ').slice(0, 110) || '(empty)')}</button>`).join('')}`;
    reader.appendChild(outlineEl);
    outlineEl.querySelector('[data-close]').onclick = closeOutline;
    outlineEl.querySelectorAll('[data-jump]').forEach((b) => {
      b.onclick = () => { scrollToMessage(Number(b.dataset.jump)); closeOutline(); };
    });
  };

  if (deepIndex != null) {
    setTimeout(() => scrollToMessage(deepIndex), 60);
  }
  setCleanup(() => {
    observer?.disconnect();
    view.removeEventListener('scroll', onScroll);
    clearTimeout(flashTimer);
    closeOutline();
    S.viewState.scroll = view.scrollTop;
  });
}
