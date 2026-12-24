import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isMain } from './entry.mjs';

export const readerAssets = ext => ['plan-map', 'plan-reader', ...(ext === 'js' ? ['loop-progress'] : [])]
  .map(name => readFileSync(new URL('../assets/' + name + '.' + ext, import.meta.url), 'utf8')).join('\n');

export function bindReader(html, manifest) {
  const key = createHash('sha256').update(JSON.stringify([manifest.upstream_source, manifest.packs])).digest('hex');
  return html.replace('<main data-source-session=', '<main data-loop-key="' + key + '" data-source-session=');
}

// Never serve arbitrary HTML, symlinks or arbitrary paths from the export directory.
export function readLoopFrame(file) {
  const target = join(dirname(file), 'task.loop.html');
  const stat = lstatSync(target, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 2_000_000) return '';
  const raw = readFileSync(target, 'utf8');
  if (!raw.startsWith('<!doctype html><!-- grow-loop progress v1 -->')) return '';
  const match = raw.match(/\n<script>if\(parent!==window\)parent\.postMessage\((.+),"\*"\)<\/script>$/);
  if (!match) return '';
  const { key, work, checks, updated } = JSON.parse(match[1]);
  const data = JSON.stringify({ key, work, checks, updated }).replaceAll('<', '\\u003c');
  return '<!doctype html><meta charset="utf-8"><script>parent.postMessage(' + data + ',"*")</script>';
}

// Older standalone pages have the entire reader embedded. Replace only the
// known reader in a separate copy, leaving the frozen file and manifest alone.
export function upgradeReader(html, file) {
  if (html.includes('data-loop-key=') || html.includes('data-generating="true"')) return html;
  const source = html.match(/<main data-source-session="([^"]+)" data-source-revision="(\d+)"/);
  const begin = html.indexOf('function createPlanMap() {');
  const end = html.indexOf("const directory = document.getElementById('page-directory');", begin);
  if (!source || begin < 0 || end < begin || !html.slice(begin, end).includes('function createPlanReader(')) return html;
  const handoff = join(dirname(file), 'task.manifest.json');
  if (!lstatSync(handoff, { throwIfNoEntry: false })?.isFile()) return html;
  const manifest = JSON.parse(readFileSync(handoff, 'utf8'));
  if (manifest.upstream_source !== 'grow-me session ' + source[1] + ' / revision ' + source[2]) return html;
  return bindReader(html.slice(0, begin) + readerAssets('js') + '\n  ' + html.slice(end), manifest);
}

if (isMain(import.meta.url)) {
  try {
    if (!process.argv[2]) throw Error('请指定原方案 HTML。');
    const file = resolve(process.argv[2]);
    const html = readFileSync(file, 'utf8');
    const current = upgradeReader(html, file);
    if (current === html) throw Error('页面已支持进度，或不是与交接清单对应的可升级方案。');
    const output = join(dirname(file), 'task.live.html');
    writeFileSync(output, current, { flag: 'wx', mode: 0o600 });
    console.log(output);
  } catch (error) {
    console.error(error.code === 'EEXIST' ? '已存在 task.live.html，未覆盖。' : error.message);
    process.exitCode = 1;
  }
}
