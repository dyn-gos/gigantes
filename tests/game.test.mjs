// node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../js/game.js';
// Mazo de prueba: 200 personajes en cinco categorías, uno de cada seis es mujer.
const all = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, f: `Apellido ${i + 1}`, a: 'Pista', k: 'ABCDE'[i % 5], g: i % 6 ? 'M' : 'F' }));
const cfg = { duration: 30, cats: null };
const pick = (...x) => G.pickCards(...x).map(s => s.id);

test('selección de cartas por categoría', () => {
  const ids = pick(all, cfg); assert.equal(new Set(ids).size, 30);
  const some = G.pickCards(all, { cats: ['A', 'C'], duration: 40 }); assert.equal(some.length, 40); assert.ok(some.every(s => 'AC'.includes(s.k)));
  assert.equal(pick(all.slice(0, 12), cfg).length, 12);
  assert.equal(pick([{ id: 1, f: 'x', a: 'y' }, ...all], { cats: [''], duration: 10 }).length, 1);
});
test('orden de turnos con equipos desiguales', () => {
  const sizes = [2, 3]; let s = G.newState(sizes); const seq = [s.active];
  for (let i = 0; i < 7; i++) { s = G.finishTurn(s, sizes, [1], s.turn); seq.push(s.active); }
  assert.deepEqual(seq, ['1_1', '2_1', '1_2', '2_2', '1_1', '2_3', '1_2', '2_1']);
});
test('un turno no se puede cerrar dos veces', () => {
  const s = G.finishTurn(G.newState([2, 2]), [2, 2], [1, 2], 0, { 1: 1 });
  assert.equal(s.scores.t1.r1, 1); assert.equal(G.finishTurn(s, [2, 2], [1, 2], 0, { 1: 1 }), undefined);
});
test('la pista es gratis en la ronda 1 y vale medio punto en las demás', () => {
  for (const [round, points] of [[1, 1], [2, .5], [3, .5]]) {
    const t = G.Turn.start({ cards: [1, 2], state: { ...G.newState([2, 2]), round } }, 0);
    t.showClue(); t.guessed(); assert.equal(t.score, points); t.guessed(); assert.equal(t.score, points + 1);
    const again = new G.Turn(JSON.parse(JSON.stringify(t))); assert.equal(again.freeClue, round === 1);
  }
});
test('clase de 30: juegan todos los presentes y ningún equipo se queda sin turno', () => {
  const sizes = Array(4).fill(G.CLASS_TEAM), here = G.shuffle(G.allSlots(sizes)).slice(0, 30), seen = new Set(); let s = G.begin(G.newState(sizes), sizes, here);
  assert.equal(G.allSlots(sizes).length, 32);
  for (let i = 0; i < 32; i++) { assert.ok(here.includes(s.active)); seen.add(s.active); s = G.finishTurn(s, sizes, [1], s.turn, {}, { present: here }); }
  assert.equal(seen.size, 30);
});
test('en la ronda 1 se pasa una sola vez', () => {
  const room = { cards: [1, 2, 3], state: G.newState([2, 2]) }; const t = G.Turn.start(room, 0);
  const first = t.current; t.pass(); assert.notEqual(t.current, first); const second = t.current; t.pass(); assert.equal(t.current, second);
  t.guessed(); t.guessed(); t.guessed(); assert.equal(t.score, 3); assert.equal(t.over, 'cards');
});
test('deshacer recupera carta, puntos y pase, también al acabarse las cartas', () => {
  const t = G.Turn.start({ cards: [1, 2], state: G.newState([2, 2]) }, 0), a = t.current;
  assert.equal(t.canUndo, false); t.guessed(); t.undo(1); assert.equal(t.current, a); assert.equal(t.score, 0);
  t.pass(); t.undo(1); assert.equal(t.current, a); assert.ok(t.canPass);
  t.guessed(); t.guessed(); assert.equal(t.over, 'cards'); t.undo(1); assert.equal(t.over, null); assert.equal(t.score, 1);
  t.foul(); t.tick(31000); assert.equal(t.over, 'time'); assert.equal(t.canUndo, false);
});
test('tras el tiempo se puede corregir el último acierto, sin volver a jugar', () => {
  const t = G.Turn.start({ cards: [1, 2], state: G.newState([2, 2]) }, 0); t.guessed(); t.tick(31000); t.undo(32000); assert.equal(t.over, 'time'); assert.equal(t.score, 0);
});
test('falta: no puntúa, la carta vuelve al mazo y cuenta como difícil', () => {
  const t = G.Turn.start({ cards: [1, 2], state: G.newState([2, 2]) }, 0), a = t.current; t.foul();
  assert.equal(t.score, 0); assert.equal(t.deck.at(-1), a); assert.deepEqual(t.hard, [a]);
  const s = G.finishTurn(G.newState([2, 2]), [2, 2], [1, 2], 0, {}, { hard: t.hard }); assert.deepEqual(G.hardest(s), [a]);
});
test('tiempo de turno configurable', () => {
  const t = G.Turn.start({ cards: [1], cfg: { seconds: 60 }, state: G.newState([2, 2]) }, 0); assert.equal(t.tick(59999), null); assert.equal(t.tick(60000), 'time');
});
test('al menos una cuarta parte de mujeres, si el mazo las tiene', () => {
  const by = new Map(all.map(s => [s.id, s]));
  for (const duration of [10, 20, 30, 40]) for (let k = 0; k < 40; k++) { const ids = pick(all, { ...cfg, duration }); assert.equal(new Set(ids).size, duration); assert.ok(ids.filter(i => by.get(i).g === 'F').length >= duration / 4); }
  assert.equal(pick(all.map(({ g, ...s }) => s), cfg).length, 30);
});
test('la revancha no repite cartas si hay otras', () => {
  const one = pick(all, cfg), two = pick(all, cfg, one); assert.equal(two.length, 30); assert.ok(!two.some(i => one.includes(i)));
  const few = { ...cfg, cats: ['A'], duration: 40 }, a = pick(all, few); assert.equal(pick(all, few, a).length, a.length);
});
test('empezar sin todos y saltar los puestos vacíos', () => {
  const sizes = [2, 3], here = ['1_2', '2_1', '2_3']; assert.equal(G.begin(G.newState(sizes), sizes, ['1_1']), undefined);
  let s = G.begin(G.newState(sizes), sizes, here); assert.ok(s.started); const seq = [s.active];
  for (let i = 0; i < 5; i++) { s = G.finishTurn(s, sizes, [1], s.turn, {}, { present: here }); seq.push(s.active); }
  assert.deepEqual(seq, ['1_2', '2_1', '1_2', '2_3', '1_2', '2_1']);
  assert.equal(G.finishTurn(s, sizes, [1], s.turn, {}, { present: ['1_2'] }).active, '1_2');
});
test('pasar y recuperar una carta no borra la pista consultada', () => {
  const st = { ...G.newState([2, 2]), round: 2 }; const t = G.Turn.start({ cards: [1], state: st }, 0);
  t.showClue(); t.pass(); t.guessed(); assert.equal(t.score, .5);
});
test('300 partidas aleatorias completas', () => {
  for (let k = 0; k < 300; k++) {
    const sizes = Array.from({ length: 2 + k % 3 }, () => 2 + Math.floor(Math.random() * 3)), cards = pick(all, { ...cfg, duration: 20 + 10 * (k % 3) });
    let s = G.newState(sizes), n = 0;
    while (s.phase !== 'end') {
      assert.ok(++n < 5000);
      s = G.startTurn(s, s.turn); const t = G.Turn.start({ cards, state: s }, 0);
      for (let i = 0; i < 8 && !t.over; i++) { const r = Math.random(); if (r < .3) t.showClue(); if (r < .5) t.guessed(); else if (r < .6) t.foul(); else if (r < .7) t.undo(0); else t.pass(); }
      if (!t.over) t.tick(31000);
      s = G.finishTurn(s, sizes, cards, s.turn, t.points);
    }
    for (const r of ['r1', 'r2', 'r3']) { const x = Object.values(s.scores).reduce((a, q) => a + q[r], 0); assert.ok(x <= cards.length && x >= cards.length / 2); }
    assert.ok(G.winners(s.scores).length >= 1);
  }
});

