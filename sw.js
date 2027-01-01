// Código y datos: primero la red y, si falla, la copia guardada. Así siempre se ve la última versión publicada
// y no hay que acordarse de cambiar ningún número al actualizar.
// Imágenes, letras y librerías: se guardan y no se vuelven a pedir. Si alguna cambia sin cambiar de nombre, hay que subir el número de CACHE.
// El prefijo es obligatorio: las demás webs de dyn-gos.github.io comparten este almacén y no hay que borrarles sus copias.
const PREFIX = 'gigantes-', CACHE = PREFIX + '3';
const CODE = ['./', 'css/bootstrap.min.css', 'css/tema.css', 'css/app.css', 'js/app.js', 'js/tour.js', 'js/game.js', 'js/decks.js', 'js/excel-worker.js', 'js/store.js', 'js/storage.js', 'js/marca.js', 'js/temas.js', 'js/i18n.js', 'js/sound.js', 'js/config.js',
  'manifest.webmanifest', 'mazos/Plantilla-personajes.xlsx', 'mazos/Mazo-ejemplo-ciencias.xlsx', 'mazos/Mazo-ejemplo-letras.xlsx'];
// Lo necesario para jugar sin internet con un solo móvil.
const FIXED = ['js/vendor/qrcode-2.0.4.js', 'js/vendor/read-excel-file-9.3.31-tope.js',
  'img/marca/gigantes-pergamino.svg', 'img/marca/giants-pergamino.svg', 'img/marca/simbolo-G.svg',
  'css/letra/baloo-2-latin-500-normal.woff2', 'css/letra/baloo-2-latin-600-normal.woff2', 'css/letra/baloo-2-latin-700-normal.woff2', 'css/letra/baloo-2-latin-ext-500-normal.woff2', 'css/letra/baloo-2-latin-ext-600-normal.woff2', 'css/letra/baloo-2-latin-ext-700-normal.woff2', 'css/letra/baloo-2-vietnamese-500-normal.woff2', 'css/letra/baloo-2-vietnamese-600-normal.woff2', 'css/letra/baloo-2-vietnamese-700-normal.woff2'];
for (const n of `acertar cartas-10 cartas-20 cartas-30 cartas-40 completo corona describir equipos falta girar mensaje menu-acerca menu-compartir menu-mazos menu-reglas modo-cada modo-clase modo-uno otro-equipo puntos ronda-1 ronda-2 ronda-3 tema-arte tema-astronomia tema-biologia tema-derecho tema-economia tema-filosofia tema-fisica tema-geografia tema-geologia tema-historia tema-literatura tema-matematicas tema-medicina tema-musica tema-otra tema-quimica tema-tecnologia tiempo turno`.split(' ')) FIXED.push(`img/ilustraciones/${n}.svg`);
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll([...CODE.map(u => new Request(u, { cache: 'no-cache' })), ...FIXED])));
});
self.addEventListener('activate', e => e.waitUntil(Promise.all([
  self.clients.claim(), caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
])));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const fixed = /\/(img|vendor|letra)\//.test(url.pathname), key = url.origin + url.pathname;      // sin lo que siga a «?», para no guardar copias repetidas
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), saved = await cache.match(key);
    if (fixed && saved) return saved;
    try {
      // Se pregunta siempre al servidor: así no se mezclan archivos de dos versiones tras una actualización.
      const res = await fetch(e.request, fixed ? {} : { cache: 'no-cache' });
      if (res.status === 200) e.waitUntil(cache.put(key, res.clone()));
      return res;
    } catch (err) {
      if (saved) return saved;
      if (e.request.mode === 'navigate') return (await cache.match('./')) || Promise.reject(err);
      throw err;
    }
  })());
});
