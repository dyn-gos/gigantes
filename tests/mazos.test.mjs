import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import readExcel from 'read-excel-file/node';
import * as D from '../js/decks.js';
import { PREFIX } from '../js/storage.js';
import { readFileSync } from 'node:fs';
// Almacén de prueba, como el del navegador.
const saved = globalThis.localStorage = Object.create({ getItem(k) { return this[k] ?? null; }, setItem(k, v) { this[k] = String(v); }, removeItem(k) { delete this[k]; } });
const file = f => readExcel(createReadStream(fileURLToPath(new URL('../mazos/' + f, import.meta.url))));
const HEAD = ['Nombre', 'Apellidos*', 'APORTACION *', 'Categoría', 'Nacimiento', 'Muerte', 'País o cultura', 'Género', 'Reconocimiento', 'Revisión'];
const deck = (...rows) => D.readDeck([{ sheet: 'Personajes', data: [HEAD, ...rows] }]);
const codes = l => l.map(x => x.code);
test('los mazos de ejemplo se leen sin errores ni avisos', async () => {
  for (const f of ['Mazo-ejemplo-ciencias.xlsx', 'Mazo-ejemplo-letras.xlsx']) {
    const { cards, errors, warnings } = D.readDeck(await file(f));
    assert.equal(cards.length, 30, f); assert.deepEqual(errors, [], f); assert.deepEqual(warnings, [], f);
  }
});
test('la plantilla vacía se reconoce, con cero personajes', async () => assert.deepEqual(D.readDeck(await file('Plantilla-personajes.xlsx')), { cards: [], errors: [], warnings: [] }));
test('faltan la hoja o una columna', () => {
  assert.throws(() => D.readDeck([{ sheet: 'Hoja1', data: [] }]), { code: 'noSheet' });
  assert.throws(() => D.readDeck([{ sheet: ' personajes ', data: [['Nombre', 'Apellidos']] }]), { code: 'noColumn', vars: { name: 'Aportación' } });
  assert.throws(() => D.readDeck([{ sheet: 'Personajes', data: [] }]), { code: 'noColumn' });
});
test('columnas en otro orden, filas vacías y número de fila de Excel', () => {
  const r = D.readDeck([{ sheet: 'PERSONAJES', data: [['Mi mazo'], ['Aportación', 'otra', 'Apellidos'], ['Pista', 1, 'Uno'], [null, null, null], ['Pista', null, null]] }]);
  assert.deepEqual(r.cards, [{ id: 1, f: 'Uno', a: 'Pista' }]); assert.deepEqual(r.errors, [{ row: 5, name: '', code: 'empty', vars: { column: 'Apellidos' } }]);
});
test('filas descartadas: vacías, largas y repetidas', () => {
  const r = deck(['Ana', null, 'x'], ['Ana', 'Pérez', ' '], ['Ana', 'Pérez', 'x'.repeat(151)], ['Ana', 'Pérez', 'x'.repeat(150)], ['ANA', 'perez', 'y']);
  assert.deepEqual(codes(r.errors), ['empty', 'empty', 'long', 'repeated']); assert.equal(r.errors[3].vars.other, 5); assert.equal(r.cards.length, 1);
});
test('fechas', () => {
  const one = (b, d) => { const r = deck([null, 'X', 'y', null, b, d]); return [r.cards[0].b, r.cards[0].d, ...codes(r.warnings)]; };
  assert.deepEqual(one(-325, -265), [-325, -265]); assert.deepEqual(one('−325', '265 a. C.'), [-325, -265]); assert.deepEqual(one(1950, 'Vive'), [1950, '*']);
  assert.deepEqual(one('hacia 480', 1.5), [undefined, undefined, 'year', 'year']); assert.deepEqual(one(1900, 1800), [undefined, undefined, 'dates']); assert.deepEqual(one(9999, null), [undefined, undefined, 'year']);
});
test('género, pista que descubre la respuesta y diversidad', () => {
  assert.deepEqual(codes(deck([null, 'X', 'y', null, null, null, null, 'M']).warnings), ['gender']);
  assert.deepEqual(codes(deck(['Marie', 'Curie', 'Marie descubrió el radio']).warnings), ['spoiler']);
  assert.deepEqual(codes(deck(['Rosa', 'de la Cruz', 'Escribió de la luna']).warnings), []);
  assert.deepEqual(codes(deck([null, 'X', 'y', null, null, null, null, 'Hombre']).warnings), ['women']);
});
test('como mucho 300 personajes', () => {
  const r = deck(...Array.from({ length: 305 }, (_, i) => [null, `X${i}`, 'y'])); assert.equal(r.cards.length, 300); assert.deepEqual(codes(r.warnings), ['tooMany']); assert.ok(r.cards.every(c => c.id >= 1 && c.id <= 300));
});
test('el género no se envía y los caracteres de control se limpian', () => {
  assert.deepEqual(D.toSend([{ id: 1, f: 'X', a: 'y', g: 'F' }]), [{ id: 1, f: 'X', a: 'y' }]);
  assert.equal(deck([null, 'X\u0000\u202e  Y', 'y']).cards[0].f, 'X Y');
});
test('archivo demasiado grande o que no es Excel', async () => {
  await assert.rejects(D.readFile({ size: D.MAX_BYTES + 1, name: 'a.xlsx' }, async () => []), { code: 'tooBig' });
  await assert.rejects(D.readFile({ size: 1, name: 'a.xlsx' }, async () => { throw new Error('x'); }), { code: 'notExcel' });
});
test('mazos guardados: sustituir, borrar, cambios desde otra pestaña y datos dañados', () => {
  const cards = [{ id: 1, f: 'X', a: 'y' }], one = D.saveDeck({ title: 'Uno', cards }); D.saveDeck({ title: 'Dos', cards });
  assert.equal(D.saveDeck({ title: ' UNO ', cards }).id, one.id); assert.deepEqual(D.allDecks().map(d => d.title), ['UNO', 'Dos']);
  assert.equal(D.allDecks(), D.allDecks());          // no se interpreta dos veces el mismo texto
  D.deleteDeck(one.id); assert.equal(D.getDeck(one.id), undefined);
  saved[PREFIX + 'decks'] = JSON.stringify([{ id: 'z', title: 'Otra pestaña', cards }]); assert.equal(D.getDeck('z').title, 'Otra pestaña');
  for (const bad of ['{"a"', '{}', 'null', '3']) { saved[PREFIX + 'decks'] = bad; assert.deepEqual(D.allDecks(), [], bad); }
});
test('textos enormes, fechas imposibles y caracteres partidos', () => {
  const huge = 'A'.repeat(4e5), r = deck(...Array.from({ length: 200 }, (_, i) => [null, huge, `x${i}`]));
  assert.equal(r.errors.length, 200); assert.ok(r.errors.every(e => e.name.length === 60 && e.vars.n === 4e5));
  assert.deepEqual(codes(deck([null, 'X', 'y', null, new Date(NaN)]).warnings), ['year']);
  assert.equal(deck([null, 'X\ud800', 'y']).cards[0].f, 'X'); assert.ok(D.cleanTitle('a'.repeat(59) + '👩').isWellFormed()); assert.equal(D.cleanTitle('\u200b'), '');
});
test('las longitudes y el máximo de personajes son los mismos en la app y en las reglas', () => {
  const room = JSON.parse(readFileSync(new URL('../database.rules.json', import.meta.url))).rules.rooms.$code, max = r => +r['.validate'].match(/<= (\d+)$/)[1];
  for (const [k, n] of Object.entries(D.LIMITS)) assert.equal(max(room.cards.$i[k]), n, k);
  assert.equal(max(room.cfg.deck), D.TITLE_MAX); assert.equal(max(room.cards.$i.id), D.MAX_ROWS);
  for (const k of [room.state.hard, room.state.resolved, room.state.prev.cards]) { const re = new RegExp(k.$c['.validate'].match(/matches\(\/(.+?)\/\)/)[1]); assert.ok(re.test('c1') && re.test('c' + D.MAX_ROWS) && !re.test('c' + (D.MAX_ROWS + 1)) && !re.test('c0')); }
});
test('palabras que JavaScript hereda en todos los objetos', () => {
  for (const w of ['constructor', 'valueOf', 'toString', '__proto__']) { const r = deck([w, w, 'y', w, null, null, w, w]); assert.deepEqual(codes(r.warnings), ['gender']); assert.equal(r.cards[0].g, undefined); structuredClone(r); }
});
