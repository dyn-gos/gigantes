import * as G from './game.js';
import { createStore, createLocalStore } from './store.js';
import { firebaseConfig } from './config.js';
import { t, getLang, setLang } from './i18n.js';
import { sound } from './sound.js';
import { marca } from './marca.js';
import { tema } from './temas.js';
import { localStorage, sessionStorage } from './storage.js';
import * as D from './decks.js';
import { qrcode } from './vendor/qrcode-2.0.4.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const ROUND = { 1: 'Describir', 2: 'Sintetizar', 3: 'Replicar' };
const RULE = { 1: ['Describe con frases', 'Sin decir el nombre.'], 2: ['¡Una sola palabra!', 'Sin frases ni gestos.'], 3: ['¡Solo mímica!', 'Sin hablar: puedes tararear o hacer sonidos.'] };
const LENGTHS = { 10: 'Muy corta', 20: 'Corta', 30: 'Media', 40: 'Larga' };
const SOLO = 'solo';                                            // «código» de la partida en un solo móvil
const TOUR = 'tour';                                            // «código» de la partida de ejemplo del recorrido guiado
const COLORS = [1, 2, 3, 4].map(n => `var(--team-${n})`);       // los valores están en css/tema.css
const AWAY_MS = 21000;                                          // desconexión que permite relevar al anfitrión (las reglas piden 20 s)

let store, local, byId = new Map();                             // `byId`: personajes de la partida abierta
let code = null, room = null, unwatch = null, gone = false;     // partida abierta
let turn = null, timer = null, busy = null, drawer = null;      // turno en curso, botón que aún trabaja y menús
let tv = false, presence = null, alerted = '';                   // pantalla de clase, conexión propia y último aviso de turno
let cfg = { solo: false, led: false, duration: 30, seconds: 30, deck: '', cats: null, sizes: [2, 2], names: ['', '', '', ''] };
let joinForm = { name: localStorage.getItem('name') || '', team: '', slot: '' };
let dropped = null, pool = [];                                   // revisión de personajes: los quitados (null = cerrada) y la lista completa
let draft = null, reading = null;                               // mazo recién leído, aún sin guardar, y lectura en curso
let tour = null;                                                // recorrido guiado: función que lo cierra
let installEvent = null, wake = null, online = navigator.onLine;