test('solo se dibujan partidas bien formadas', () => {
  const ok = () => ({ cfg: { sizes: [2, 2] }, slots: { '1_1': true }, cards: [{ id: 1, f: 'X', a: 'y' }], state: G.newState([2, 2]), players: { '1_1': { uid: 'a', name: 'A' } } });
  assert.ok(G.validRoom(ok()));
  for (const s of [G.startTurn(ok().state, 0), G.finishTurn(ok().state, [2, 2], [1], 0, { 1: 1 }, { hard: [1] }), G.finishTurn(ok().state, [2, 2], [1], 0, {}, { skipped: true })]) assert.ok(G.validRoom({ ...ok(), state: s }));
  const bad = [r => delete r.cfg, r => { r.cfg.sizes = { 0: 2 }; }, r => { r.cfg.sizes[0] = 1e9; }, r => { r.cards = []; }, r => { r.cards[0].f = {}; }, r => { r.state.round = 1.5; }, r => { r.state.active = '4_8'; }, r => { r.state.active = 5; },
    r => { r.state.scores = 'x'; }, r => { r.state.scores.t1 = 5; }, r => { r.state.scores.t9 = 1; }, r => { delete r.state.last.t2; }, r => { r.state.prev = 5; }, r => { r.state.prev = { slot: '1_1' }; }, r => { r.state.phase = 'x'; }, r => { r.live = { turn: 1 }; }, r => { r.players['9_9'] = { uid: 'a', name: 'b' }; }, r => { r.players['1_1'].name = null; }];
  for (const f of bad) { const r = ok(); f(r); assert.equal(G.validRoom(r), false, f.toString()); }
  for (const r of [null, 5, 'x', [], {}]) assert.equal(G.validRoom(r), false);
});
