import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const has = f => existsSync(new URL('../' + f, import.meta.url));
test('existen todos los archivos que pide la app (si falta uno, no se instala)', () => {
  const sw = read('sw.js'), { CODE, FIXED } = Function(sw.slice(sw.indexOf('const CODE'), sw.indexOf('self.addEventListener')) + 'return { CODE, FIXED }')();
  const html = [...read('index.html').matchAll(/(?:href|src)="([^"]+)"/g)].map(m => m[1]);
  const icons = JSON.parse(read('manifest.webmanifest')).icons.map(i => i.src);
  const js = ['app', 'store', 'decks', 'excel-worker', 'i18n', 'sound'].flatMap(f => [...read(`js/${f}.js`).matchAll(/'\.\/([\w./-]+\.js)'/g)].map(m => 'js/' + m[1]));
  assert.deepEqual([...CODE.slice(1), ...FIXED, ...html, ...icons, ...js].filter(f => !has(f)), []);
  assert.deepEqual(js.filter(f => ![...CODE, ...FIXED].includes(f) && !f.includes('firebase')), []);
});
test('la letra y los logos están guardados para jugar sin conexión', () => {
  const sw = read('sw.js'), used = [...[...read('css/tema.css').matchAll(/url\(([^)]+)\)/g)].map(m => 'css/' + m[1]), ...[...read('js/marca.js').matchAll(/'(img\/[^']+)'/g)].map(m => m[1])];
  assert.ok(used.length > 3); assert.deepEqual(used.filter(f => !has(f) || !sw.includes(`'${f}'`)), []);
});
test('cada ilustración existe, se usa y está guardada para jugar sin conexión', () => {
  const dir = readdirSync(new URL('../img/ilustraciones', import.meta.url)).map(f => 'img/ilustraciones/' + f), sw = read('sw.js'), code = read('js/app.js') + read('js/temas.js');
  const { FIXED } = Function(sw.slice(sw.indexOf('const CODE'), sw.indexOf('self.addEventListener')) + 'return { FIXED }')();
  assert.deepEqual(FIXED.filter(f => f.startsWith('img/ilustraciones/')).sort(), dir.sort());
  const names = dir.map(f => f.slice(18, -4));
  assert.deepEqual(names.filter(n => !code.includes(`'${n}'`) && !code.includes(`'${n.replace(/^tema-/, '')}'`) && !/^(ronda|cartas)-\d+$/.test(n)), []);
});
test('las categorías se reconocen en español y en inglés', async () => {
  const { tema } = await import('../js/temas.js');
  for (const [k, v] of Object.entries({ 'Matemáticas': 'matematicas', Maths: 'matematicas', 'Física': 'fisica', 'Química': 'quimica', 'Biología': 'biologia', 'Geología': 'geologia', 'Filosofía': 'filosofia', Literatura: 'literatura', Arte: 'arte', 'Historia del arte': 'arte', 'Música': 'musica', Historia: 'historia', 'Historia de la música': 'musica', Medicine: 'medicina', Law: 'derecho', 'Informática': 'tecnologia', 'Gastronomía': 'otra', 'Genética': 'biologia', 'Ecológica': 'biologia', 'Ética': 'filosofia', 'Lógica': 'filosofia', 'Educación física': 'otra', 'Psicología': 'medicina', Partido: 'otra', B: 'otra', '': '' })) assert.equal(tema(k), v, k);
});
