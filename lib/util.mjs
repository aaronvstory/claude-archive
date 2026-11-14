import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function writeJson(file, data, { pretty = false } = {}) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data));
}

export function writeJsonGz(file, data) {
  ensureDir(path.dirname(file));
  const buf = Buffer.from(JSON.stringify(data), 'utf8');
  fs.writeFileSync(file, zlib.gzipSync(buf, { level: 6 }));
  return buf.length;
}

export function slugify(s, max = 60) {
  const out = String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
  return out || 'untitled';
}

export function shortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toISOString().slice(0, 10);
}

/** Stream objects out of a top-level JSON array without holding the whole file. */
export async function forEachJsonArrayItem(file, onItem, { onProgress } = {}) {
  const total = fs.statSync(file).size;
  const stream = fs.createReadStream(file, { highWaterMark: 8 * 1024 * 1024 });
  const decoder = new TextDecoder('utf-8');
  let started = false;
  let depth = 0;
  let inStr = false;
  let esc = false;
  let capture = null;
  let bytes = 0;
  let count = 0;

  for await (const chunk of stream) {
    bytes += chunk.length;
    const text = decoder.decode(chunk, { stream: true });
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (!started) {
        if (c === '[') started = true;
        else if (c === '{') {
          // Fallback: a top-level object; caller handles it separately.
          throw new Error('Expected a top-level JSON array');
        }
        continue;
      }
      if (capture === null) {
        if (c === '{') {
          capture = ['{'];
          depth = 1;
          inStr = false;
          esc = false;
        }
        continue;
      }
      capture.push(c);
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
      } else if (c === '"') inStr = true;
      else if (c === '{' || c === '[') depth++;
      else if (c === '}' || c === ']') {
        depth--;
        if (depth === 0) {
          const raw = capture.join('');
          capture = null;
          count++;
          await onItem(JSON.parse(raw), count);
        }
      }
    }
    if (onProgress) onProgress(bytes / total);
  }
  if (onProgress) onProgress(1);
  return count;
}

export function stripHtml(html) {
  return String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function fmtBytes(n) {
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 10 ? 0 : 1)} ${units[i]}`;
}

export function safeJoin(root, rel) {
  const full = path.resolve(root, rel);
  if (!full.startsWith(path.resolve(root) + path.sep) && full !== path.resolve(root)) throw new Error('Path escapes root');
  return full;
}

export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

export async function streamToFile(readable, file) {
  ensureDir(path.dirname(file));
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(file);
    Readable.fromWeb(readable).pipe(out).on('finish', resolve).on('error', reject);
  });
}

export function rmrf(p) {
  try { fs.rmSync(p, { recursive: true, force: true }); } catch {}
}
