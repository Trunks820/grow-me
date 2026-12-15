// Maintainer command. Ship a pinned copy, never fetch code or install packages at runtime.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const src = process.argv[2];
if (!src || JSON.parse(readFileSync(resolve(src, 'package.json'))).name !== 'grow-loop')
  throw Error('node scripts/sync-reviewer.mjs <local grow-loop directory>');
const root = fileURLToPath(new URL('../vendor/grow-loop/', import.meta.url));
const entries = [
  'LICENSE', 'src/probe.mjs', 'src/host.mjs', 'src/reviewer.mjs', 'src/state.mjs', 'src/redact.mjs',
  'src/schedule.mjs', 'src/gate.mjs',
  ...['base', 'index', 'claude', 'codex', 'custom-cmd', 'self', 'dsh'].map(n => 'src/adapters/' + n + '.mjs')
];
// Pin the bytes Git stores, so a Windows checkout with CRLF endings yields the same hashes.
const files = entries.map(relative =>
  [relative, Buffer.from(readFileSync(resolve(src, relative), 'utf8').replace(/\r\n/g, '\n'))]);
const hashes = {};
for (const [relative, bytes] of files) {
  const dest = resolve(root, relative);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, bytes);
  hashes[relative] = createHash('sha256').update(bytes).digest('hex');
}
writeFileSync(resolve(root, 'sha256.json'), JSON.stringify(hashes, null, 2) + '\n');