/* ---------- utilidades ---------- */
// Escribe en la página. Con los avisos del servidor (`quiet`) no se toca lo que no ha cambiado: menos trabajo y sin parpadeos.
const painted = {};
let quiet = false;
function paint(sel, html) {
  if (quiet && painted[sel] === html) return false;
  $(sel).innerHTML = painted[sel] = html;
  return true;
}
const num = n => n.toLocaleString(getLang());
// Las ilustraciones acompañan al texto, que ya lo dice todo: no se leen en voz alta.
const art = (name, cls = '') => `<img src="img/ilustraciones/${name}.svg" alt=""${cls && ` class="${cls}"`}>`;
// Categoría sin dibujo propio: una ficha con su inicial. Así se distinguen unas de otras.
const topic = k => { const x = tema(k); return !x ? '' : x === 'otra' ? `<b class="initial" aria-hidden="true">${esc([...k.trim().replace(/^[^\p{L}\p{N}]+/u, '') || '?'][0].toUpperCase())}</b>` : art('tema-' + x); };
const star = '<span class="star" aria-hidden="true">★</span>';
const actions = (...b) => { if (paint('#actions', b.length ? `<div class="row g-2">${b.map(x => `<div class="col">${x}</div>`).join('')}</div>` : '')) document.documentElement.style.setProperty('--bar', $('#actions').offsetHeight + 'px'); };
const btn = (label, act, kind = 'primary', extra = '') => `<button type="button" class="btn btn-lg btn-${kind}" data-act="${act}" ${extra}>${label}</button>`;
const link = (label, href, kind = 'primary') => `<a class="btn btn-lg btn-${kind}" href="${href}">${label}</a>`;
const cleanName = (s, max = 24) => s.replace(/[^\p{L}\p{N} .,_-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
const solo = () => code === SOLO || code === TOUR;
const db = () => solo() ? local : store;
const uid = () => db()?.uid;
const now = () => (db() || local).now();
const mySlot = () => tv ? undefined : solo() ? room?.state.active : Object.entries(room?.players || {}).find(([, p]) => p.uid === uid())?.[0];
const isHost = () => solo() || room?.host === uid();
const leading = () => !solo() && !!room?.cfg.led && isHost() && !mySlot();     // modo clase: dirige sin jugar, también desde la pantalla de clase
const present = () => Object.keys(room.players || {});
const awayFor = id => { const o = room?.online?.[id]; return o?.off > 0 ? now() - o.off : 0; };
const teamName = n => room?.cfg.names?.[n - 1] || `${t('Equipo')} ${n}`;
const onColor = n => `var(--on-team-${n})`;       // texto que se lee sobre el color del equipo
const teamTag = n => `<span class="team" style="--c:${COLORS[n - 1]}">${esc(teamName(n))}</span>`;
const brand = k => marca[k][getLang()] || marca[k].es, appName = () => brand('nombre');
const fullName = s => `${s.n || ''} ${s.f}`.trim();
const person = s => `<strong class="pj">${esc(fullName(s))}</strong>`;
const slotName = k => room.players?.[k]?.name;
const everyone = () => Object.keys(room.slots).every(k => room.players?.[k]);
// Última ronda cuyo marcador ya he visto. Al entrar en una partida (o en una revancha) se parte de la ronda actual.
const seenKey = () => `seen:${code}:${room.state.game || 1}`;
const seen = v => { if (v === undefined) { v = sessionStorage.getItem(seenKey()); if (v !== null) return Number(v); v = opening() ? 0 : room.state.round; } sessionStorage.setItem(seenKey(), v); return v; };
// El código QR se calcula una vez por partida, aunque la sala se redibuje con cada alumno que entra.
let qr = {};
function qrSvg() {
  const url = shareUrl();
  if (qr.url !== url) { const q = qrcode(0, 'M'); q.addData(url); q.make(); qr = { url, svg: q.createSvgTag({ scalable: true, margin: 2 }) }; }
  return qr.svg;
}
const shareUrl = () => `${location.origin}${location.pathname}#/p/${code}`;
// Firebase solo se carga al ir a jugar en línea: la mitad de la descarga inicial y una conexión menos por cada visita. Si falla, se reintenta al hacer falta.
let connecting;
const needStore = () => connecting ||= createStore(firebaseConfig).then(s => { store = s; listenConnection(); notice(); }).catch(e => { connecting = null; throw e; });
const offline = e => { console.warn('Firebase:', e.message); online = false; notice(); };
// Las cartas llegan con su contenido. El resto del juego trabaja solo con sus números.
function unpack(r) {
  if (!G.validRoom(r)) throw new Error('partida mal formada');
  const list = Object.values(r.cards);
  byId = new Map(list.map(s => [s.id, s]));
  // Los nombres se limpian también al recibirlos: quien escribe directamente en la base de datos se salta el formulario.
  const names = r.cfg.sizes.map((_, i) => cleanName(String(r.cfg.names?.[i] ?? ''), 16)), players = Object.fromEntries(Object.entries(r.players || {}).map(([k, p]) => [k, { ...p, name: cleanName(p.name) || t('Jugador') }]));
  return { ...r, cfg: { ...r.cfg, names }, players, cards: list.map(s => s.id) };
}
const cardsOf = ids => ids.map(id => byId.get(id)).filter(Boolean);
// Mazo del que salió la partida. Solo lo tiene el navegador que la creó.
const source = () => { const s = localStorage.json('source'), deck = s?.code === code && D.getDeck(s.deck); return deck ? { cards: deck.cards, cats: s.cats } : null; };
const setSource = c => { try { localStorage.setItem('source', JSON.stringify({ code: c, deck: cfg.deck, cats: cfg.cats })); } catch { /* sin sitio: la revancha repetirá los personajes */ } };

// Un aviso que se cierra sin contestar (otro lo sustituye o se cambia de página) cuenta como un «no». Si no, los botones quedarían bloqueados esperándolo.
let dismiss = null;
function closeDialog() { const d = $('#dialog'); if (d.open) { d.close(); dismiss(); } }
function dialog(title, text, buttons = [[t('Entendido'), true, 'primary']]) {
  const d = $('#dialog');
  closeDialog();
  d.innerHTML = `<h2 class="h4">${title}</h2><div class="mb-3">${text}</div><div class="d-flex flex-wrap gap-2 justify-content-end">${buttons.map(([l, , k], i) => `<button class="btn btn-${k}" value="${i}">${l}</button>`).join('')}</div>`;
  return new Promise(res => {
    d.onclick = e => { const b = e.target.closest('button'); if (b) { d.close(); res(buttons[b.value][1]); } };
    d.oncancel = dismiss = () => res(false);
    d.showModal();
  });
}
const confirmDialog = (text, yes, kind = 'danger') => dialog(t('¿Estás seguro?'), text, [[t('No, volver'), false, 'secondary'], [yes, true, kind]]);
const full = () => dialog(t('No se ha podido guardar'), t('El navegador no tiene sitio o no permite guardar datos. Borra algún mazo o sal del modo privado.'));
const fail = e => { console.error(e); return e?.name === 'QuotaExceededError' ? full() : dialog(t('Algo ha ido mal'), t('Comprueba la conexión a internet y vuelve a intentarlo.')); };

/* ---------- cabecera ---------- */
function header() {
  const inGame = room && (mySlot() || leading());
  const tool = (id, icon, label) => `<button class="tool" data-drawer="${id}" aria-expanded="${drawer === id}" aria-label="${label}" title="${label}">${icon}</button>`;
  const y = quiet && $('#drawer')?.scrollTop, fresh = paint('#top', `<nav><a class="logo" href="#/" aria-label="${t('Inicio')}"><img src="${marca.icono}" alt="${appName()}"></a>
    ${tv && room && started() ? `<span class="tvcode">${t('Código de partida')}: <strong>${code}</strong></span>` : ''}${inGame ? tool('scores', '★', t('Puntuaciones')) : ''}${tv ? `<button class="tool" data-act="full" aria-label="${t('Pantalla completa')}" title="${t('Pantalla completa')}">⛶</button>` : ''}${inGame && isHost() ? tool('admin', '⚙', t('Administrar partida')) : ''}${tool('menu', '☰', t('Menú'))}</nav>
    ${inGame || tv && room ? roundBar() : ''}${drawer ? `<div id="shade" data-drawer="${drawer}"></div><div id="drawer">${{ menu, scores: scorePanel, admin }[drawer]()}</div>` : ''}`);
  if (fresh && y) $('#drawer').scrollTop = y;      // los avisos de otros móviles no devuelven el panel arriba
}
// Ronda en curso, siempre a la vista bajo la cabecera. `cut`: la ronda acaba de cambiar.
const roundOf = n => t('Ronda {n} de 3', { n });
const roundBar = () => started() && room.state.phase !== 'end' && !closing() ? `<div class="round-bar"><b class="ico" data-round="${room.state.round}" aria-hidden="true">${art('ronda-' + room.state.round)}</b><strong>${t(ROUND[room.state.round])}</strong><span>${roundOf(room.state.round)}</span></div>` : '';
// Aún no ha jugado nadie: la primera ronda se presenta igual que las demás.
const opening = () => room.state.round === 1 && room.state.phase === 'ready' && Object.values(room.state.last).every(n => !n);
// Cada cambio de ronda son dos pantallas en el móvil: el cierre (último turno y puntos) y el cartel de la nueva. `seen` guarda por cuál va: n - ½, cierre visto; n, cartel visto.
const closing = () => code !== TOUR && !tv && !!mySlot() && room.state.phase !== 'end' && room.state.round > 1 && seen() < room.state.round - .5;
const cut = () => opening() || room.state.phase === 'ready' && room.state.prev?.round < room.state.round;
const newRound = n => `<div class="new-round"><b class="ico" aria-hidden="true">${art('ronda-' + n)}</b><div><p>${t(n === 1 ? '¡Empezamos!' : '¡Nueva ronda!')}</p><h1>${t(RULE[n][0])}</h1><p>${t(RULE[n][1])} ${t(n === 1 ? 'Fijaos bien en los personajes: se repiten en las tres rondas.' : 'Los personajes son los mismos.')}</p></div></div>`;
// En partida el menú se reduce y las reglas se abren encima, para no salir del juego.
const menu = () => `<div class="menu">${room ? `<button data-act="help">${art('menu-reglas')}${t('Reglas')}</button>`
  : `<a href="#/rules">${art('menu-reglas')}${t('Cómo se juega')}</a><a href="#/decks">${art('menu-mazos')}${t('Mis mazos')}</a>
  <button data-act="shareApp">${art('menu-compartir')}${t('Compartir la app')}</button><a href="#/about">${art('menu-acerca')}${t('Acerca de')}</a>`}
  <div><button data-act="mute">${sound.muted ? '🔇 ' + t('Activar sonido') : '🔊 ' + t('Quitar sonido')}</button><span role="group" aria-label="${t('Idioma')}">${[['es', 'Español'], ['en', 'English']].map(([v, l]) => `<button data-act="lang" data-v="${v}" lang="${v}" aria-label="${l}" aria-pressed="${getLang() === v}">${v.toUpperCase()}</button>`).join('')}</span></div></div>`;
const scorePanel = () => `<h2 class="h5">${t('Puntuaciones')}</h2>` + Object.entries(room.state.scores).map(([k, s]) => `<div>${teamTag(k.slice(1))}: <strong>${num(G.total(s))}</strong> ${t('puntos')}</div>`).join('');
function people(manage) {
  if (room.cfg.led && !manage) return room.cfg.sizes.map((n, i) => { const names = G.allSlots(room.cfg.sizes).filter(k => G.parseSlot(k).team === i + 1).map(slotName).filter(Boolean);
    return `<p class="roster" style="--c:${COLORS[i]}">${teamTag(i + 1)} <small>(${names.length}/${n})</small><br>${names.map(esc).join(', ') || `<em>${t('Pendiente')}</em>`}</p>`; }).join('');
  return `<ul class="people">${G.allSlots(room.cfg.sizes).filter(k => !room.cfg.led || room.players?.[k]).map(k => {
    const p = room.players?.[k], s = G.parseSlot(k), away = p && awayFor(p.uid) > 0;
    return `<li><span class="dot ${p ? away ? 'away' : '' : 'off'}"></span><span>${teamTag(s.team)} · ${s.player}: ${p ? `<strong>${esc(p.name)}</strong>${p.uid === uid() ? ` (${t('tú')})` : ''}${p.uid === room.host ? ` · ${t('anfitrión')}` : ''}${away ? ` · <em>${t('sin conexión')}</em>` : ''}` : `<em>${t('Pendiente')}</em>`}</span>
      ${manage && p && p.uid !== uid() ? `<button class="btn btn-sm btn-secondary" data-act="release" data-v="${k}">${t('Liberar')}</button>` : ''}</li>`;
  }).join('')}</ul>`;
}
const started = () => solo() || room.state.started || room.state.phase !== 'ready' || !room.cfg.led && (room.state.turn > 0 || everyone());
const reviewBtn = () => leading() && !started() ? `<button type="button" class="btn btn-outline-primary" data-act="review">🔎 ${t('Ver personajes')}</button>` : '';
const tvLink = () => !room.cfg.led || tv ? '' : `<a class="btn btn-outline-primary" target="_blank" rel="noopener" href="#/tv/${code}">📺 ${t('Pantalla de clase')}</a>`;
const admin = () => solo() ? `<p>${t('Partida en un solo móvil')}</p><button class="btn btn-danger" data-act="close">${t('Terminar partida')}</button>` : `<p class="mb-1">${t('Código de partida')}: <strong>${code}</strong></p>${people(true)}
  <p class="alert alert-info mt-2 py-2">${t('Libera a un jugador si cierra la partida o cambia de móvil: podrá volver a entrar con el mismo código.')}</p>
  ${started() && room.state.phase !== 'end' ? `<p class="mb-1">${t('Pasa el turno si quien debe jugar no responde. Los aciertos de ese turno no se cuentan.')}</p><button class="btn btn-warning" data-act="skip">${t('Pasar turno')}</button>` : ''}
  ${tv ? reviewBtn() : ''} ${tvLink()} <button class="btn btn-danger" data-act="close">${t('Terminar partida')}</button>`;
let noticeHtml = null;
function notice() {
  let html = !online && !solo() ? `<div class="off">${t(room ? 'Sin conexión. La partida continuará cuando vuelvas a tener internet.' : 'Sin conexión. Mientras tanto podéis jugar con un solo móvil.')}</div>` : '';
  if (!firebaseConfig && !solo()) html += `<div>${t('Modo de prueba: la partida solo se comparte entre pestañas de este navegador.')}</div>`;
  if (online && room && !solo() && (mySlot() || leading()) && room.state.phase !== 'end') {
    const act = room.players?.[room.state.active], waitingFor = started() && act && act.uid !== uid() && awayFor(act.uid) > AWAY_MS;
    if (!isHost() && awayFor(room.host) > AWAY_MS) html += `<div>${t('El anfitrión se ha desconectado.')} <button class="btn btn-sm btn-primary" data-act="claim">${t('Tomar el relevo')}</button></div>`;
    else if (isHost() && waitingFor) html += `<div>${t('{name} está sin conexión y le toca jugar.', { name: esc(act.name) })} <button class="btn btn-sm btn-warning" data-act="skip">${t('Pasar turno')}</button></div>`;
  }
  if (html !== noticeHtml) $('#notice').innerHTML = noticeHtml = html;
}
// Cuenta atrás de quien mira y avisos de desconexión, que dependen del reloj y no de un cambio en la partida.
setInterval(() => {
  if (room) notice();
  const el = $('#left'), live = liveTurn();
  if (!el || !live) return;
  const ms = Math.max(0, live.ends - now());
  el.textContent = ms ? Math.ceil(ms / 1000) : t('¡Tiempo!'); el.classList.toggle('done', !ms);
  paintBar(ms);
}, 250);

/* ---------- pantallas fuera de la partida ---------- */
const view = html => paint('#app', html);
function home() {
  const ios = /iphone|ipad/i.test(navigator.userAgent) && !navigator.standalone;
  // Firefox no avisa a la web de que se puede instalar, así que no hay botón posible: se explica cómo hacerlo.
  const firefox = /firefox\//i.test(navigator.userAgent) && !matchMedia('(display-mode: standalone)').matches;
  view(`${localStorage.getItem('tour') || localStorage.getItem('last') || location.hash === '#/tutorial' ? '' : `<div id="first" role="region" aria-label="Tutorial"><p><strong>${t('¿Es tu primera vez?')}</strong> ${t('Te enseñamos cómo funciona en un minuto.')}</p><div class="d-flex gap-2 justify-content-end"><button type="button" class="btn btn-light" data-act="noTour">${t('No, gracias')}</button><a class="btn btn-primary" href="#/tutorial">${t('Ver cómo funciona')}</a></div></div>`}<div class="panel text-center"><h1 class="brand"><img src="${brand('logo')}" class="img-fluid" alt="${appName()}" width="430"></h1>
    <p class="h4 mb-1">${brand('lema')}</p><p class="text-secondary">${brand('linea')}</p>
    <p class="mt-3 mb-1">${t('Por equipos, consigue que los tuyos adivinen a los personajes del mazo: primero con frases, luego con una sola palabra y al final con mímica.')}</p><p><a href="#/rules">${t('Cómo se juega')}</a> · <a href="#/decks">${t('Mis mazos')}</a></p><p class="mt-3 mb-0"><a href="https://dyn-gos.github.io/" target="_blank" rel="noopener">${t('Un juego de Dyngos')}</a> · <a href="#/privacy">${t('Privacidad')}</a></p></div>
    <div id="resume"></div>
    ${installEvent ? `<div class="text-center mt-3"><button class="btn btn-outline-secondary" data-act="install">📲 ${t('Instalar en el móvil')}</button></div>` : ''}
    ${ios ? `<p class="text-center text-secondary mt-3">📲 ${t('En iPhone o iPad: pulsa el botón Compartir de Safari y elige «Añadir a pantalla de inicio».')}</p>` : ''}
    ${firefox ? `<p class="text-center text-secondary mt-3">📲 ${/android/i.test(navigator.userAgent) ? t('En Firefox: abre el menú ⋮ y elige «Instalar» o «Añadir a pantalla de inicio».') : t('Para instalar el juego en el ordenador, abre esta página en Chrome o Edge.')}</p>` : ''}`);
  actions(link(t('Unirme a una partida'), '#/join'), link(t('Crear una partida'), '#/create'));
  resume();
}
// Aviso de partida a medias en la portada. Si es en línea, aparece cuando Firebase está listo.
function resume() {
  const last = localStorage.getItem('last'), from = last === SOLO ? local : store;
  if (!last || !$('#resume')) return;
  if (!from) { needStore().then(resume, offline); return; }
  from.get(last).then(r => {
    if (!r || last !== SOLO && !(r.cfg.led && r.host === store.uid) && !Object.values(r.players || {}).some(p => p.uid === store.uid)) return localStorage.removeItem('last');
    if ($('#resume')) $('#resume').innerHTML = `<div class="alert alert-success mt-3 d-flex flex-wrap gap-2 align-items-center justify-content-between">${t('Tienes una partida a medias.')} <a class="btn btn-success" href="#/p/${last}">${t('Volver a la partida')}</a></div>`;
  }).catch(() => {});
}
const pick = (type, name, value, img, label, on) => `<div class="pick"><input type="${type}" name="${name}" id="${name}${value}" value="${value}" ${on ? 'checked' : ''}><label for="${name}${value}">${art(img)}${label}</label></div>`;
const pickText = (type, name, value, big, label, on) => `<div class="pick"><input type="${type}" name="${name}" id="${name}${value}" value="${value}" ${on ? 'checked' : ''}><label for="${name}${value}"><span class="ico">${big}</span>${label}</label></div>`;
function deckPicker() {
  const list = D.allDecks();
  if (!list.length) return `<p>${t('Aún no tienes ningún mazo. Carga un Excel con tus personajes o prueba uno de ejemplo.')}</p><a class="btn btn-outline-primary" href="#/decks">${t('Ir a Mis mazos')}</a>`;
  const deck = list.find(d => d.id === cfg.deck) || list[0], cats = D.categories(deck.cards);
  if (cfg.deck !== deck.id) { cfg.deck = deck.id; cfg.cats = null; }
  return `<label class="d-block text-center" for="deck">${t('Mazo')}</label><select class="form-select mb-3" id="deck">${list.map(d => `<option value="${d.id}" ${d === deck ? 'selected' : ''}>${esc(d.title)} (${d.cards.length})</option>`).join('')}</select>
    ${cats.length > 1 ? `<div class="text-center">${t('Categorías')}</div><fieldset class="picks cats">${cats.map((c, i) => `<div class="pick"><input type="checkbox" name="cats" id="cat${i}" value="${esc(c)}" ${!cfg.cats || cfg.cats.includes(c) ? 'checked' : ''}><label for="cat${i}">${topic(c)}${c ? esc(c) : t('Sin categoría')}</label></div>`).join('')}</fieldset>` : ''}
    <p class="text-center mb-0"><a href="#/decks">${t('Ir a Mis mazos')}</a></p>`;
}
const deckCards = () => D.getDeck(cfg.deck)?.cards || [];
const available = () => G.candidates(deckCards(), cfg).length;
function create() {
  const sel = (id, v) => `<select class="form-select" id="${id}" data-cfg>${[2, 3, 4].map(n => `<option ${n === v ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
  view(`<div class="panel"><h1>${t('Configurar partida')}</h1><hr><form id="cfg"><fieldset class="picks wide">${pick('radio', 'solo', 0, 'modo-cada', t('Cada uno con su móvil'), !cfg.solo && !cfg.led)}${pick('radio', 'solo', 1, 'modo-uno', t('Un solo móvil que se va pasando'), cfg.solo)}${pick('radio', 'solo', 2, 'modo-clase', t('Modo clase: dirijo sin jugar'), cfg.led)}</fieldset>${cfg.led ? `<p class="alert alert-info">${t('Cada alumno entra con su móvil y elige equipo. Tú das la salida, pasas turnos y proyectas el marcador. Caben {n} alumnos por equipo.', { n: G.CLASS_TEAM })}</p>` : ''}<div class="row g-3">
    <div class="col-md-6"><div class="card h-100"><div class="card-header">${t('General')}</div><div class="card-body">
      <div class="text-center">${t('Cartas de la partida')}</div>
      <fieldset class="picks">${Object.entries(LENGTHS).map(([v, l]) => pick('radio', 'duration', v, 'cartas-' + v, `<strong>${v}</strong><br>${t(l)}`, cfg.duration == v)).join('')}</fieldset>
      <div class="text-center">${t('Segundos por turno')}</div>
      <fieldset class="picks">${[30, 45, 60].map(v => pickText('radio', 'seconds', v, v, `<span class="visually-hidden">${t('segundos')}</span>`, cfg.seconds === v)).join('')}</fieldset>
      <label class="d-block text-center" for="teams">${t('Número de equipos')}</label>${sel('teams', cfg.sizes.length)}
      <div class="text-center mt-3">${t(cfg.solo || cfg.led ? 'Nombre de los equipos' : 'Nombre y número de jugadores')}</div>
      ${cfg.sizes.map((n, i) => `<div class="d-flex align-items-center gap-2 mb-1"><span class="swatch" style="--c:${COLORS[i]}"></span><input class="form-control" id="team${i}" maxlength="16" autocomplete="off" placeholder="${t('Equipo')} ${i + 1}" aria-label="${t('Nombre del equipo')} ${i + 1}" value="${esc(cfg.names[i])}">${cfg.solo || cfg.led ? '' : `<label class="visually-hidden" for="size${i}">${t('Número de jugadores')} ${i + 1}</label><div>${sel('size' + i, n)}</div>`}</div>`).join('')}
    </div></div></div>
    <div class="col-md-6"><div class="card h-100"><div class="card-header">${t('Mazo')}</div><div class="card-body">${deckPicker()}
      <div id="few"></div>
    </div></div></div></div></form></div>`);
  few();
  actions(link(t('Volver'), '#/', 'secondary'), btn(t('Continuar'), 'toConfirm', 'success'));
}
// Con todas las categorías marcadas (o sin categorías) no hay filtro.
function readDeckCfg(f) {
  const deck = $('#deck')?.value || '', on = f.getAll('cats'), all = document.querySelectorAll('[name=cats]').length;
  return { deck, cats: deck !== cfg.deck || on.length === all ? null : on };
}
function readCfg() {
  const f = new FormData($('#cfg')), teams = +$('#teams').value;
  cfg = { solo: f.get('solo') === '1', led: f.get('solo') === '2', duration: +f.get('duration'), seconds: +f.get('seconds'), ...readDeckCfg(f),
    sizes: Array.from({ length: teams }, (_, i) => +($('#size' + i)?.value || cfg.sizes[i] || 2)),
    names: cfg.names.map((v, i) => $('#team' + i) ? cleanName($('#team' + i).value, 16) : v) };
}
function few() {
  const n = available();
  $('#few').innerHTML = cfg.deck && n < cfg.duration ? `<p class="alert alert-warning mt-3 mb-0">${n < G.MIN_CARDS ? t('Con estas categorías solo hay {n} personajes. Hacen falta al menos {min}.', { n, min: G.MIN_CARDS }) : t('Con esta configuración solo hay {n} personajes: se jugará con todos.', { n })}</p>` : '';
}
function confirm() {
  const row = (a, b) => `<div class="row py-1"><div class="col-5 text-end fw-bold">${a}</div><div class="col-7">${b}</div></div>`;
  view(`<div class="panel"><h1>${t('Confirmar configuración')}</h1><hr>
    ${row(t('Duración'), `${t(LENGTHS[cfg.duration])} (${Math.min(cfg.duration, available())} ${t('cartas')})`)}
    ${row(t('Tiempo por turno'), `${cfg.seconds} ${t('segundos')}`)}
    ${row(t('Equipos'), cfg.sizes.map((n, i) => `<span class="team" style="--c:${COLORS[i]}">${esc(cfg.names[i] || `${t('Equipo')} ${i + 1}`)}</span>${cfg.solo || cfg.led ? '' : `: ${n}`}`).join('<br>') + (cfg.solo ? '' : cfg.led ? `<br>${t('Hasta {n} jugadores', { n: cfg.sizes.length * G.CLASS_TEAM })}` : `<br>${t('Total')}: ${cfg.sizes.reduce((a, b) => a + b)} ${t('jugadores')}`))}
    ${row(t('Mazo'), esc(D.getDeck(cfg.deck).title))}${cfg.cats ? row(t('Categorías'), cfg.cats.map(c => c ? esc(c) : t('Sin categoría')).join('<br>')) : ''}
    <hr>${cfg.led ? `<p class="mb-0">${t('Tú diriges la partida desde este dispositivo y no ocupas puesto. No cierres esta página: solo desde aquí se puede dirigir.')}</p></div>` : cfg.solo ? `<p class="mb-0">${t('El móvil se pasa a quien vaya a describir en cada turno. El equipo que empieza se elige al azar.')}</p></div>` : `<label class="fw-bold" for="name">${t('Tu apodo')}</label><input class="form-control form-control-lg" id="name" maxlength="24" autocomplete="nickname" value="${esc(joinForm.name)}">
    <p class="text-secondary mt-1 mb-3">${t('Usa un apodo, no tu nombre completo: lo verán todos los que tengan el código.')} <a href="#/privacy">${t('Privacidad')}</a></p><p class="text-secondary mb-0">${t('Juegas en el primer equipo. El equipo que empieza se elige al azar.')}</p></div>`}`);
  actions(link(t('Volver'), '#/create', 'secondary'), btn(t(cfg.solo ? 'Empezar' : 'Crear partida'), 'createRoom', 'success'));
}
function join(error) {
  view(`${error ? `<div class="alert alert-danger" role="alert">${error}</div>` : ''}<div class="panel"><h1>${t('Entrar a una partida')}</h1><hr>
    <label for="code">${t('Introduce el código de partida')} <span class="text-secondary">${t('(6 cifras)')}</span></label>
    <input class="form-control form-control-lg text-center code" id="code" inputmode="numeric" maxlength="6" autocomplete="off">
    <p class="text-center mt-4 mb-0"><button type="button" class="btn btn-outline-primary" data-act="enterTv">📺 ${t('Abrir como pantalla de clase')}</button><br><small class="text-secondary">${t('Para proyectar el marcador y el tiempo de una partida en modo clase.')}</small></p></div>`);
  actions(link(t('Volver'), '#/', 'secondary'), btn(t('Entrar'), 'enter', 'success'));
}
function howTo() {
  const step = (img, text) => `<div class="rules-step">${art(img)}<p class="mb-0">${t(text)}</p></div>`;
  return `${step('equipos', '1. Cread varios equipos. Cada equipo debe tener al menos dos jugadores.')}
    ${step('describir', '2. Por turnos, un integrante de cada equipo describe al personaje que se muestra en una carta en su dispositivo. El resto de su equipo tiene que adivinar quién es.')}
    ${step('girar', '3. Si el jugador no conoce al personaje, puede darle la vuelta a la carta (pulsando sobre ella) para obtener algunas pistas.')}
    ${step('turno', '4. Mientras dura el tiempo (30, 45 o 60 segundos), el jugador intenta que su equipo acierte el mayor número posible de personajes. Al final de ese tiempo, el turno pasa a un jugador del equipo contrario.')}
    ${step('puntos', '5. Cada equipo suma un punto por cada personaje que haya acertado. Si el jugador consulta la pista, el acierto vale medio punto, salvo en la primera ronda, donde la pista es gratis.')}
    ${step('falta', '6. Si se dice el nombre del personaje o se habla en la ronda de mímica, pulsad «Falta»: la carta vuelve al mazo sin puntuar.')}
    <div class="rules-step"><p>${t('Todos los equipos juegan con los mismos personajes, que se repiten a lo largo de tres rondas. Cada ronda tiene unas reglas ligeramente diferentes:')}</p>
    ${[1, 2, 3].map(r => `<div class="rules-round">${art('ronda-' + r)}<div><h2 class="h4">${t('Ronda')} ${r}. ${t(ROUND[r])}</h2><ul>${HOW[r].map(x => `<li>${t(x)}</li>`).join('')}</ul></div></div>`).join('')}</div>`;
}
function rules() {
  view(`<div class="panel"><h1>${t('¿Cómo se juega a {app}?', { app: appName() })}</h1>${howTo()}<p class="text-center mt-3 mb-0"><a class="btn btn-outline-primary" href="#/tutorial">▶ ${t('Ver cómo funciona, paso a paso')}</a></p></div>`);
  actions(link(t('¡Entendido! Empezar a jugar…'), '#/'));
}
// Recorrido guiado: usa las pantallas de verdad con una partida de ejemplo que no se guarda ni sale del móvil. El tiempo está parado.
const example5 = () => {
  const en = getLang() === 'en';
  return [['Marie', 'Curie', 'Investigó la radiactividad y descubrió el polonio y el radio', 'She studied radioactivity and discovered polonium and radium', 1867, 1934], ['Miguel de', 'Cervantes', 'Escribió «Don Quijote de la Mancha»', 'He wrote “Don Quixote”', 1547, 1616],
    ['Isaac', 'Newton', 'Formuló la ley de la gravitación universal', 'He formulated the law of universal gravitation', 1643, 1727], ['Frida', 'Kahlo', 'Pintó autorretratos llenos de símbolos mexicanos', 'She painted self-portraits full of Mexican symbols', 1907, 1954], ['Charles', 'Darwin', 'Explicó la evolución por selección natural', 'He explained evolution by natural selection', 1809, 1882]]
    .map(([n, f, es, e, b, d], i) => ({ id: i + 1, n, f, a: en ? e : es, b, d }));
};
const CARDS = [1, 2, 3, 4, 5];
function example(state = {}, cards = CARDS) {
  code = TOUR; byId = new Map(example5().map(s => [s.id, s]));
  room = { cfg: { sizes: [1, 1], seconds: 30 }, players: { '1_1': { uid: SOLO, name: '-' }, '2_1': { uid: SOLO, name: '-' } }, cards, state: { ...G.newState([1, 1]), ...state } };
  turn = null; header(); notice();
}
const freeze = () => { turn.endsAt = now() + 22000; };
function card(clue, hits = 0) {
  example({ phase: 'playing' });
  turn = new G.Turn({ ...G.Turn.start(room, now()), deck: [...CARDS] }); freeze();
  for (let i = 0; i < hits; i++) turn.guessed();
  play();
  if (clue) acts.clue(0, $('.flip'));
}
const outside = f => { code = room = turn = null; header(); notice(); f(); };
const STEPS = [
  { show: () => outside(home), at: ['#actions'], text: () => t('Una persona <strong>crea la partida</strong> y las demás <strong>se unen</strong> con un código o un QR.') },
  { show: () => outside(create), at: ['label[for=solo0]', 'label[for=solo1]'], text: () => t('Podéis jugar <strong>cada uno con su móvil</strong> o pasaros <strong>un solo móvil</strong>. Debajo se eligen los equipos, el tiempo y el mazo.') },
  { show: () => card(), at: ['.flip'], text: () => t('En tu turno te salen cartas como esta. <strong>Describe al personaje sin decir su nombre</strong> para que tu equipo lo adivine.') },
  { show: () => card(), at: ['.flip'], tap: '.flip', pause: 900, text: () => t('¿No sabes quién es? <strong>Pulsa la carta</strong> para ver una pista.') },
  { show: () => card(true), at: ['.flip'], text: () => t('En la primera ronda la pista es gratis. En las otras dos, una carta con pista vale <strong>medio punto</strong>.') },
  { show: () => card(), at: ['.clock'], text: () => t('Aquí ves el <strong>tiempo que te queda</strong>. Ahora está parado, pero en la partida corre.') },
  { show: () => card(), at: ['[data-act=guessed]'], tap: '[data-act=guessed]', before: freeze, pause: 700, text: () => t('¿Lo han adivinado? <strong>Pulsa «¡Acertada!»</strong>: sumas un punto y sale otra carta.') },
  { show: () => card(false, 1), at: ['[data-act=foul]', '[data-act=pass]'], text: () => t('<strong>«¡Pasar!»</strong> cambia de carta; en la primera ronda, solo una vez por turno. <strong>«Falta»</strong> es para cuando se dice el nombre: la carta vuelve al mazo sin puntuar.') },
  { show: () => { example({ round: 2, turn: 4, scores: { t1: { r1: 3, r2: 0, r3: 0 }, t2: { r1: 2, r2: 0, r3: 0 } } }); startRound(); }, at: ['.new-round'], text: () => t('Al acertar todas las cartas cambia la ronda, <strong>con los mismos personajes</strong>: primero con frases, luego con una sola palabra y al final con mímica.') },
  { show: () => { example({ round: 3, turn: 9, phase: 'end', scores: { t1: { r1: 3, r2: 2, r3: 3 }, t2: { r1: 2, r2: 3, r3: 2 } } }); scoreboard(true); }, at: ['.podium'], text: () => t('<strong>Gana quien suma más puntos</strong> entre las tres rondas. ¡Ya sabéis jugar!') }
];
async function tutorial() {
  const { startTour } = await import('./tour.js');
  if (location.hash !== '#/tutorial') return;
  tour?.();
  tour = startTour(STEPS, { count: (n, total) => t('Paso {n} de {total}', { n, total }), skip: t('Saltar'), back: t('Atrás'), next: t('Siguiente'), end: t('Empezar a jugar') }, () => { localStorage.setItem('tour', '1'); go('#/'); });
}
/* ---------- mazos ---------- */
const EXAMPLES = [['mazos/Mazo-ejemplo-ciencias.xlsx', 'Ejemplo de ciencias'], ['mazos/Mazo-ejemplo-letras.xlsx', 'Ejemplo de letras']];
const FILE_ERROR = {
  notExcel: () => t('El archivo no es un Excel válido. Ábrelo en tu hoja de cálculo y guárdalo como .xlsx.'),
  tooBig: () => t('El archivo pesa más de 2 MB. Quita imágenes u hojas que no hagan falta.'),
  tooHeavy: () => t('El archivo tiene demasiados datos o celdas muy alejadas. Copia los personajes en la plantilla y vuelve a intentarlo.'),
  noSheet: () => t('No hay ninguna hoja llamada «Personajes». Usa la plantilla para no cambiar los nombres.'),
  noColumn: v => t('En la hoja «Personajes» falta esta columna obligatoria: {name}.', v)
};
const PROBLEM = {
  empty: v => t('falta {column}.', v),
  long: v => t('{column} tiene {n} caracteres y el máximo es {max}.', v),
  repeated: v => t('ya está en la fila {other}.', v),
  year: v => t('{column} no es un año válido. Se jugará sin esa fecha.', v),
  dates: () => t('la muerte es anterior al nacimiento. Se jugará sin fechas.'),
  gender: () => t('Género tiene que ser Mujer, Hombre u Otro. Se deja en blanco.'),
  spoiler: () => t('la aportación contiene parte del nombre y descubre la respuesta.'),
  tooMany: v => t('El archivo tiene más de {n} personajes: solo se han leído los {n} primeros.', v),
  women: () => t('Las mujeres son menos de una cuarta parte del mazo. Es solo un aviso.')
};
const problems = (title, list) => list.length ? `<details class="letter" open><summary>${title} (${list.length})</summary><ul class="problems">${list.map(p => `<li>${p.row ? `<strong>${t('Fila {n}', { n: p.row })}${p.name ? ` · ${esc(p.name)}` : ''}:</strong> ` : ''}${esc(PROBLEM[p.code](p.vars))}</li>`).join('')}</ul></details>` : '';
const life = s => s.b === undefined && s.d === undefined ? '' : `${s.b === undefined ? '?' : year(s.b)}–${s.d === '*' ? '' : s.d === undefined ? '?' : year(s.d)}`;
const facts = s => [life(s), s.p, s.r].filter(Boolean).map(esc).join(' · ');
const { compare } = new Intl.Collator('es');
const sorted = list => [...list].sort((a, b) => compare(a.f, b.f) || compare(a.n || '', b.n || ''));
const deckList = cards => `<ul class="cards-review">${sorted(cards).map(s => `<li><div>${person(s)} <small class="text-secondary">${esc(s.k || '')}</small><br><small>${esc(s.a)}</small>${facts(s) ? `<br><small class="text-secondary">${facts(s)}</small>` : ''}</div></li>`).join('')}</ul>`;
function decks(error) {
  if (draft) return deckDraft();
  const list = D.allDecks();
  view(`${error ? `<div class="alert alert-danger" role="alert">${esc(error)}</div>` : ''}<div class="panel"><h1>${t('Mis mazos')}</h1><hr>
    <p>${t('Un mazo es un Excel con los personajes que quieras. Se lee y se guarda solo en este navegador: no se sube a ningún sitio.')}</p>
    <ol><li><a href="mazos/Plantilla-personajes.xlsx" download>${t('Descarga la plantilla')}</a>.</li><li>${t('Escribe un personaje por fila en la hoja «Personajes». Solo son obligatorios los apellidos y la aportación.')}</li><li>${t('Carga aquí el archivo.')}</li></ol>
    <p class="alert alert-info">${t('Usa solo personajes públicos: no incluyas datos de tu alumnado.')}</p>
    <input type="file" id="xlsx" class="visually-hidden" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"><label class="btn btn-lg btn-success w-100" for="xlsx">${t('Cargar un Excel')}</label>
    <h2 class="h5 mt-4">${t('Mazos guardados')}</h2>
    ${list.length ? `<ul class="cards-review">${list.map(d => `<li><div><strong>${esc(d.title)}</strong><br><small class="text-secondary">${d.cards.length} ${t('personajes')}</small></div><a class="btn btn-sm btn-outline-primary" href="#/deck/${d.id}">${t('Ver')}</a><button type="button" class="btn btn-sm btn-outline-danger" data-act="deleteDeck" data-v="${d.id}">${t('Borrar')}</button></li>`).join('')}</ul>` : `<p class="text-secondary">${t('Todavía no hay ninguno.')}</p>`}
    <h2 class="h5 mt-4">${t('Mazos de ejemplo')}</h2><p class="text-secondary">${t('Para probar el juego. Sus datos aún no se han contrastado.')}</p>
    <div class="d-flex flex-wrap gap-2">${EXAMPLES.map(([f, l], i) => `<button type="button" class="btn btn-outline-primary" data-act="example" data-v="${i}">${t(l)}</button>`).join('')}</div></div>`);
  actions(link(t('Volver'), '#/', 'secondary'), link(t('Crear una partida'), '#/create'));
}
// Resultado de la lectura: se guarda solo si quien lo carga está de acuerdo.
function deckDraft() {
  const { title, cards, errors, warnings } = draft, ok = cards.length >= D.MIN_DECK;
  view(`<div class="panel"><h1>${t('Revisar el mazo')}</h1><hr>
    <label class="fw-bold" for="deckTitle">${t('Título del mazo')}</label><input class="form-control form-control-lg mb-3" id="deckTitle" maxlength="${D.TITLE_MAX}" autocomplete="off" value="${esc(title)}">
    <p class="alert ${ok ? 'alert-success' : 'alert-danger'}">${t('Personajes válidos')}: <strong>${cards.length}</strong>. ${ok ? '' : t('Hacen falta al menos {n} para jugar.', { n: D.MIN_DECK })}</p>
    ${problems(t('Filas descartadas'), errors)}${problems(t('Avisos'), warnings)}
    ${cards.length ? `<details class="letter mt-3"><summary>${t('Ver personajes')} (${cards.length})</summary>${deckList(cards)}</details>` : ''}</div>`);
  actions(btn(t('Cancelar'), 'dropDraft', 'secondary'), btn(t('Guardar mazo'), 'saveDraft', 'success', ok ? '' : 'disabled'));
}
function deckView() {
  const deck = D.getDeck(location.hash.split('/')[2]);
  if (!deck) return go('#/decks');
  view(`<div class="panel"><h1>${esc(deck.title)}</h1><hr><p>${deck.cards.length} ${t('personajes')}</p>${deckList(deck.cards)}</div>`);
  actions(link(t('Volver'), '#/decks', 'secondary'), btn(t('Jugar con este mazo'), 'playDeck', 'success', `data-v="${deck.id}"`));
}
// `file`: el archivo o la promesa de tenerlo. Al cambiar de página o cargar otro, se interrumpe.
async function importDeck(file) {
  reading?.abort(); reading = new AbortController();
  const { signal } = reading;
  loadingView();
  try {
    const read = await D.importFile(await file, signal);
    if (signal.aborted) return;
    draft = read; decks();
  } catch (e) {
    if (signal.aborted) return;
    if (!(e instanceof D.DeckError)) { decks(); throw e; }
    decks(FILE_ERROR[e.code](e.vars));
  }
  scrollTo(0, 0);
}
function about() {
  view(`<div class="panel"><h1>${t('Acerca de')}</h1><hr>
    <p>${t('{app} es un juego de DyNGoS para aprender la historia del conocimiento a través de sus personajes. Cada docente juega con los suyos.', { app: appName() })}</p>
    <h2 class="h5">Dynamic Network for Gamification of Science (DyNGoS)</h2>
    <p>${t('DyNGoS somos un grupo de investigadores y docentes de distintos campos de la ciencia interesados en el desarrollo y uso de la ludificación y la gamificación para promover, motivar y enseñar ciencia.')}</p>
    <h2 class="h5">${t('Origen')}</h2><p>${t('Está basado en Science\'s Up!, con permiso de sus autores:')} Pedro Álvarez Lloret, Cristina Aznarte Mellado, Rafael Navajas Pérez, Diego Nieto Lugilde, Marta Nieto Lugilde, Carlos Torrecilla Salinas.</p>
    <h2 class="h5">${t('Licencia')}</h2><p><a href="https://creativecommons.org/licenses/by-nc-nd/4.0/deed.${getLang()}" target="_blank" rel="noopener">Creative Commons BY-NC-ND 4.0</a>. ${t('El juego se puede usar y compartir citando a sus autores, sin fines comerciales y sin publicar versiones modificadas.')} ${t('Con los mazos tienes más libertad: puedes rellenar la plantilla de Excel, adaptar los de ejemplo y compartir las hojas que prepares, sin fines comerciales.')}</p>
    <p class="text-center mt-4 mb-0"><a href="#/privacy">${t('Privacidad')}</a></p></div>`);
  actions(link(t('Volver al inicio'), '#/'));
}

function privacy() {
  const p = k => `<p>${t(k)}</p>`;
  view(`<div class="panel"><h1>${t('Privacidad')}</h1><hr>
    ${p('El juego no pide registro ni correo, no tiene publicidad ni usa herramientas de seguimiento.')}
    <h2 class="h5">${t('Qué se guarda en una partida')}</h2>${p('El apodo que escribes, un identificador anónimo de tu dispositivo, si estás conectado, el contenido de las cartas de esa partida y la marcha del juego (equipos y puntos). Lo pueden ver quienes tengan el código de la partida.')}
    <h2 class="h5">${t('Dónde y cuánto tiempo')}</h2>${p('Las partidas se guardan en Firebase, un servicio de Google, en una base de datos situada en Bélgica. Se borran cuando el anfitrión termina la partida o, si no lo hace, al crearse otra partida pasadas 12 horas. Si jugáis con un solo móvil, la partida no sale de él.')}
    <h2 class="h5">${t('En tu dispositivo')}</h2>${p('El navegador recuerda el idioma, el sonido, tu apodo, tus mazos, la última partida y el identificador anónimo. El Excel que cargas no se sube: solo se envían las cartas de cada partida. Puedes borrarlo todo desde los ajustes del navegador.')}
    <h2 class="h5">${t('Otros servicios')}</h2>${p('Como en cualquier web, GitHub (donde se aloja la página) y Google (Firebase) reciben la dirección IP de quien se conecta y la tratan según sus propias políticas.')}
    <h2 class="h5">${t('Uso en clase')}</h2>${p('Recomendamos que el alumnado use apodos que no permitan identificarlo y que los mazos no incluyan datos personales de nadie de la clase.')}</div>`);
  actions(link(t('Volver al inicio'), '#/'));
}

/* ---------- partida ---------- */
function openRoom(c, asTv = false) {
  if (code === c && unwatch && tv === asTv) return game();
  closeRoom();
  code = c; tv = asTv;
  document.body.classList.toggle('tv', tv);
  view(`<p class="text-center mt-5">${t('Cargando…')}</p>`); actions();
  let first = true;
  unwatch = db().watch(c, r => {
    if (code !== c) return;
    if (!r) {
      if (first) {
        closeRoom();
        if (c === SOLO) return go('#/');
        history.replaceState(null, '', '#/join'); header(); join(t('El código introducido no existe, por favor introduce un código correcto.')); return;
      }
      gone = true; stopTurn();
      if (room?.state.phase !== 'end') endedByHost();          // el marcador final se conserva aunque se borre la partida
      return;
    }
    if (tv && !r.cfg?.led) { closeRoom(); history.replaceState(null, '', '#/join'); header(); return join(t('La pantalla de clase solo funciona con partidas creadas en modo clase.')); }
    try {
      const wasIn = room && mySlot();
      room = unpack(r);
      const me = mySlot(), lead = leading();
      if ((me || lead) && r.state.phase !== 'end' && localStorage.getItem('last') !== c) localStorage.setItem('last', c);
      if (me && !wasIn) { seen(); restoreTurn(); }
      if ((me || lead || tv) && !wake) keepAwake();
      trackPresence(me);
      if (wasIn && !me) stopTurn();
      // Mientras juego no se redibuja la tarjeta con cada aviso, salvo que el turno haya cambiado.
      if (turn && turn.turn !== r.state.turn) stopTurn();
      notice();
      quiet = !first; first = false;
      if (turn) header(); else game();
      if (isHost() && !solo()) freeRepeated();
    } catch (e) { console.error(e); quiet = false; damaged(r); } finally { quiet = false; }
  });
}
// Si los datos no se pueden dibujar, se dice y se deja salir; si luego llega un dato correcto, la partida continúa.
function damaged(r) {
  stopTurn(false); room = null; if (drawer !== 'menu') drawer = null; header(); notice();      // los demás paneles necesitan la partida
  view(`<div class="panel text-center"><h1>${t('La partida tiene datos dañados')}</h1><hr><p>${t('Alguien ha enviado datos que el juego no entiende. Quien dirige puede terminarla y crear otra.')}</p></div>`);
  actions(link(t('Volver al inicio'), '#/', 'secondary'), ...r?.host === uid() || solo() ? [btn(t('Terminar partida'), 'finish', 'success')] : []);
}
// Un móvil, un puesto: si alguien ocupa varios saltándose la pantalla, el del anfitrión libera los que sobran.
let freeing = false;                                             // cada puesto liberado avisa y vuelve a entrar aquí: sin esto, se repiten las escrituras
function freeRepeated() {
  if (freeing) return;
  freeing = true;
  const seated = new Set();
  for (const [k, p] of Object.entries(room.players)) if (seated.has(p.uid)) store.release(code, k).catch(() => {}); else seated.add(p.uid);
  freeing = false;
}
function trackPresence(slot) {
  if (presence?.slot === slot || solo() && slot) return;
  const old = presence; presence = null; old?.stop();          // primero se olvida: al avisar, `watch` puede volver a entrar aquí
  presence = slot ? { slot, stop: store.presence(code, slot) } : null;
}
function closeRoom() {
  unwatch?.(); unwatch = null; stopTurn(false); trackPresence();
  room = null; code = null; gone = false; tv = false; dropped = null; document.body.classList.remove('tv'); document.title = appName();
  if (drawer !== 'menu') drawer = null;
  letSleep();
}
function endedByHost() {
  localStorage.removeItem('last');
  view(`<div class="panel"><h1>${t('Parece que el administrador ha eliminado la partida')}</h1></div>`);
  actions(link(t('Volver al inicio'), '#/')); room = null; drawer = null; header(); notice();
}
const liveTurn = () => room?.live && room.state.phase === 'playing' && room.live.turn === room.state.turn ? room.live : null;
// Aviso de que me toca: sonido, vibración (si el móvil la admite) y título de la pestaña. Una vez por turno.
function alertTurn(mine) {
  document.title = mine ? `▶ ${t('¡Tu turno!')}` : appName();
  const key = `${code}:${room.state.turn}`;
  if (!mine || solo() || alerted === key) return;
  alerted = key; sound.turn(); navigator.vibrate?.([200, 100, 200]);
}
function game() {
  if (!room) return;
  header();
  if (dropped && leading() && !started()) return review();
  dropped = null;
  if (tv) return tvScreen(leading());
  const me = mySlot(), s = room.state;
  if (leading()) return s.phase === 'end' ? (localStorage.removeItem('last'), scoreboard(true)) : started() ? tvScreen(true) : lobby();
  if (!me) return joinRoom();
  if (s.phase === 'end') { localStorage.removeItem('last'); alertTurn(false); return scoreboard(true); }
  if (!started()) return lobby();
  if (s.round > seen()) return closing() ? scoreboard(false) : startRound();
  const mine = G.parseSlot(me), act = G.parseSlot(s.active);
  alertTurn(s.active === me && !turn);
  if (s.active === me) return turn ? play() : intro(t(solo() ? 'Le toca a' : '¡Tu turno!'), DO[s.round], true);
  const same = mine.team === act.team;
  if (s.phase === 'playing') return waiting(same, act);
  intro(t(same ? '¡Turno de tu equipo!' : '¡Turno de otro equipo!'), same ? 'Es el turno de tu equipo y te toca acertar los personajes. ¿Estás preparado?' : 'Es el turno de otro equipo, pero debes estar atento porque los personajes que salgan te podrán salir a ti más tarde.', false);
}
function joinRoom() {
  const free = G.allSlots(room.cfg.sizes).filter(k => !room.players?.[k]);
  if (!free.length) { closeRoom(); header(); return join(t('La partida ha alcanzado el número máximo de jugadores permitidos.')); }
  const f = joinForm, teamFree = n => free.some(k => G.parseSlot(k).team === n);
  if (f.team && !teamFree(+f.team)) f.team = '';
  if (!free.includes(f.slot) || G.parseSlot(f.slot).team !== +f.team) f.slot = free.find(k => G.parseSlot(k).team === +f.team) || '';
  // El apodo no se redibuja cuando entra otra persona: se perderían el teclado y lo que se esté escribiendo.
  const form = `<div class="panel"><h1>${t('Introduce tus datos de jugador')}</h1><hr>
    <label class="fw-bold" for="name">${t('Tu apodo')}</label><input class="form-control form-control-lg" id="name" maxlength="24" autocomplete="nickname"><p class="text-secondary mt-1 mb-3">${t('Usa un apodo, no tu nombre completo: lo verán todos los que tengan el código.')} <a href="#/privacy">${t('Privacidad')}</a></p>
    <div class="fw-bold">${t('Elige equipo')}</div><div id="choices"></div></div>`;
  if (painted['#app'] !== form) { view(form); $('#name').value = f.name; painted['#choices'] = null; }
  paint('#choices', `<div class="teams">
    ${room.cfg.sizes.map((n, i) => { const left = free.filter(k => G.parseSlot(k).team === i + 1).length; return `<button type="button" data-act="team" data-v="${i + 1}" style="--c:${COLORS[i]}" aria-pressed="${f.team == i + 1}" ${left ? '' : 'disabled'}><strong>${esc(teamName(i + 1))}</strong><small>${left ? `${n - left}/${n}` : t('completo')}</small></button>`; }).join('')}</div>
    ${f.team && !room.cfg.led ? `<div class="alert alert-info">${t('Selecciona tu orden de juego en el equipo')}</div><fieldset class="picks order">${Array.from({ length: room.cfg.sizes[f.team - 1] }, (_, i) => { const k = G.slotKey(f.team, i + 1); return `<div class="pick"><input type="radio" name="slot" id="s${k}" value="${k}" ${f.slot === k ? 'checked' : ''} ${free.includes(k) ? '' : 'disabled'}><label for="s${k}">${i + 1}</label></div>`; }).join('')}</fieldset>` : ''}`);
  actions(link(t('Volver'), '#/', 'secondary'), btn(t('Entrar en la partida'), 'joinRoom', 'success'));
}
function lobby() {
  view(`<div class="panel text-center"><h1>${isHost() ? t('¡Partida creada!') : t('Entrar a una partida')}</h1><hr>
    <p class="mb-1">${t('Código de partida')}</p><p class="code">${code}</p><div id="qr">${qrSvg()}</div>
    <p class="alert alert-primary mt-3"><strong>${t('¡Invita al resto de jugadores!')}</strong> ${t('Comparte con ellos el código o el enlace de la partida. También pueden escanear el código QR.')}</p>
    <div class="d-flex flex-wrap gap-2 justify-content-center mb-3"><a class="btn btn-success" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`${t('Únete a la partida de {app}:', { app: appName() })} ${shareUrl()}`)}">${art('mensaje')} WhatsApp</a>
    ${navigator.share ? `<button class="btn btn-secondary" data-act="share">${t('Compartir')}</button>` : ''}<button class="btn btn-secondary" data-act="copy">${t('Copiar enlace')}</button></div>
    <div id="players">${room.cfg.led ? `<p class="fw-bold mb-1">${t('Jugadores')}: ${present().length}/${Object.keys(room.slots).length}</p>` : ''}${people(isHost())}</div>
    <p class="alert alert-warning mt-3 mb-0">${room.cfg.led ? t(isHost() ? 'Cuando haya entrado toda la clase, pulsa «Empezar ya». Quien llegue tarde podrá entrar con el mismo código.' : 'La partida empezará cuando lo indique quien la dirige.') : t('Aún faltan jugadores por entrar en la partida. La partida empezará cuando hayan entrado todos.')} ${isHost() && !room.cfg.led ? t('Si no va a venir nadie más, puedes empezar ya.') : ''}</p>${leading() ? `<p class="mt-3 mb-0 d-flex flex-wrap gap-2 justify-content-center">${reviewBtn()}${tvLink()}</p>` : ''}</div>`);
  actions(...isHost() ? [btn(t('Cancelar partida'), 'close', 'danger'), btn(t('Empezar ya'), 'begin', 'success')] : [btn(t('Salir'), 'leave', 'danger')]);
}
// La lista en texto, para pegarla o enviarla. Al final de la partida incluye los que más costaron.
const byName = ids => sorted(cardsOf(ids));
function listText() {
  const list = byName(dropped ? pool.filter(id => !dropped.has(id)) : room.cards), hard = room.state.phase === 'end' ? cardsOf(G.hardest(room.state)) : [];
  return [`${appName()} · ${t('Personajes de esta partida')} (${list.length})`,
    ...list.map(s => `${fullName(s)}${life(s) ? ` (${life(s)})` : ''}${s.k ? ` · ${s.k}` : ''}\n${s.a}`),
    ...hard.length ? [`${t('Los que más se resistieron')}: ${hard.map(fullName).join(', ')}`] : []].join('\n\n');
}
const listBtns = () => leading() ? `<div class="d-flex flex-wrap gap-2 justify-content-center my-3"><button type="button" class="btn btn-outline-primary" data-act="copyList">📋 ${t('Copiar lista')}</button>${navigator.share ? `<button type="button" class="btn btn-outline-primary" data-act="shareList">📤 ${t('Compartir lista')}</button>` : ''}</div>` : '';
// Personajes de la partida, para quien dirige: puede quitar los que no quiera antes de empezar.
function review() {
  const left = pool.length - dropped.size, saved = removed().now, changed = saved.length !== dropped.size || saved.some(id => !dropped.has(id));
  view(`<div class="panel"><h1>${t('Personajes de esta partida')}</h1><hr>
    <p>${t('Quita los que no quieras que salgan. Los alumnos no ven esta lista en sus móviles.')}</p>${listBtns()}
    ${left < G.MIN_CARDS ? `<p class="alert alert-warning">${t('Tienen que quedar al menos {n} personajes.', { n: G.MIN_CARDS })}</p>` : ''}
    <ul class="cards-review">${byName(pool).map(s => { const out = dropped.has(s.id); return `<li class="${out ? 'out' : ''}"><div>${person(s)} <small class="text-secondary">${esc(s.k || '')}</small><br><small>${esc(s.a)}</small></div>
      <button type="button" class="btn btn-sm btn-${out ? 'success' : 'outline-danger'}" data-act="drop" data-v="${s.id}" aria-label="${t(out ? 'Recuperar' : 'Quitar')}: ${esc(fullName(s))}">${t(out ? 'Recuperar' : 'Quitar')}</button></li>`; }).join('')}</ul></div>`);
  actions(btn(t('Volver'), 'reviewEnd', 'secondary'), ...changed ? [btn(t('Guardar (quedan {n})', { n: left }), 'reviewSave', 'success', left < G.MIN_CARDS ? 'disabled' : '')] : []);
}
const HOW = {
  1: ['Describe con <strong>varias frases</strong>', '<strong>No digas el nombre</strong>', 'Puedes cantar o hacer mímica', '<strong>Solo puedes pasar una vez</strong> por turno'],
  2: ['Describe con <strong>una sola palabra</strong>', '<strong>No digas el nombre</strong>', 'No puedes cantar ni hacer mímica', '<strong>Puedes pasar</strong> de carta'],
  3: ['Describe con <strong>mímica</strong>', '<strong>No puedes hablar</strong>', 'Puedes tararear y hacer gestos', '<strong>Puedes pasar</strong> de carta']
};
const DO = {
  1: 'En la próxima pantalla empezarán a salir las cartas de los personajes. <strong>Tienes que describir esos personajes</strong> a tus compañeros. <strong>Solo puedes pasar de carta una vez</strong>. Si no conoces al personaje, pulsa sobre la tarjeta para ver una pista: <strong>en esta ronda es gratis</strong>. ¿Preparado?',
  2: 'En la próxima pantalla empezarán a salir las cartas de los personajes. <strong>Tienes que describir con una sola palabra esos personajes</strong> a tus compañeros. Si no lo sabes, <strong>puedes pasar de carta</strong>. Si no conoces al personaje y necesitas alguna pista, pulsa sobre la tarjeta. ¿Preparado?',
  3: 'En la próxima pantalla empezarán a salir las cartas de los personajes. <strong>Tienes que hacer mímica de esos personajes</strong> a tus compañeros. Puedes tararear o hacer sonidos, pero <strong>no puedes hablar</strong>. <strong>Puedes pasar de carta</strong>. Si no conoces al personaje y necesitas alguna pista, pulsa sobre la tarjeta. ¿Preparado?'
};
const cardList = cards => Object.entries(cards || {}).map(([k, p]) => { const s = byId.get(+k.slice(1)); return s ? esc(fullName(s)) + (p < 1 ? ' ½' : '') : ''; }).filter(Boolean).join(', ');
// Lo que pasó en el turno anterior.
function summary(title = 'Turno anterior') {
  const p = room.state.prev;
  if (!p) return '';
  const { team } = G.parseSlot(p.slot), who = solo() ? '' : ` · ${esc(slotName(p.slot) || t('Pendiente'))}`;
  return `<div class="prev"><small>${t(title)}</small><div>${teamTag(team)}${who}: <strong>+${num(p.points)}</strong> ${star}</div><div class="names">${cardList(p.cards) || t('Ningún acierto')}</div></div>`;
}
// A quién le toca, en grande y con el color de su equipo. La ronda ya se ve en la franja de arriba.
function intro(title, text, mine) {
  const s = room.state, act = G.parseSlot(s.active), team = esc(teamName(act.team)), who = solo() ? team : mine ? title : esc(slotName(s.active) || t('Pendiente'));
  view(`<div class="panel turn text-center" style="--c:${COLORS[act.team - 1]};--on:${onColor(act.team)}"><div class="up">${mine && !solo() ? '' : `<p>${title}</p>`}<h1 class="${/[^\s-]{11}/.test(who) ? 'long' : ''}">${who}</h1>${solo() ? '' : `<p>${team}</p>`}</div>
    ${solo() ? `<p class="h5">${t('Pasa el móvil a quien vaya a describir. Que nadie más mire la pantalla.')}</p>` : ''}<p class="mb-0">${t(text)}</p></div>${s.prev?.round === s.round ? summary() : ''}`);
  mine ? actions(btn(t('¡Sí! Empezar a jugar'), 'startTurn', 'success')) : actions();
}
const clockBox = l => `<div id="left" class="${l.ends > now() ? '' : 'done'}" role="timer">${Math.max(0, Math.ceil((l.ends - now()) / 1000)) || t('¡Tiempo!')}</div><div id="timer"><div></div></div>`;
const hitsBox = l => `<p class="h3 mt-3">${t('Aciertos')}: <strong>${l.hits}</strong> · ${num(l.score)} ${star}</p>`;
const liveBox = () => { const l = liveTurn(); return l ? `<div class="live">${clockBox(l)}${hitsBox(l)}</div>` : ''; };
function waiting(same, act) {
  view(`<div class="text-center mt-3">${art(same ? 'acertar' : 'otro-equipo', 'big')}
    <p class="h4"><strong>${esc(slotName(room.state.active) || t('Pendiente'))}</strong> · ${teamTag(act.team)} ${t('está jugando.')}</p><p class="h4">${t(same ? '¡Intenta acertar!' : '¡Presta atención!')}</p>${liveBox()}</div>`);
  if (liveTurn()) paintBar(liveTurn().ends - now());
  actions();
}
/* ---------- pantalla de clase: solo mira, salvo en el navegador de quien dirige (`lead`), que tiene los mandos ---------- */
function tvScreen(lead = false) {
  const s = room.state, act = G.parseSlot(s.active), end = s.phase === 'end', win = G.winners(s.scores);
  const board = `<div class="board">${Object.entries(s.scores).map(([k, v]) => { const n = +k.slice(1); return `<div class="${!end && started() && n === act.team ? 'on' : ''}" style="--c:${COLORS[n - 1]};--on:${onColor(n)}"><strong>${esc(teamName(n))}</strong><b>${num(G.total(v))}</b></div>`; }).join('')}</div>`;
  let main;
  if (end) main = `<h1>${winnerText(win)}</h1>${podium(s.scores)}${hardList()}${listBtns()}`;
  else if (!started()) {
    main = `<div class="tvlobby"><div><h1>${t('¡Únete a la partida!')}</h1><p class="code">${code}</p><div id="qr">${qrSvg()}</div><p>${esc(location.host + location.pathname)}</p></div><div class="text-start">${people(false)}</div></div>`;
  } else {
    const live = liveTurn(), left = G.pending(room.cards, s).length - (live?.hits || 0), who = slotName(s.active) || t('Pendiente');
    // En el proyector, dos columnas: a la izquierda quién juega y el tiempo; a la derecha la ronda y los aciertos.
    main = `${cut() ? newRound(s.round) : `<h1>${t(RULE[s.round][0])}</h1>`}
      <div class="tvnow" style="--c:${COLORS[act.team - 1]}"><p class="who ${who.length > 11 ? 'long' : ''}">${cut() ? `${t('Juega')} &nbsp;` : ''}${teamTag(act.team)} <span class="dash">·</span> <strong>${esc(who)}</strong></p>${live ? `<div class="live">${clockBox(live)}</div>` : s.phase === 'playing' || cut() ? '' : `<p class="h2">${t('Le toca jugar')}</p>`}</div>
      <div class="tvside">${live ? `<div class="live">${hitsBox(live)}</div>` : s.phase === 'playing' ? '' : summary()}${cut() ? '' : `<p class="h4 text-secondary mt-3">${t('Cartas por acertar en esta ronda')}: <strong>${left}</strong></p>`}</div>`;
  }
  view(`<div class="tvmain text-center ${end ? 'tvend' : started() ? 'tvgame' : ''}">${main}</div>${started() && !end ? board : ''}${tv ? '' : `<p class="text-center">${tvLink()}</p>`}`);
  if (liveTurn()) paintBar(liveTurn().ends - now());
  if (end) cheer(win);
  if (!lead || gone) return actions();
  actions(...end ? [btn(t('Terminar partida'), 'finish', 'secondary'), btn(t('¡Revancha!'), 'rematch', 'success')]
    : started() ? [btn(t('Pasar turno'), 'skip', 'warning')] : [btn(t('Cancelar partida'), 'close', 'danger'), btn(t('Empezar ya'), 'begin', 'success')]);
}
const year = y => y < 0 ? `${-y} ${t('a. C.')}` : `${y}`;
function play() {
  const s = byId.get(turn.current), over = turn.over;
  // Barra y segundos encima de la carta: en un móvil pequeño, debajo la tapaban los botones. La ronda se ve en la franja; el h1 es para lectores de pantalla.
  const head = `<h1 class="visually-hidden">${t('Ronda')} ${turn.round}</h1>${over ? '' : `<div class="clock"><div id="timer"><div></div></div><b id="secs" role="timer">${secondsLeft(turn.endsAt - now())}</b></div>`}`;
  const score = `<p class="h4 text-center mt-3" aria-live="polite">${t('Has conseguido:')} <span id="score">${num(turn.score)}</span> ${star}</p>
    <p class="text-center"><button type="button" class="btn btn-outline-secondary" data-act="undo" ${turn.canUndo ? '' : 'disabled'}>↩ ${t('Deshacer')}</button></p>`;
  if (over) {
    const won = Object.fromEntries(Object.entries(turn.points).map(([k, p]) => ['c' + k, p]));
    view(`${head}<div class="text-center">${art(over === 'time' ? 'tiempo' : 'completo', 'big')}<p class="h2">${t(over === 'time' ? '¡Se acabó el tiempo!' : 'No hay más cartas')}</p><p class="names">${cardList(won)}</p></div>${score}`);
    return actions(btn(t('Siguiente turno'), 'endTurn', 'success'));
  }
  const who = `<div class="name">${esc(fullName(s))}</div>`;
  const band = `<span class="band">${topic(s.k)}${esc(s.k || '')}</span>`;
  view(`${head}<button type="button" class="flip" data-act="clue"><span class="faces">
    <span class="face front">${band}<span class="who">${who}</span><span class="foot">${t(turn.freeClue ? 'Pista gratis: pulsa en la tarjeta' : 'Pista (vale ½ punto): pulsa en la tarjeta')}</span></span>
    <span class="face back" aria-hidden="true">${band}<span class="what">${esc(s.a)}</span><span class="foot">${who}${facts(s) ? `<span class="facts">${facts(s)}</span>` : ''}</span></span></span></button>${score}`);
  bar();
  actions(btn(t('Falta'), 'foul', 'danger'), btn(t('¡Pasar!'), 'pass', 'secondary', turn.canPass ? '' : 'disabled'), btn(t('¡Acertada!'), 'guessed', 'success'));
}
const bar = () => turn && paintBar(turn.endsAt - now());
const LAST = 5;                                                  // segundos finales, con aviso
const secondsLeft = ms => Math.max(0, Math.ceil(ms / 1000));
function paintBar(ms) {
  const el = $('#timer div'); if (!el) return;
  const p = Math.min(100, Math.max(0, ms / ((room?.cfg.seconds || G.TURN_SECONDS) * 1000) * 100));
  el.style.width = p + '%'; el.className = p < 25 ? 'low' : p < 50 ? 'mid' : '';
  const n = secondsLeft(ms), secs = $('#secs');
  for (const x of [secs, $('#left')]) x?.classList.toggle('last', n > 0 && n <= LAST);
  if (!secs || secs.textContent === String(n)) return;
  secs.textContent = n;
  if (n > 0 && n <= LAST) sound.tick();
}
// Los demás ven la cuenta atrás y los aciertos. Si falla la red no pasa nada: el turno se guarda al terminar.
const showLive = () => { if (turn && !solo()) store.setLive(code, { turn: turn.turn, ends: turn.endsAt, score: turn.score, hits: turn.hits }).catch(e => console.warn('Turno en directo:', e.message)); };
// El turno se guarda en el móvil: si se recarga la página sin querer, continúa donde estaba.
const saveTurn = () => sessionStorage.setItem('turn:' + code, JSON.stringify(turn));
function restoreTurn() {
  const saved = sessionStorage.json('turn:' + code), s = room.state;
  if (s.phase !== 'playing' || s.active !== mySlot()) return;
  turn = saved?.turn === s.turn ? new G.Turn(saved) : G.Turn.start(room, now());
  play(); runTurn(); showLive();
}
function runTurn() {
  clearInterval(timer);
  if (turn.over) return;
  sound.music();
  timer = setInterval(() => { bar(); if (turn.tick(now())) turnOver(); }, 250);
}
function turnOver() { clearInterval(timer); sound.stop(); sound.end(); if (turn.over === 'time') navigator.vibrate?.(400); saveTurn(); play(); }
function stopTurn(clear = true) { clearInterval(timer); sound.stop(); turn = null; if (clear && code) sessionStorage.removeItem('turn:' + code); }
const winnerText = win => win.length > 1 ? t('¡Empate!') : t('¡Gana {team}!', { team: esc(teamName(win[0])) });
// Podio: quien gana, en el centro. Los equipos empatados comparten escalón.
function podium(scores) {
  const list = Object.entries(scores).map(([k, v]) => ({ n: +k.slice(1), points: G.total(v) })).sort((a, b) => b.points - a.points);
  return `<ol class="podium">${list.map(({ n, points }) => { const place = 1 + list.filter(x => x.points > points).length;
    return `<li class="p${place}" style="--c:${COLORS[n - 1]};--on:${onColor(n)}">${place === 1 ? art('corona', 'cup') : ''}<strong>${esc(teamName(n))}</strong><div><i>${place}</i><b>${num(points)}</b><small>${t('puntos')}</small></div></li>`; }).join('')}</ol>`;
}
// Confeti y subida del podio: una sola vez por partida y nunca si el dispositivo pide menos movimiento.
let cheered = '';
function cheer(win) {
  const key = `${code}:${room.state.game || 1}`;
  if (cheered === key || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  cheered = key;
  const colors = [...win.map(n => COLORS[n - 1]), 'var(--accent)', 'var(--brand)'], some = (a, b) => (a + Math.random() * (b - a)).toFixed(2), box = document.createElement('div');
  box.className = 'confetti'; box.setAttribute('aria-hidden', 'true');
  box.innerHTML = Array.from({ length: 90 }, (_, i) => `<i style="--c:${colors[i % colors.length]};left:${some(0, 100)}%;--x:${some(-12, 12)}vw;--r:${some(-900, 900)}deg;animation-duration:${some(1.6, 2.6)}s;animation-delay:${some(0, .9)}s"></i>`).join('');
  document.body.append(box); document.body.classList.add('cheer');
  setTimeout(() => { box.remove(); document.body.classList.remove('cheer'); }, 3600);
}
function hardList() {
  const list = cardsOf(G.hardest(room.state));
  return list.length ? `<h2 class="h5 mt-4">🧠 ${t('Los que más se resistieron')}</h2><p class="names">${list.map(person).join(' · ')}</p>` : '';
}
const played = () => `<details class="letter mt-3" open><summary>${t('Personajes de esta partida')} (${room.cards.length})</summary><div class="text-start">${byName(room.cards).map(s => `<p class="mb-2">${person(s)}<br><small>${esc(s.a)}</small></p>`).join('')}</div></details>`;
function startRound() { const n = room.state.round; view(newRound(n)); actions(btn(n === 1 ? t('Comenzar la primera ronda') : t('Comenzar la ronda {n}', { n }), 'nextRound', 'success')); }
function scoreboard(final) {
  const s = room.state, mine = solo() || leading() ? 0 : G.parseSlot(mySlot()).team, win = G.winners(s.scores), won = win.includes(mine);
  const points = num(G.total(s.scores['t' + win[0]]));
  // Al final, primero el podio y después la tabla.
  const top = final ? `<div class="text-center"><h1>${won && win.length === 1 ? t('¡Enhorabuena!') : winnerText(win)}</h1>${podium(s.scores)}
    <p class="h5 mb-3">${win.length > 1 ? t(won ? 'Habéis quedado igualados a {n} puntos' : 'Han empatado a {n} puntos', { n: points }) : won ? t('Habéis ganado con {n} puntos', { n: points }) : !mine ? t('Ha ganado con {n} puntos', { n: points }) : t('Ha ganado con {n} puntos. ¡La próxima vez será!', { n: points })}</p></div>` : '';
  view(`<div class="panel">${top}${final ? '' : `<h1>${t('Fin de la ronda {n}', { n: s.round - 1 })}</h1><hr>${s.prev?.round < s.round ? summary('Último turno') : ''}`}<h2>${t('Puntuación')}</h2><table class="scores"><thead><tr><th></th>${[1, 2, 3].map(r => `<th>${t('Ronda')} ${r}</th>`).join('')}<th>${t('Total')}</th></tr></thead><tbody>
    ${Object.entries(s.scores).map(([k, v]) => `<tr class="${+k.slice(1) === mine ? 'me' : ''}"><th>${teamTag(k.slice(1))}</th>${[v.r1, v.r2, v.r3].map(x => `<td>${num(x)} ${star}</td>`).join('')}<td><strong>${num(G.total(v))}</strong> ${star}</td></tr>`).join('')}</tbody></table>
    ${final ? `<div class="text-center mt-4">
    ${hardList()}${listBtns()}${played()}
    ${gone || solo() || isHost() ? '' : `<p class="alert alert-info mt-3 mb-0">${t('Si queréis la revancha, no salgas: el anfitrión puede empezar otra partida con los mismos equipos.')}</p>`}</div>` : ''}</div>`);
  if (final) cheer(win);
  actions(...!final ? [btn(t('Continuar'), 'nextRound', 'success')] : isHost() && !gone ? [btn(t('Terminar partida'), 'finish', 'secondary'), btn(t('¡Revancha!'), 'rematch', 'success')] : [link(t('Volver al inicio'), '#/', 'success')]);
}
// Una sola petición a la vez: los avisos llegan seguidos y un bloqueo perdido dejaría la pantalla encendida al salir.
let waking = false;
async function keepAwake() {
  if (waking || wake && !wake.released || !room || !(tv || mySlot() || leading()) || document.visibilityState !== 'visible') return;
  waking = true;
  try { wake = await navigator.wakeLock?.request('screen'); } catch { /* no disponible */ }
  waking = false;
  if (!room) letSleep();
}
function letSleep() { wake?.release().catch(() => {}); wake = null; }

/* ---------- acciones ---------- */
const go = h => { location.hash = h; };
const readName = async () => {
  joinForm.name = cleanName($('#name').value);
  if (!joinForm.name) { await dialog(t('Nombre no especificado'), t('Por favor, introduce un nombre para unirte a la partida')); return false; }
  localStorage.setItem('name', joinForm.name); return true;
};
// Personajes quitados por quien dirige: `now`, en esta partida (se pueden recuperar); `before`, en las anteriores a la revancha.
const removed = () => {
  const r = localStorage.json('removed');
  if (r?.code !== code) return { now: [], before: [] };
  const ids = r.cards.map(s => s.id);
  if (r.game !== (room.state.game || 1)) return { now: [], before: [...r.before || [], ...ids] };
  for (const s of r.cards) if (!byId.has(s.id)) byId.set(s.id, s);       // ya no viajan con la partida, pero se pueden recuperar
  return { now: ids, before: r.before || [] };
};
const enterCode = page => { const c = $('#code').value; /^\d{6}$/.test(c) ? go(`#/${page}/${c}`) : join(t('El código introducido no existe, por favor introduce un código correcto.')); };
const acts = {
  lang: v => { setLang(v); route(); },
  mute: () => { sound.toggle(); header(); },
  noTour: () => { localStorage.setItem('tour', '1'); $('#first').remove(); },
  help: () => { drawer = null; header(); return dialog(t('¿Cómo se juega a {app}?', { app: appName() }), howTo(), [[t('Volver a la partida'), true, 'primary']]); },
  install: async () => { installEvent.prompt(); await installEvent.userChoice; installEvent = null; route(); },
  toConfirm: () => { readCfg(); 
    if (!cfg.deck) return go('#/decks');
    return available() >= G.MIN_CARDS ? go('#/confirm') : dialog(t('Faltan personajes'), t('Elige más categorías: hacen falta al menos {n} personajes.', { n: G.MIN_CARDS }));  },
  createRoom: async () => {
    const { solo: one, names, sizes: wanted, deck, cats, ...rest } = cfg, { led } = cfg, sizes = one ? wanted.map(() => 1) : led ? wanted.map(() => G.CLASS_TEAM) : wanted;
    if (!one && !led && !await readName()) return;
    const label = Object.fromEntries(names.slice(0, sizes.length).map((n, i) => [i, n]).filter(([, n]) => n));
    const next = { cfg: { ...rest, deck: D.getDeck(deck).title, sizes, ...Object.keys(label).length ? { names: label } : {} }, slots: Object.fromEntries(G.allSlots(sizes).map(k => [k, true])),
      cards: D.toSend(G.pickCards(deckCards(), cfg)), state: G.newState(sizes, { team: G.randomTeam(sizes) }) };
    if (one) {
      await local.create({ ...next, players: Object.fromEntries(G.allSlots(sizes).map(k => [k, { uid: SOLO, name: '-' }])) }, SOLO);
      sessionStorage.removeItem('turn:' + SOLO); sessionStorage.removeItem(`seen:${SOLO}:1`); sessionStorage.removeItem('used:' + SOLO); setSource(SOLO);
      return go('#/p/' + SOLO);
    }
    await needStore();
    const c = await store.create(led ? next : { ...next, players: { '1_1': { uid: store.uid, name: joinForm.name } } });
    setSource(c); go('#/p/' + c);
  },
  begin: async () => {
    const sizes = room.cfg.sizes, here = present(), empty = G.emptyTeams(sizes, here);
    if (empty.length) return dialog(t('Falta gente'), t('Cada equipo necesita al menos un jugador dentro de la partida.'));
    if (await confirmDialog(t('Quien falte podrá entrar después con el mismo código. Quien no tenga móvil puede jugar adivinando.'), t('Empezar ya'), 'success')) await db().update(code, s => G.begin(s, sizes, here));
  },
  review: async () => {
    if (tv && !await confirmDialog(t('Si estás proyectando, la clase verá la lista de personajes.'), t('Ver personajes'), 'primary')) return;
    const { now: out } = removed();          // los ya quitados siguen en la lista, tachados, por si cambia de opinión
    dropped = new Set(out); pool = [...new Set([...room.cards, ...out])]; drawer = null; game(); scrollTo(0, 0);
  },
  drop: v => { const id = +v; dropped.delete(id) || dropped.add(id); review(); $(`[data-act=drop][data-v="${id}"]`)?.focus({ preventScroll: true }); },
  reviewEnd: () => { dropped = null; game(); scrollTo(0, 0); },
  reviewSave: async () => {
    const ids = [...dropped], { before } = removed();
    const out = cardsOf(ids), keep = cardsOf(pool.filter(id => !dropped.has(id)));
    localStorage.setItem('removed', JSON.stringify({ code, game: room.state.game || 1, cards: out, before }));
    await store.setCards(code, keep);
    acts.reviewEnd();
  },
  claim: async () => { if (await confirmDialog(t('Podrás pasar turnos, liberar puestos y terminar la partida en lugar del anfitrión.'), t('Tomar el relevo'), 'primary')) await store.claimHost(code); },
  rematch: async () => {
    const used = [...new Set([...sessionStorage.json('used:' + code) || [], ...room.cards])], s = room.state, sizes = room.cfg.sizes, from = source();
    if (!from && !await confirmDialog(t('El mazo está en el dispositivo de quien creó la partida. Desde aquí solo se puede repetir con los mismos personajes.'), t('Repetir'), 'primary')) return;
    // En clase se vuelve a la espera, para poder revisar los personajes nuevos antes de empezar.
    const next = { ...G.newState(sizes, { team: G.randomTeam(sizes), game: (s.game || 1) + 1, turn: s.turn + 1 }), started: !room.cfg.led }, { now: last, before } = removed(), out = [...before, ...last];     // los quitados tampoco salen en la revancha
    if (!solo() && !present().includes(next.active)) next.active = G.nextActive(next, sizes, present());
    await db().rematch(code, from ? D.toSend(G.pickCards(from.cards.filter(x => !out.includes(x.id)), { duration: room.cfg.duration, cats: from.cats }, used)) : cardsOf(room.cards), next);
    sessionStorage.setItem('used:' + code, JSON.stringify(used)); scrollTo(0, 0);
  },
  team: v => { joinForm.name = $('#name').value; joinForm.team = v; joinForm.slot = ''; joinRoom(); },
  full: () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.(),
  enter: () => enterCode('p'),
  enterTv: () => enterCode('tv'),
  joinRoom: async () => {
    if (!await readName()) return;
    if (!joinForm.team) return dialog(t('Equipo no seleccionado'), t('Por favor, selecciona un equipo para unirte a la partida'));
    if (room.cfg.led) {          // en clase entran muchos a la vez: se prueba sitio a sitio hasta encontrar uno libre
      for (const k of G.shuffle(G.allSlots(room.cfg.sizes).filter(k => G.parseSlot(k).team === +joinForm.team && !room.players?.[k]))) if (await store.join(code, k, joinForm.name)) return;
      return dialog(t('Equipo completo'), t('Por favor, elige otro equipo.'));
    }
    if (!joinForm.slot) return dialog(t('Número de jugador no seleccionado'), t('Por favor, selecciona un jugador para unirte a la partida'));
    if (!await store.join(code, joinForm.slot, joinForm.name)) await dialog(t('Alguien ha seleccionado ya a ese jugador'), t('Por favor, selecciona otro jugador para unirte a la partida'));
  },
  share: () => navigator.share({ title: appName(), text: t('Únete a la partida de {app}:', { app: appName() }), url: shareUrl() }).catch(() => {}),
  // El móvil abre su propio menú (WhatsApp, correo…). Donde no existe, se copia el enlace.
  shareApp: async (_, b) => {
    const url = location.origin + location.pathname;
    if (navigator.share) return navigator.share({ title: appName(), text: t('Conoce {app}, un juego por equipos para descubrir a los personajes de la historia del conocimiento:', { app: appName() }), url }).catch(e => { if (e.name !== 'AbortError') throw e; });
    await navigator.clipboard.writeText(url); b.lastChild.data = t('Enlace copiado');
  },
  copy: async (_, b) => { await navigator.clipboard.writeText(shareUrl()); b.textContent = t('Enlace copiado'); },
  copyList: async (_, b) => { await navigator.clipboard.writeText(listText()); b.textContent = `✓ ${t('Lista copiada')}`; },
  shareList: () => navigator.share({ title: `${appName()} · ${t('Personajes de esta partida')}`, text: listText() }).catch(e => { if (e.name !== 'AbortError') throw e; }),
  example: v => {
    const [url, title] = EXAMPLES[v];
    return importDeck(fetch(url).then(async res => { if (!res.ok) throw new Error(`${url}: ${res.status}`); return new File([await res.blob()], t(title) + '.xlsx'); }));
  },
  dropDraft: () => { draft = null; decks(); scrollTo(0, 0); },
  saveDraft: async () => {
    const title = D.cleanTitle($('#deckTitle').value);
    if (!title) return dialog(t('Falta el título'), t('Escribe un título para reconocer el mazo.'));
    if (D.sameTitle(title) && !await confirmDialog(t('Ya hay un mazo con ese título. Se sustituirá por este.'), t('Sustituir'), 'primary')) return;
    try { cfg.deck = D.saveDeck({ title, cards: draft.cards }).id; } catch (e) { console.error(e); return full(); }
    cfg.cats = null; draft = null; decks(); scrollTo(0, 0);
  },
  deleteDeck: async v => { if (await confirmDialog(t('Se borrará de este navegador. Tu archivo de Excel no se toca.'), t('Borrar'))) { D.deleteDeck(v); decks(); } },
  playDeck: v => { cfg.deck = v; cfg.cats = null; go('#/create'); },
  release: v => db().release(code, v),
  leave: async () => { if (await confirmDialog(t('Saldrás de la partida y otra persona podrá ocupar tu puesto.'), t('Sí, salir'))) { const c = code, k = mySlot(); localStorage.removeItem('last'); go('#/'); await store.release(c, k); } },
  close: async () => { if (await confirmDialog(t('La partida se borrará para todos los jugadores.'), t('Sí, terminar'))) return acts.finish(); },
  finish: async () => { const c = code, from = db(); localStorage.removeItem('last'); closeRoom(); go('#/'); await from.remove(c); },
  skip: async () => {
    const n = room.state.turn, { cfg: { sizes }, cards } = room;
    if (await confirmDialog(t('Pasa el turno si quien debe jugar no responde. Los aciertos de ese turno no se cuentan.'), t('Sí, pasar turno'))) { drawer = null; const here = present(); await db().update(code, s => G.finishTurn(s, sizes, cards, n, {}, { present: here, skipped: true })); }
  },
  nextRound: () => { seen(closing() ? room.state.round - .5 : room.state.round); game(); scrollTo(0, 0); },
  startTurn: async () => {
    const n = room.state.turn;
    turn = G.Turn.start(room, now()); saveTurn(); play(); runTurn();
    if (await db().update(code, s => G.startTurn(s, n))) showLive();
    else if (turn?.turn === n) { stopTurn(); game(); }
  },
  clue: (_, b) => { turn.showClue(); saveTurn(); b.classList.toggle('clue'); b.querySelector('.back').setAttribute('aria-hidden', !b.classList.contains('clue')); },
  guessed: () => { if (turn.tick(now())) return turnOver(); turn.guessed(); sound.ok(); showLive(); if (turn.over) return turnOver(); saveTurn(); play(); },
  pass: () => { turn.pass(); sound.pass(); saveTurn(); play(); },
  foul: () => { turn.foul(); sound.foul(); saveTurn(); play(); },
  undo: () => { const was = turn.over; turn.undo(now()); showLive(); saveTurn(); play(); if (was && !turn.over) runTurn(); },
  // El turno local solo se descarta cuando el servidor confirma: si falla la red, no se pierden los puntos.
  // Lo que usa la operación se toma ahora: sin red puede completarse más tarde, con la partida ya cerrada en este móvil.
  endTurn: async () => { const u = turn, { cfg: { sizes }, cards } = room, here = present(); await db().update(code, s => G.finishTurn(s, sizes, cards, u.turn, u.points, { hard: u.hard, present: here })); }
};
const instant = new Set(['drop', 'clue', 'guessed', 'pass', 'foul', 'undo']);
document.addEventListener('click', async e => {
  sound.unlock();
  const d = e.target.closest('[data-drawer]');
  if (d) { drawer = drawer === d.dataset.drawer ? null : d.dataset.drawer; return header(); }
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const f = acts[b.dataset.act];
  if (instant.has(b.dataset.act)) return f(b.dataset.v, b);
  if (busy) return;
  busy = b; b.disabled = true;
  try { await f(b.dataset.v, b); } catch (err) { await fail(err); } finally { if (busy === b) busy = null; if (b.isConnected) b.disabled = false; }
});
document.addEventListener('submit', e => e.preventDefault());
document.addEventListener('keydown', e => { if (e.key === 'Escape' && drawer && !$('#dialog').open) { const id = drawer; drawer = null; header(); $(`.tool[data-drawer=${id}]`)?.focus(); } });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'code') { e.preventDefault(); $('#actions .btn-success').click(); } });
document.addEventListener('input', e => {
  const { id, value } = e.target;
  if (id === 'code') e.target.value = value.replace(/\D/g, '');
  if (id === 'name') joinForm.name = value;
  if (id === 'deckTitle' && draft) draft.title = value;
});
document.addEventListener('change', e => {
  const x = e.target;
  if (x.closest('#cfg')) { const was = cfg.led; readCfg(); if (cfg.led !== was) cfg.sizes = cfg.led ? [2, 2, 2, 2] : [2, 2]; ['teams', 'deck'].includes(x.id) || x.name === 'solo' ? create() : few(); }
  else if (x.name === 'slot') joinForm.slot = x.value;
  else if (x.id === 'xlsx' && x.files[0]) importDeck(x.files[0]).catch(fail);
});
document.addEventListener('visibilitychange', keepAwake);
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; if (location.hash.length < 3) route(); });

