// Almacenamiento del navegador con prefijo propio. Todas las webs de dyn-gos.github.io comparten el mismo almacén:
// sin el prefijo, este juego y Science's Up! se pisarían el apodo, la partida guardada y los ajustes.
// Se importan con los nombres habituales para que nadie use por error los originales.
export const PREFIX = 'gigantes:';
export const parse = text => { try { return JSON.parse(text); } catch { return null; } };
// Con las cookies bloqueadas el navegador lanza un error al tocar el almacén: se usa la memoria, que dura hasta cerrar la página (`kept` = false).
const memory = () => Object.create({ getItem(k) { return this[k] ?? null; }, setItem(k, v) { this[k] = String(v); }, removeItem(k) { delete this[k]; } });
const wrap = name => {
  let real = null, spare;
  const s = () => { if (!real && !spare) { try { real = globalThis[name]; } catch { /* bloqueado */ } if (!real) spare = memory(); } return real || spare; };
  return {
    get kept() { s(); return !!real; }, json: k => parse(s().getItem(PREFIX + k)),       // `json`: null si falta o está dañado
    getItem: k => s().getItem(PREFIX + k), setItem: (k, v) => s().setItem(PREFIX + k, v), removeItem: k => s().removeItem(PREFIX + k),
    keys: () => Object.keys(s()).filter(k => k.startsWith(PREFIX)).map(k => k.slice(PREFIX.length))
  };
};
export const localStorage = wrap('localStorage');
export const sessionStorage = wrap('sessionStorage');
