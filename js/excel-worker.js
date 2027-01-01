// Lee y comprueba el Excel aparte de la página. Un archivo malicioso puede pesar 1 kB y pedir gigas de memoria: aquí no
// bloquea la pantalla, y decks.js cierra este proceso si tarda demasiado. Solo vuelven a la página las cartas ya comprobadas.
import { readExcel, unzipSync } from './vendor/read-excel-file-9.3.31-fflate.js';
import { readFile, DeckError } from './decks.js';
const MAX_OPEN = 40 * 1024 * 1024;       // todo el libro, ya descomprimido
const MAX_CELLS = 20e6;                  // filas × columnas: la biblioteca rellena los huecos hasta la última celda
const column = s => [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);

// Se mira lo que declara el archivo antes de entregárselo a la biblioteca, que no tiene límites.
function inspect(bytes) {
  let open = 0, cells = 0;
  const heavy = () => { throw new DeckError('tooHeavy'); };
  const files = unzipSync(bytes, { filter: f => { if ((open += f.originalSize) > MAX_OPEN) heavy(); return !/\.(png|jpe?g|gif|emf|wmf|bin)$/i.test(f.name); } });
  for (const data of Object.values(files)) {      // la hoja puede estar en cualquier ruta del libro
    let rows = 0, cols = 0;
    for (const [, a, b] of new TextDecoder('latin1').decode(data).matchAll(/\sr\s*=\s*(?:"([^"]{0,40})|'([^']{0,40}))/g)) {
      const ref = a ?? b, m = ref.match(/^([a-z]{0,3})(\d{0,7})$/i);
      if (!m) { if (ref.includes('&') || /^[a-z]*\d+$/i.test(ref)) heavy(); continue; }
      rows = Math.max(rows, +m[2]); cols = Math.max(cols, column(m[1]));
    }
    if ((cells += rows * Math.max(cols, 1)) > MAX_CELLS) heavy();
  }
}
async function reader(file) {
  inspect(new Uint8Array(await file.arrayBuffer()));
  return readExcel(file, { worker: false });      // sin crear otro Worker: lo haría con `blob:`, que la política de seguridad bloquea
}
self.onmessage = async ({ data: file }) => {
  try { postMessage({ deck: await readFile(file, reader) }); } catch (e) { postMessage(e instanceof DeckError ? { code: e.code, vars: e.vars } : { message: String(e?.message || e) }); }
};
postMessage({ ready: true });
