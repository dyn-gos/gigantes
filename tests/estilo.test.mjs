import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const COLOR = /#[0-9a-f]{3,8}\b(?=[;\s,)'"}])|\b(?:rgba?|hsla?)\(/gi;
test('los colores y las letras solo están en css/tema.css', () => {
  assert.deepEqual(read('css/app.css').match(COLOR), null);
  assert.deepEqual(read('css/app.css').match(/font(?:-family)?:[^;}]*["'][^;}]*/g), null);
  for (const f of readdirSync(new URL('../js', import.meta.url)).filter(f => f.endsWith('.js'))) assert.deepEqual(read('js/' + f).match(/['":\s]#[0-9a-f]{3,8}['";]/gi), null, f);
});
test('todas las variables de estilo existen', () => {
  const all = read('css/tema.css') + read('css/app.css') + read('js/app.js'), def = new Set([...all.matchAll(/(--[\w-]+):/g)].map(m => m[1]));
  assert.deepEqual([...new Set([...all.matchAll(/var\((--[\w-]+)\)/g)].map(m => m[1]))].filter(v => !def.has(v)), []);
});
test('nada usa el almacenamiento del navegador sin el prefijo del juego', () => {
  for (const f of ['app', 'store', 'decks', 'i18n', 'sound']) { const s = read(`js/${f}.js`); if (/\blocalStorage\b/.test(s)) assert.match(s, /import \{[^}]*localStorage[^}]*\} from '\.\/storage\.js'/, f); if (/\bsessionStorage\b/.test(s)) assert.match(s, /import \{[^}]*sessionStorage[^}]*\} from '\.\/storage\.js'/, f); }
});