/* ---------- navegación ---------- */
const loadingView = () => { header(); actions(); view(`<p class="text-center mt-5">${t('Cargando…')}</p>`); };
const pages = { create, confirm: () => cfg.deck && available() >= G.MIN_CARDS ? confirm() : create(), join: () => join(), rules, tutorial, decks: () => decks(), deck: deckView, about, privacy };
async function render() {
  const here = location.hash, [, page, arg] = (here || '#/').split('/');
  tour?.(); tour = null;
  const shared = (page === 'p' || page === 'tv') && /^\d{6}$/.test(arg), alone = page === 'p' && arg === SOLO;
  if (!shared && !alone) closeRoom();
  if (page !== 'decks') draft = null;
  if (alone) { header(); openRoom(SOLO); return notice(); }
  if (shared) {
    if (!store) { closeRoom(); loadingView(); await needStore().catch(fail); if (location.hash !== here) return; if (!store) return go('#/'); }
    notice(); header(); return openRoom(arg, page === 'tv');
  }
  if (page === 'join' || page === 'confirm' && !cfg.solo) needStore().catch(offline);      // se adelanta mientras se escribe el código o el apodo
  notice(); header();
  await (Object.hasOwn(pages, page) ? pages[page] : home)();
}
const route = () => render().catch(e => {
  console.error(e);
  view(`<div class="panel text-center"><h1>${t('Algo ha ido mal')}</h1><p>${t('Comprueba la conexión a internet y vuelve a intentarlo.')}</p></div>`);
});
function listenConnection() {
  online = true;
  // Al arrancar Firebase tarda un instante en conectar; solo se avisa si el corte dura.
  let wait; store.onConnection(ok => { clearTimeout(wait); if (ok) { online = true; notice(); } else wait = setTimeout(() => { online = false; notice(); }, 4000); });
}
// Una operación que espera a la red no bloquea los botones de la página siguiente.
addEventListener('hashchange', () => { closeDialog(); reading?.abort(); busy = null; drawer = null; scrollTo(0, 0); route(); });

local = await createLocalStore();
document.title = appName();
route();
// Sin internet se puede seguir jugando con un solo móvil. Con una partida en línea avisa la propia Firebase.
for (const e of ['online', 'offline']) addEventListener(e, () => { if (!store) online = navigator.onLine; notice(); });
navigator.serviceWorker?.register('sw.js').catch(e => console.warn('SW', e));
