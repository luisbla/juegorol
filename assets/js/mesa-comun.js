// mesa-comun.js — lo que comparten la mesa de juego (mesa.js) y la consola del director (consola.js).
// La mesa solo existe cuando la página se abre como artefacto de Claude: fuera de ahí no hay narrador y el mapa se queda como está.

export const h = (tag, attrs = {}, ...hijos) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'class') el.className = v; else if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...hijos.flat().filter(x => x != null && x !== false));
  return el;
};

// Las capacidades de Claude que usa la partida. Cada una puede faltar (null): la página tiene que valer sin ella.
export async function capacidades() {
  const c = window.claude; if (typeof c?.use !== 'function') return null;
  const pedir = n => Promise.resolve().then(() => c.use(n)).catch(() => null);
  const [sample, db, user, tts, dictation, mcp] = await Promise.all(['sample', 'db', 'user', 'tts', 'dictation', 'mcp'].map(pedir));
  let uid = null, dueno = false;
  try { uid = (await user?.id()) ?? null; dueno = (await user?.isOwner()) ?? false; } catch { /* sin datos de quién mira */ }
  return { sample, db, user, tts, dictation, mcp, uid, dueno };
}

// Todo lo de la partida se guarda en el rincón privado del director (data/users/<id>/…): lo leen su mesa y su consola, y nadie más.
export function documentos(cap) {
  if (!cap?.db || !cap.uid) return null;
  try { const base = cap.db.collection('data/users/' + cap.uid); return { partida: base.doc('alden-partida'), director: base.doc('alden-director') }; } catch { return null; }
}

export const CLAVE_LOCAL = 'alden-mesa', CLAVE_MASTER = 'alden-mesa-master';
export const MODELOS = [['claude-fable-5-2', 'Fable 5.2'], ['claude-opus-5-5', 'Opus 5.5'], ['claude-sonnet-5-5', 'Sonnet 5.5'], ['claude-haiku-5-5', 'Haiku 5.5'], ['', 'El que toque (automático)']];
export const ESFUERZOS = [['', 'Lo que traiga el modelo'], ['low', 'Rápido'], ['medium', 'Medio'], ['high', 'Pensado']];
export const VOCES = ['buttery', 'airy', 'glassy', 'rounded'];
export const CONDICIONES = ['agarrado', 'apresado', 'asustado', 'aturdido', 'cegado', 'derribado', 'ensordecido', 'envenenado', 'hechizado', 'incapacitado', 'inconsciente', 'invisible', 'paralizado', 'petrificado', 'agotado'];

export const estadoInicial = () => ({
  v: 1, t: 0, empezada: false, pausa: false, veto_levantado: false,
  hora: 9.5, clima: 'auto', dentro: null, nivel: 1,
  pjs: [], mapa: null, salas: {}, pistas: [], pnj: {}, relojes: {}, fichas: [], combate: null,
  notas: [], improvisado: [], resumenes: [], consultas: [], turnos: [], registro: [], dados: [],
  director: { fijas: [], sueltas: [] }, ordenVisto: 0, seguridad: { lineas: '', velos: '' },
  cfg: { modelo: 'claude-fable-5-2', esfuerzo: '', voz: true, frases: true, motor: 'auto', vozV2: true, vozNarrador: 'buttery', vozEquipo: '', tono: 0.7, ritmo: 0.85, eleven: { vozId: 'PRfCKe8kdrG3nuXOAnoH', modelo: 'eleven_v3' } },
  uso: { turnos: 0, enviados: 0, recibidos: 0, segundos: 0, voz: 0 },
});
export function completar(e) {
  const b = estadoInicial(), r = { ...b, ...(e || {}) };
  r.cfg = { ...b.cfg, ...(e?.cfg || {}) }; r.director = { ...b.director, ...(e?.director || {}) }; r.uso = { ...b.uso, ...(e?.uso || {}) }; r.seguridad = { ...b.seguridad, ...(e?.seguridad || {}) };
  for (const k of ['pjs', 'pistas', 'fichas', 'notas', 'improvisado', 'resumenes', 'consultas', 'turnos', 'registro', 'dados']) if (!Array.isArray(r[k])) r[k] = [];
  for (const k of ['salas', 'pnj', 'relojes']) if (!r[k] || typeof r[k] !== 'object') r[k] = {};
  return r;
}
export const pjNuevo = (i, clase = 'Guerrero', especie = 'Humano') => ({ id: 'pj' + Date.now().toString(36) + i, nombre: '', jugador: '', clase, especie, nivel: 1, pg: 10, pgMax: 10, ca: 12, cond: [], mods: {}, director: false, callado: 0, cosas: [] });

