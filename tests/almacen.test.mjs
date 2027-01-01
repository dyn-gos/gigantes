import test from 'node:test';
import assert from 'node:assert/strict';
test('con el almacén bloqueado se usa la memoria y no se guardan mazos', async () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
  const { localStorage } = await import('../js/storage.js'), D = await import('../js/decks.js');
  assert.equal(localStorage.getItem('a'), null); localStorage.setItem('a', 1); assert.equal(localStorage.getItem('a'), '1'); assert.deepEqual(localStorage.keys(), ['a']);
  localStorage.setItem('b', '{"x'); assert.equal(localStorage.json('b'), null); localStorage.removeItem('a'); assert.equal(localStorage.getItem('a'), null);
  assert.equal(localStorage.kept, false); assert.throws(() => D.saveDeck({ title: 'X', cards: [] })); assert.deepEqual(D.allDecks(), []);
});
test('los mazos guardados sin forma de mazo se ignoran', async () => {
  const D = await import('../js/decks.js'), { localStorage } = await import('../js/storage.js'), good = { id: 'a-1', title: 'T', cards: [{ id: 1, f: 'X', a: 'y' }] };
  for (const x of [null, 5, 's', {}, [], { ...good, id: '<b>' }, { ...good, id: undefined }, { ...good, cards: null }, { ...good, cards: [null] }, { ...good, cards: [{ id: 1, f: {}, a: 'y' }] }]) { localStorage.setItem('decks', JSON.stringify([x, good])); assert.deepEqual(D.allDecks(), [good]); }
});
