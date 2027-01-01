// Mazos del profesorado: comprobación del Excel y mazos guardados en este navegador. Nada de esto sale del dispositivo.
import { localStorage, parse } from './storage.js';
import { validCard } from './game.js';

export const SHEET = 'Personajes';
export const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_ROWS = 300;
export const MIN_DECK = 10;                                      // personajes válidos para poder jugar
export const LIMITS = { n: 40, f: 60, a: 150, k: 30, p: 40, r: 60 };      // los mismos que en database.rules.json
export const TITLE_MAX = 60;
const READ_MS = 15000;                                           // lo que puede tardar en leerse un Excel
const CUT = 2000;                                                // de cada celda solo se mira el principio: una misma cadena enorme puede repetirse en miles de celdas
const COLUMNS = { nombre: 'n', apellidos: 'f', aportacion: 'a', categoria: 'k', nacimiento: 'b', muerte: 'd', 'pais o cultura': 'p', genero: 'g', reconocimiento: 'r' };
export const LABEL = { n: 'Nombre', f: 'Apellidos', a: 'Aportación', k: 'Categoría', b: 'Nacimiento', d: 'Muerte', p: 'País o cultura', g: 'Género', r: 'Reconocimiento' };
const GENDER = { mujer: 'F', hombre: 'M', otro: 'O' };
const own = (o, k) => Object.hasOwn(o, k) ? o[k] : undefined;     // una celda puede decir «constructor»

export const plain = s => String(s ?? '').slice(0, CUT).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[*\s]+/g, ' ').trim();
const text = v => (v instanceof Date ? isNaN(v) ? '?' : v.toISOString().slice(0, 10) : String(v ?? '').slice(0, CUT)).normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Cs}\s]+/gu, ' ').trim();
// Año entero; negativo si es a. C. También entiende «325 a. C.». NaN si no es un año.
function year(v) {
  if (typeof v === 'number') return Number.isInteger(v) && v >= -5000 && v <= new Date().getFullYear() ? v : NaN;
  const m = text(v).replace(/[−–]/, '-').match(/^(-?\d{1,4})(\s*a\.?\s*c\.?)?$/i);
  return m ? year(m[2] ? -Math.abs(m[1]) : +m[1]) : NaN;
}
export const cleanTitle = s => text(text(s).slice(0, TITLE_MAX));       // dos veces: el corte puede partir un emoji
export class DeckError extends Error { constructor(code, vars = {}) { super(code); this.code = code; this.vars = vars; } }

// `sheets`: [{ sheet, data }], tal como lo devuelve read-excel-file. Devuelve los personajes válidos, las filas
// descartadas (`errors`) y los avisos (`warnings`), con el número de fila que se ve en Excel.
export function readDeck(sheets) {
  const rows = sheets.find(s => plain(s.sheet) === plain(SHEET))?.data;
  if (!rows) throw new DeckError('noSheet');
  const titles = r => r.map(c => own(COLUMNS, plain(c)));
  let head = rows.slice(0, 10).findIndex(r => { const c = titles(r); return c.includes('f') || c.includes('a'); });
  const cols = head < 0 ? [] : titles(rows[head]), missing = ['f', 'a'].filter(k => !cols.includes(k));
  if (missing.length) throw new DeckError('noColumn', { name: missing.map(k => LABEL[k]).join(', ') });
  const cards = [], errors = [], warnings = [], seen = new Map();
  let used = 0;
  for (let i = head + 1; i < rows.length; i++) {
    const raw = {}, row = i + 1;
    cols.forEach((k, j) => { if (k && text(rows[i][j]) && raw[k] === undefined) raw[k] = rows[i][j]; });
    if (!Object.keys(raw).length) continue;
    if (++used > MAX_ROWS) { warnings.push({ code: 'tooMany', vars: { n: MAX_ROWS } }); break; }
    const card = { id: used }, name = (text(raw.f) || text(raw.n)).slice(0, LIMITS.f);
    const lost = ['f', 'a'].find(k => !raw[k]);
    if (lost) { errors.push({ row, name, code: 'empty', vars: { column: LABEL[lost] } }); continue; }
    for (const k of Object.keys(LIMITS)) if (raw[k] !== undefined) card[k] = text(raw[k]);
    const long = Object.keys(LIMITS).find(k => card[k]?.length > LIMITS[k]);
    if (long) { errors.push({ row, name, code: 'long', vars: { column: LABEL[long], max: LIMITS[long], n: Math.max(card[long].length, String(raw[long]).length) } }); continue; }
    const key = plain(`${card.n || ''} ${card.f}`);
    if (seen.has(key)) { errors.push({ row, name, code: 'repeated', vars: { other: seen.get(key) } }); continue; }
    seen.set(key, row);
    for (const k of ['b', 'd']) {
      if (raw[k] === undefined) continue;
      if (k === 'd' && plain(raw.d) === 'vive') { card.d = '*'; continue; }
      const y = year(raw[k]);
      if (Number.isNaN(y)) warnings.push({ row, name, code: 'year', vars: { column: LABEL[k] } }); else card[k] = y;
    }
    if (card.d < card.b) { warnings.push({ row, name, code: 'dates' }); delete card.b; delete card.d; }
    if (raw.g !== undefined) { const g = own(GENDER, plain(raw.g)); if (g) card.g = g; else warnings.push({ row, name, code: 'gender' }); }
    // La pista no debería contener la respuesta. Se miran palabras de cuatro letras o más, para no avisar por «de» o «la».
    const words = new Set(plain(card.a).match(/[\p{L}\p{N}]+/gu));
    if (key.match(/[\p{L}\p{N}]{4,}/gu)?.some(w => words.has(w))) warnings.push({ row, name, code: 'spoiler' });
    cards.push(card);
  }
  const gender = cards.filter(c => c.g);
  if (gender.length && cards.filter(c => c.g === 'F').length < cards.length / 4) warnings.push({ code: 'women' });
  return { cards, errors, warnings };
}

