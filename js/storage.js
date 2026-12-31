// Almacenamiento del navegador con prefijo propio. Todas las webs de dyn-gos.github.io comparten el mismo almacén:
// sin el prefijo, este juego y Science's Up! se pisarían el apodo, la partida guardada y los ajustes.
// Se importan con los nombres habituales para que nadie use por error los originales.
export const PREFIX = 'gigantes:';
const wrap = name => {
  const s = () => globalThis[name];
  return {
    getItem: k => s().getItem(PREFIX + k), setItem: (k, v) => s().setItem(PREFIX + k, v), removeItem: k => s().removeItem(PREFIX + k),
    keys: () => Object.keys(s()).filter(k => k.startsWith(PREFIX)).map(k => k.slice(PREFIX.length))
  };
};
export const localStorage = wrap('localStorage');
export const sessionStorage = wrap('sessionStorage');
