// Lee y comprueba el Excel aparte de la página. Un archivo malicioso puede pesar 1 kB y pedir gigas de memoria: aquí no
// bloquea la pantalla, y decks.js cierra este proceso si tarda demasiado. Solo vuelven a la página las cartas ya comprobadas.
import { readExcel, unzipSync } from './vendor/read-excel-file-9.3.31-tope.js';
import { readFile, DeckError } from './decks.js';
const MAX_OPEN = 40 * 1024 * 1024;       // todo el libro, ya descomprimido

// Dos topes: aquí, el tamaño del libro descomprimido, que se sabe sin abrirlo; dentro de la biblioteca, las celdas vacías que rellena.
async function reader(file) {
  let open = 0;
  unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: f => { open += f.originalSize; return false; } });
  if (open > MAX_OPEN) throw new DeckError('tooHeavy');
  try { return await readExcel(file, { worker: false }); }      // sin crear otro Worker: lo haría con `blob:`, que la política de seguridad bloquea
  catch (e) { throw /demasiadas celdas/.test(e?.message) ? new DeckError('tooHeavy') : e; }
}
self.onmessage = async ({ data: file }) => {
  try { postMessage({ deck: await readFile(file, reader) }); } catch (e) { postMessage(e instanceof DeckError ? { code: e.code, vars: e.vars } : { message: String(e?.message || e) }); }
};
postMessage({ ready: true });
