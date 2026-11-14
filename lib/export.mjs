import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { marked } from '../app/vendor/marked.esm.js';
import { writeZip } from './zip.mjs';
import { readJson, slugify } from './util.mjs';

export function loadIndex(libDir) {
  return readJson(path.join(libDir, 'index.json'), { meta: {}, chats: [] });
}

export function readChat(libDir, file) {
  const p = path.join(libDir, 'chats', file);
  return JSON.parse(zlib.gunzipSync(fs.readFileSync(p)).toString('utf8'));
}

function fence(text, lang = '') {
  const s = String(text ?? '');
  const ticks = s.includes('```') ? '````' : '```';
  return `${ticks}${lang}\n${s.replace(/\n$/, '')}\n${ticks}`;
}

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

function blocksToText(m, opts) {
  const parts = [];
  for (const b of m.blocks || []) {
    if (b.type === 'text') {
      if (b.text) parts.push(b.text);
    } else if (b.type === 'thinking') {
      if (opts.thinking && b.text) parts.push(b.text);
    } else if (b.type === 'tool_use') {
      if (opts.tools) parts.push(`Tool: ${b.name}\n${fence(b.input, 'json')}`);
    } else if (b.type === 'tool_result') {
      if (opts.tools) parts.push(`Tool result: ${b.name}${b.error ? ' (error)' : ''}\n${fence(b.text, 'text')}`);
    } else if (b.type === 'prompt') {
      if (opts.thinking) parts.push(`System context\n${fence(b.text, 'text')}`);
    } else if (b.type === 'image') {
      parts.push(`[Image ${b.uuid || ''}]`);
    } else if (b.type === 'document') {
      parts.push(`[Document: ${b.title || b.uuid || ''}]`);
    } else if (b.type === 'flag') {
      parts.push(`[Flag: ${b.flag}]`);
    }
  }
  for (const a of m.attachments || []) {
    if (!opts.attachments) continue;
    parts.push(`Attachment: ${a.name}${a.size ? ` (${a.size} bytes)` : ''}\n${fence(a.content || '(not included in export)', a.type || 'text')}`);
  }
  for (const f of m.files || []) {
    parts.push(`[File reference: ${f.name} — binary not included in export]`);
  }
  return parts.join('\n\n');
}

