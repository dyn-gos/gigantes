# Gigantes

Juego por equipos para adivinar personajes de la historia del conocimiento, en tres rondas: con frases, con una sola palabra y con mímica. Cada docente juega con sus propios personajes, que carga desde un Excel. Es un juego de [DyNGoS](https://dyn-gos.github.io/).

> **En desarrollo.** El nombre y la imagen ya están decididos; faltan pruebas con varios dispositivos.

## Estado

| Parte | Estado |
|---|---|
| Carga del Excel, avisos y «Mis mazos» | Funciona |
| Partida en un solo móvil, también sin conexión | Funciona |
| Cada uno con su móvil, modo clase y pantalla de clase | Probado entre pestañas de un mismo navegador. Firebase ya está configurado; falta probarlo con varios dispositivos |
| Imagen | Aplicada |
| Datos de los mazos de ejemplo | Pendientes de contrastar con fuentes |

## Probarlo

```
npm start          # http://localhost:8123
```

No hay que compilar nada: es una web estática sin framework.

## Pruebas

```
npm install
npm test                                     # reglas del juego, Excel, permisos de Firebase, estilos y traducciones
npm start & python3 tests/partida_completa.py   # partidas completas en Chrome (necesita playwright y openpyxl)
```

`CHROME=/ruta/a/chrome` elige el navegador y `ALUMNOS=8` reduce el tamaño de la clase simulada; `URL=http://localhost:8202/` usa otro puerto.

## Archivos

| Archivo | Qué hace |
|---|---|
| `js/app.js` | Pantallas y acciones |
| `js/game.js` | Reglas del juego, sin pantalla ni red |
| `js/decks.js` | Lectura y validación del Excel; mazos guardados |
| `js/excel-worker.js` | Abre el Excel aparte de la página, con límites de tamaño, celdas y tiempo |
| `js/store.js` | Partidas en Firebase o en modo de prueba |
| `js/storage.js` | Almacenamiento del navegador con prefijo propio |
| `js/i18n.js` | Textos en inglés; el español es la clave |
| `js/marca.js`, `css/tema.css`, `css/letra/`, `img/marca/` | **Nombre e imagen.** El nombre también está en `index.html` y `manifest.webmanifest`. Si cambia una imagen o una letra sin cambiar de nombre, hay que subir el número de `CACHE` en `sw.js` |
| `img/ilustraciones/`, `js/temas.js` | Dibujos de la app y el que corresponde a cada categoría del Excel |
| `css/app.css` | Tamaños y colocación, sin colores ni letras |
| `database.rules.json` | Permisos de la base de datos |
| `sw.js` | Juego sin conexión. Al añadir un archivo hay que incluirlo en su lista |
| `mazos/` | Plantilla y mazos de ejemplo |
| `herramientas/librerias.mjs` | Regenera `js/vendor/` y `css/bootstrap.min.css` |

## Datos

- El Excel se lee en el navegador y no se sube. Los mazos se guardan en ese navegador.
- Solo se envían a Firebase las cartas de cada partida, 40 como máximo y sin el género.
- Las longitudes máximas están en `js/decks.js` y en `database.rules.json`: hay que cambiarlas en los dos sitios.

## Firebase

El proyecto es `gigantes-dyngos`, con Realtime Database en `europe-west1` y acceso anónimo. La configuración pública está en `js/config.js`; con `null`, la app arranca en modo de prueba.

Si se cambia `database.rules.json`, hay que publicarlo también a mano en la consola: Realtime Database > Reglas.

## Origen y licencia

Basado en [Science's Up!](https://github.com/dyn-gos/sciencesup-web), con permiso de sus autores: Pedro Álvarez Lloret, Cristina Aznarte Mellado, Rafael Navajas Pérez, Diego Nieto Lugilde, Marta Nieto Lugilde y Carlos Torrecilla Salinas.

Se distribuye con la misma licencia que Science's Up!: [Creative Commons BY-NC-ND 4.0](https://creativecommons.org/licenses/by-nc-nd/4.0/deed.es), en el archivo `LICENSE`. Se puede usar y compartir citando a sus autores, sin fines comerciales y sin publicar versiones modificadas. Como excepción, cualquier docente puede rellenar la plantilla de Excel, adaptar los mazos de ejemplo y compartir las hojas que prepare, sin fines comerciales.

Lo que sigue conserva su propia licencia. Bibliotecas incluidas: Firebase (Apache-2.0), Bootstrap, qrcode-generator y read-excel-file (MIT). Letras: Baloo 2 en los textos y Titan One como base del logo (OFL).