export async function readFile(file, reader) {
  if (file.size > MAX_BYTES) throw new DeckError('tooBig');
  let sheets;
  try { sheets = await reader(file); } catch (e) { if (e instanceof DeckError) throw e; console.warn('Excel:', e.message); throw new DeckError('notExcel'); }
  return { title: cleanTitle((file.name || '').replace(/\.[^.]*$/, '').replace(/[_-]+/g, ' ')), ...readDeck(sheets) };
}
// Lo mismo, en un proceso aparte que se cierra al terminar o si tarda demasiado (excel-worker.js).
export const importFile = (file, signal) => new Promise((done, fail) => {
  signal.throwIfAborted();
  if (file.size > MAX_BYTES) return fail(new DeckError('tooBig'));
  const w = new Worker(new URL('./excel-worker.js', import.meta.url), { type: 'module' });
  let clock;
  const end = (f, x) => { clearTimeout(clock); w.terminate(); f(x); };
  signal.addEventListener('abort', () => end(fail, signal.reason));
  w.onerror = e => end(fail, new Error(e.message || 'excel-worker.js'));
  w.onmessage = ({ data: m }) => {
    if (m.ready) { w.postMessage(file); clock = setTimeout(end, READ_MS, fail, new DeckError('tooHeavy')); }
    else if (m.deck) end(done, m.deck);
    else end(fail, m.code ? new DeckError(m.code, m.vars) : new Error(m.message));
  };
});

/* ---------- mazos guardados ---------- */
// Se vuelve a interpretar solo si el texto guardado ha cambiado, también desde otra pestaña. La lista no se modifica: se sustituye.
// Otra web del mismo dominio, o un fallo, puede dejar ahí cualquier cosa: lo que no tiene forma de mazo se ignora.
const validDeck = d => typeof d?.id === 'string' && /^[\w-]{1,40}$/.test(d.id) && typeof d.title === 'string' && Array.isArray(d.cards) && d.cards.every(validCard);
let raw, list = [];
export const allDecks = () => { const now = localStorage.getItem('decks'); if (now !== raw) { const x = parse(now); raw = now; list = Array.isArray(x) ? x.filter(validDeck) : []; } return list; };
export const getDeck = id => allDecks().find(d => d.id === id);
export const sameTitle = title => allDecks().find(d => plain(d.title) === plain(title));
const write = list => { if (!localStorage.kept) throw new Error('almacén bloqueado'); localStorage.setItem('decks', JSON.stringify(list)); };
// Un mazo con el mismo título sustituye al anterior. Lanza un error si el navegador no tiene sitio.
export function saveDeck({ title, cards }) {
  title = cleanTitle(title);
  const deck = { id: sameTitle(title)?.id || crypto.randomUUID(), title, saved: Date.now(), cards };
  write([deck, ...allDecks().filter(d => d.id !== deck.id)]);
  return deck;
}
export const deleteDeck = id => write(allDecks().filter(d => d.id !== id));
export const categories = cards => [...new Set(cards.map(c => c.k || ''))].sort((a, b) => !a - !b || a.localeCompare(b));

/* ---------- cartas de una partida ---------- */
// Lo que se envía a los demás móviles: todo menos el género, que solo sirve para elegir.
export const toSend = cards => cards.map(({ g, ...c }) => c);