export function toMarkdown(chat, opts = {}) {
  const o = { thinking: true, tools: true, attachments: true, meta: true, ...opts };
  const lines = [];
  if (o.meta) {
    lines.push(`# ${chat.title}`, '');
    const details = [
      chat.created ? `Created ${fmtDate(chat.created)}` : '',
      chat.updated ? `Updated ${fmtDate(chat.updated)}` : '',
      `${(chat.messages || []).length} messages`,
      chat.source === 'design' ? 'Design chat' : '',
      chat.project?.name ? `Project: ${chat.project.name}` : '',
    ].filter(Boolean);
    lines.push(`> ${details.join(' · ')}`, '');
    if (chat.summary) lines.push(chat.summary, '');
  } else {
    lines.push(`# ${chat.title}`, '');
  }
  for (const m of chat.messages || []) {
    lines.push(`## ${m.role === 'user' ? 'You' : 'Claude'}${o.meta && m.ts ? ` · ${fmtDate(m.ts)}` : ''}`, '');
    const body = blocksToText(m, o);
    lines.push(body || '_(empty message)_', '');
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export function toPlainText(chat, opts = {}) {
  const o = { thinking: true, tools: true, attachments: true, meta: true, ...opts };
  const lines = [];
  lines.push(chat.title.toUpperCase(), '='.repeat(Math.min(80, chat.title.length)));
  if (o.meta) {
    lines.push([chat.created ? `Created ${fmtDate(chat.created)}` : '', chat.updated ? `Updated ${fmtDate(chat.updated)}` : '',
      `${(chat.messages || []).length} messages`].filter(Boolean).join(' · '), '');
    if (chat.summary) lines.push(chat.summary, '');
  }
  for (const m of chat.messages || []) {
    lines.push('', o.meta ? `--- ${m.role === 'user' ? 'YOU' : 'CLAUDE'} · ${fmtDate(m.ts)} ---` : `--- ${m.role === 'user' ? 'YOU' : 'CLAUDE'} ---`, '');
    const parts = [];
    for (const b of m.blocks || []) {
      if (b.type === 'text') parts.push(b.text || '');
      else if (b.type === 'thinking' && o.thinking && b.text) parts.push(`[thinking]\n${b.text}`);
      else if (b.type === 'tool_use' && o.tools) parts.push(`[tool: ${b.name}]\n${typeof b.input === 'string' ? b.input : JSON.stringify(b.input, null, 2)}`);
      else if (b.type === 'tool_result' && o.tools) parts.push(`[tool result: ${b.name}]\n${b.text}`);
      else if (b.type === 'prompt' && o.thinking) parts.push(`[system context]\n${b.text}`);
      else if (b.type === 'image') parts.push('[image]');
      else if (b.type === 'document') parts.push(`[document: ${b.title || ''}]`);
      else if (b.type === 'flag') parts.push(`[flag: ${b.flag}]`);
    }
    if (o.attachments) for (const a of m.attachments || []) parts.push(`[attachment: ${a.name}]\n${a.content || ''}`);
    for (const f of m.files || []) parts.push(`[file: ${f.name} (not included)]`);
    lines.push(parts.filter(Boolean).join('\n\n') || '(empty message)');
  }
  return lines.join('\n') + '\n';
}

const HTML_CSS = `
:root{color-scheme:light dark;--bg:#f7f4ed;--panel:#fffdf8;--fg:#26231e;--muted:#6d665b;--line:#e3ddd1;--accent:#c15f3c}
@media (prefers-color-scheme:dark){:root{--bg:#171512;--panel:#201d19;--fg:#ece7dd;--muted:#a49b8d;--line:#302c26;--accent:#df8461}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.65 ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:820px;margin:0 auto;padding:56px 28px 96px}
h1{font-family:"Iowan Old Style",Charter,Georgia,serif;font-size:2.1rem;line-height:1.15;margin:0 0 14px;font-weight:600}
h2{font-size:.78rem;text-transform:uppercase;letter-spacing:.09em;color:var(--muted);margin:38px 0 6px;font-weight:650}
.meta{color:var(--muted);font-size:.85rem;border-bottom:1px solid var(--line);padding-bottom:18px}
.msg{border-left:2px solid var(--line);padding:4px 0 4px 18px;margin:14px 0}
.msg.user{border-color:var(--accent)}
.msg p{margin:.6em 0}.msg pre{background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:14px;overflow:auto;font-size:.82rem}
.msg code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.86em}.msg table{border-collapse:collapse;font-size:.9rem}.msg td,.msg th{border:1px solid var(--line);padding:5px 9px}
details{background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:8px 12px;margin:10px 0;font-size:.88rem}
summary{cursor:pointer;color:var(--muted)}blockquote{margin:.8em 0;padding-left:14px;border-left:2px solid var(--line);color:var(--muted)}
img{max-width:100%}a{color:var(--accent)}`;
const HTML_TAIL = `</main></body></html>`;

export function toHtml(chat, opts = {}) {
  const md = toMarkdown(chat, opts);
  const body = marked.parse(md, { gfm: true, breaks: false });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(chat.title)}</title><style>${HTML_CSS}</style></head><body><main>${body}${HTML_TAIL}`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function uniqueName(used, title, id, ext) {
  let base = `${slugify(title, 54)}-${String(id).slice(0, 8)}${ext}`;
  let i = 2;
  while (used.has(base)) base = `${slugify(title, 54)}-${String(id).slice(0, 8)}-${i++}${ext}`;
  used.add(base);
  return base;
}

export function buildExport({ libDir, index, ids, format = 'md', options = {}, mode = 'zip' }) {
  const selected = ids?.length
    ? index.chats.filter((c) => ids.includes(c.id))
    : index.chats;
  const opts = {
    thinking: options.thinking !== false,
    tools: options.tools !== false,
    attachments: options.attachments !== false,
    meta: options.meta !== false,
  };
  const chats = selected.map((c) => ({ index: c, chat: readChat(libDir, c.file) }));
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'json') {
    const payload = chats.length === 1
      ? chats[0].chat
      : { exportedAt: new Date().toISOString(), library: index.meta?.library, count: chats.length, conversations: chats.map((c) => c.chat) };
    const text = JSON.stringify(payload, null, 2);
    return { data: Buffer.from(text), text, ext: 'json', mime: 'application/json' };
  }
  if (mode === 'copy') {
    if (format === 'txt') return { text: chats.map((c) => toPlainText(c.chat, opts)).join('\n\n' + '─'.repeat(60) + '\n\n'), mime: 'text/plain' };
    if (format === 'html') return { text: chats.map((c) => toHtml(c.chat, opts)).join('\n\n'), mime: 'text/html' };
    return { text: chats.map((c) => toMarkdown(c.chat, opts)).join('\n\n' + '---\n\n'), mime: 'text/markdown' };
  }
  if (mode === 'single') {
    if (format === 'txt') return { data: Buffer.from(toPlainText(chats[0].chat, opts)), ext: 'txt', mime: 'text/plain' };
    if (format === 'html') return { data: Buffer.from(toHtml(chats[0].chat, opts)), ext: 'html', mime: 'text/html' };
    return { data: Buffer.from(toMarkdown(chats[0].chat, opts)), ext: 'md', mime: 'text/markdown' };
  }
  const used = new Set();
  const files = [];
  const manifestChats = [];
  for (const { index: c, chat } of chats) {
    let data, ext;
    if (format === 'txt') { data = toPlainText(chat, opts); ext = '.txt'; }
    else if (format === 'html') { data = toHtml(chat, opts); ext = '.html'; }
    else if (format === 'json') { data = JSON.stringify(chat, null, 2); ext = '.json'; }
    else { data = toMarkdown(chat, opts); ext = '.md'; }
    const name = `conversations/${uniqueName(used, chat.title, chat.id, ext)}`;
    files.push({ name, data: Buffer.from(data) });
    manifestChats.push({
      id: c.id, title: c.title, created: c.created, updated: c.updated,
      messages: c.msgs, file: name,
    });
  }
  files.push({
    name: 'manifest.json',
    data: Buffer.from(JSON.stringify({
      exportedAt: new Date().toISOString(),
      library: index.meta?.library,
      account: index.meta?.account,
      count: chats.length,
      format,
      options: opts,
      conversations: manifestChats,
    }, null, 2)),
  });
  return { data: writeZip(files), ext: 'zip', mime: 'application/zip', name: `claude-archive-${stamp}.zip` };
}

export function exportName(index, format = 'md', single = null) {
  if (single) return `${slugify(single.title, 60)}.${format}`;
  return `claude-archive-${new Date().toISOString().slice(0, 10)}.${format === 'md' ? 'zip' : format}`;
}