/* ---------- palabras vedadas ----------
   La lista viene en el archivo de máster, nunca en esta web. Mientras el director no lo levante, lo que salga a la pantalla
   o a los altavoces pasa por aquí: tapa la palabra y sus derivadas, con o sin tildes y en mayúsculas o minúsculas. */
export function crearFiltro(vedado = []) {
  const res = vedado.filter(w => typeof w === 'string' && w.trim().length >= 4).map(w => {
    const limpia = w.trim().normalize('NFD').replace(/[̀-ͯ]/g, ''), raiz = limpia.slice(0, Math.max(5, limpia.length - 2));
    return new RegExp([...raiz].map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\\u0300-\\u036f]*').join('') + '[\\p{L}\\u0300-\\u036f]*', 'giu');
  });
  const largo = Math.max(0, ...vedado.map(w => String(w).length));
  const filtrar = texto => { if (!res.length || !texto) return { texto: texto ?? '', tocado: false }; let tocado = false, n = String(texto).normalize('NFD'); for (const r of res) n = n.replace(r, () => { tocado = true; return '…'; }); return { texto: tocado ? n.normalize('NFC') : String(texto), tocado }; };
  filtrar.largo = largo;
  return filtrar;
}

/* ---------- dados ---------- */
export function leerDados(expr) {
  const m = /^\s*(\d*)\s*d\s*(\d+)\s*([+-]\s*\d+)?\s*$/i.exec(String(expr ?? '').replace(/−/g, '-'));
  if (!m) return null;
  const n = Math.min(40, Math.max(1, +(m[1] || 1))), caras = Math.min(1000, Math.max(2, +m[2])), mod = m[3] ? +m[3].replace(/\s/g, '') : 0;
  return { n, caras, mod, texto: `${n}d${caras}${mod ? (mod > 0 ? '+' : '') + mod : ''}` };
}
const azar = caras => { const b = new Uint32Array(1), tope = Math.floor(0x100000000 / caras) * caras; do crypto.getRandomValues(b); while (b[0] >= tope); return 1 + b[0] % caras; };   // sin sesgo: los dados de la mesa no pueden ser peores que los de verdad
export function tirar(d, ventaja) {
  const una = () => Array.from({ length: d.n }, () => azar(d.caras));
  let caras = una(), descartada = null;
  if (ventaja && d.n === 1) { const otra = una(), mejor = ventaja === 'ventaja' ? Math.max(caras[0], otra[0]) : Math.min(caras[0], otra[0]); descartada = caras[0] === mejor ? otra[0] : caras[0]; caras = [mejor]; }
  const dado = caras.reduce((a, b) => a + b, 0);
  return { caras, descartada, dado, total: dado + d.mod };
}

export const hora12 = v => { const m = Math.round((((v % 24) + 24) % 24) * 60), hh = Math.floor(m / 60) % 24; return String(hh).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
export const recortar = (lista, n) => { if (lista.length > n) lista.splice(0, lista.length - n); return lista; };
export const limpiarEntrada = t => String(t ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 700);   // lo que escribe un jugador no puede traer etiquetas de bloque
export const sinTildes = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
