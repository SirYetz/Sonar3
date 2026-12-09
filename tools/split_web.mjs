// v80: the artifact host takes at most 32 MiB per file. For the PUBLISHED pages only, move the big data modules out of the
// one-file page into classic <script src> files loaded first. Top-level `const` in classic scripts lives in the shared global
// scope, so the main bundle still sees BPK_* / OCL_* by name. The offline single-file builds are not touched.
// usage: node tools/split_web.mjs <in.html> <outdir>   -> <outdir>/index.html, data-seabed.js, data-ocean.js
import fs from 'node:fs';
const [inp, out] = process.argv.slice(2);
if (!inp || !out) { console.error('usage: node tools/split_web.mjs <in.html> <outdir>'); process.exit(2); }
let html = fs.readFileSync(inp, 'utf8');
const MODS = [['data/bathydata', 'data-seabed.js'], ['data/oceanclimdata', 'data-ocean.js']];
fs.mkdirSync(out, { recursive: true });
const tags = [];
for (const [mod, file] of MODS) {
  const mark = `\n// ===== ${mod} =====\n`, a = html.indexOf(mark);
  if (a < 0) { console.log('not in page:', mod); continue; }
  const b = html.indexOf('\n// ===== ', a + mark.length);
  if (b < 0) throw new Error('no module after ' + mod);
  const code = html.slice(a + mark.length, b);
  fs.writeFileSync(`${out}/${file}`, `'use strict';\n${code}\n`);
  html = html.slice(0, a) + `\n// ===== ${mod} (in ${file}) =====\n` + html.slice(b);
  tags.push(`<script src="${file}"></script>`);
}
const main = '<script>\n(function(){';
const i = html.lastIndexOf(main);
if (i < 0) throw new Error('main script not found');
html = html.slice(0, i) + tags.join('\n') + '\n' + html.slice(i);
fs.writeFileSync(`${out}/index.html`, html);
for (const f of fs.readdirSync(out)) { const n = fs.statSync(`${out}/${f}`).size; console.log(f, (n / 1048576).toFixed(2) + ' MiB', n > 32 * 1048576 ? 'TOO BIG' : 'ok'); }
