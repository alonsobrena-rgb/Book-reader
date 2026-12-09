/* Comprueba que cada voz offline de la app exista en el catálogo de
 * @diffusionstudio/vits-web y que su archivo responda en Hugging Face.
 * Uso: node tools/check-offline-voices.mjs   (necesita internet) */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
const block = app.slice(app.indexOf('const OFFLINE_VOICE_OPTIONS'), app.indexOf('const OFFLINE_VOICES'));
const ids = [...block.matchAll(/id: '([^']+)'/g)].map((m) => m[1]);

const lib = await (await fetch('https://esm.sh/@diffusionstudio/vits-web/es2022/vits-web.mjs')).text()
  .catch(() => '');
const src = lib || await (await fetch('https://cdn.jsdelivr.net/npm/@diffusionstudio/vits-web/dist/vits-web.js')).text();
const base = (src.match(/https:\/\/huggingface\.co\/[^"'`]+\/resolve\/main/) || [])[0];

let ok = true;
for (const id of ids) {
  const m = src.match(new RegExp('"' + id + '"\\s*:\\s*"([^"]+)"'));
  if (!m) { console.log('✗ ' + id + ' — no está en el catálogo de la librería'); ok = false; continue; }
  const res = await fetch(`${base}/${m[1]}.json`, { method: 'HEAD' });
  console.log((res.ok ? '✓ ' : '✗ ') + id + ' — HTTP ' + res.status);
  if (!res.ok) ok = false;
}
console.log(ok ? '\nTODAS LAS VOCES OK' : '\nHAY VOCES ROTAS');
process.exit(ok ? 0 : 1);
