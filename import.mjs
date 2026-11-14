#!/usr/bin/env node
import path from 'node:path';
import fs from 'node:fs';
import { buildLibrary } from './lib/importer.mjs';

const args = process.argv.slice(2);
const get = (flag, fallback = null) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : fallback;
};
const inputs = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--input' || args[i] === '-i') { inputs.push(args[++i]); continue; }
  if (args[i].startsWith('-')) { i++; continue; }
  inputs.push(args[i]);
}
const name = get('--name', '');
if (!inputs.length) {
  const here = ['.', 'data', 'source'].find((p) => fs.existsSync(path.join(p, 'conversations.json'))
    || (fs.existsSync(p) && fs.readdirSync(p).some((f) => /conversations.*\.json$|conversations-\d+\.zip$/i.test(f))));
  if (here) inputs.push(here);
}
if (!inputs.length) {
  console.error('Usage: node import.mjs <export-folder | manifest.json | *.zip | conversations.json> [--name "Archive name"]');
  process.exit(1);
}

console.log(`Importing: ${inputs.join(', ')}`);
const res = await buildLibrary({
  sources: inputs,
  name,
  log: (m) => console.log(`  ${m}`),
  onProgress: ({ pct, message }) => {
    process.stdout.write(`\r  ${String(Math.round(pct * 100)).padStart(3)}%  ${message.padEnd(60)}`);
  },
});
process.stdout.write('\n');
console.log(`\nLibrary: ${res.id}`);
console.log(`  ${res.meta.counts.chats.toLocaleString()} conversations · ${res.meta.counts.messages.toLocaleString()} messages · ${res.meta.counts.artifacts} artifacts`);
console.log(`  ${path.join('libraries', res.id)}`);
