// anciano.js — el narrador, a la vista. Por delante, un retrato pintado en un medallón (crearRetrato); de reserva, por si la
// imagen no carga, un busto de la misma hechura que la gente del mapa (figuras.js), asomado por
// detrás del panel de la mesa: quieto y apoyado en el cayado cuando escucha, cabizbajo cuando piensa y gesticulando
// cuando habla. Tiene su propio lienzo pequeño, con fondo transparente, para no tocar el del mapa.
import * as THREE from 'three';
import { crearFigura } from './figuras.js';
import { azarDe } from './ruido.js';

// estado: función que devuelve 'reposo', 'piensa' o 'habla'
export function crearAnciano({ estado }) {
  const lienzo = document.createElement('canvas'); lienzo.className = 'mesa-anciano'; lienzo.setAttribute('aria-hidden', 'true');
  let render;
  try { render = new THREE.WebGLRenderer({ canvas: lienzo, antialias: true, alpha: true, powerPreference: 'low-power' }); } catch { return null; }   // sin un segundo contexto, la mesa sigue sin retrato
  render.setClearColor(0x000000, 0); render.toneMapping = THREE.ACESFilmicToneMapping; render.toneMappingExposure = 1.05;

  const escena = new THREE.Scene(), camara = new THREE.PerspectiveCamera(24, 1, 0.1, 30);
  const lumbre = new THREE.DirectionalLight(0xffd9a8, 2.7); lumbre.position.set(-2.2, 2.6, 3.4);     // como de candil, desde abajo a la izquierda
  const filo = new THREE.DirectionalLight(0x9db8e8, 1.5); filo.position.set(2.6, 3, -2.4);              // un filo frío por detrás, que lo despega del fondo
  escena.add(lumbre, filo, new THREE.HemisphereLight(0xcfd8e8, 0x3a3026, 0.75));

  // Sayo pardo hasta los pies, capucha, barba blanca hasta el pecho y un cayado en la zurda (la diestra queda libre para hablar con ella).
  const f = crearFigura({ tipo: 'monje', rnd: azarDe('el-anciano-de-alden'), color: 0x5a5144, colorTocado: 0x4a4238, piel: 0xd9a57c, pelo: 0xe9e4da, barba: 1.5, peinado: 'largo',
    tocado: 'capucha', largo: 0.9, cuerda: true, cinto: false, ancho: 0.9, barriga: 0, llevaI: 'cayado', talla: 1,
    cara: { ceja: 1.45, nariz: 0.04, ceno: 0.08, ojo: 0.95, mejilla: false, boca: 1.05 } });
  f.grupo.rotation.y = 0.32;   // un poco de perfil, mirando hacia el relato
  // la barba larga no viene de serie: es una pieza más, colgada del hueso de la cabeza para que se mueva con ella y caiga por delante de la capucha
  { f.malla.skeleton.pose(); f.grupo.updateMatrixWorld(true);
    const g = new THREE.CylinderGeometry(0.128, 0.034, 0.4, 7, 3); const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) { const y = pos.getY(i), w = 0.5 - y / 0.4; pos.setXYZ(i, pos.getX(i) * (1 + Math.sin(w * 3.1) * 0.12), y, pos.getZ(i) * 0.5 + w * 0.035); }   // aplastada, con algo de panza y la punta hacia fuera
    g.computeVertexNormals();
    const barba = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xe9e4da, roughness: 0.95, flatShading: true }));
    barba.position.set(0, 1.285, 0.2); f.malla.add(barba); f.grupo.updateMatrixWorld(true); f.h.cabeza.attach(barba); }
  escena.add(f.grupo);
  // encuadre: de medio pecho a la contera del cayado
  f.actualizar(0); escena.updateMatrixWorld(true);
  const alto = 2.02 * (f.opciones.talla ?? 1);
  const mira = new THREE.Vector3(0.12, alto - 0.5, 0), dist = 6.0;
  camara.position.set(mira.x - 0.6, mira.y + 0.14, dist); camara.lookAt(mira);

  const h = f.h, antes = f.huesos.map(b => b.quaternion.clone()), meta = new THREE.Quaternion();
  const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let ancho = 0, altoPx = 0, ultimo = 0, t0 = performance.now() / 1000, vivo = true, gesto = '';
  function ajustar() {
    const w = lienzo.clientWidth, a = lienzo.clientHeight; if (!w || !a || (w === ancho && a === altoPx)) return;
    ancho = w; altoPx = a; render.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); render.setSize(w, a, false); camara.aspect = w / a; camara.updateProjectionMatrix();
  }
  function cuadro(ahora) {
    if (!vivo) return; requestAnimationFrame(cuadro);
    if (document.hidden || !lienzo.offsetParent || ahora - ultimo < (quieto ? 240 : 33)) return;   // 30 cuadros por segundo le sobran; escondido, ninguno
    const dt = Math.min(0.25, (ahora - ultimo) / 1000); ultimo = ahora; ajustar(); if (!ancho) return;
    const t = ahora / 1000 - t0, e = estado();
    if (e !== gesto) { gesto = e; lienzo.dataset.gesto = e; }
    f.estado.brazos = e === 'habla' ? 'habla' : e === 'piensa' ? 'escucha' : 'reposo'; f.estado.ritmo = 0.8;
    f.actualizar(t);
    // encima de la postura, la vejez: espalda cargada y cabeza adelantada, y la zurda siempre en el cayado
    h.espina.rotation.x += 0.2; h.pecho.rotation.x += 0.1; h.cabeza.rotation.x -= 0.2;
    h.brazoI.rotation.set(-0.3, 0, 0.3); h.anteI.rotation.set(-1.25, 0, 0); h.manoI.rotation.set(0, 0.42, 0);
    if (e === 'piensa') { h.cabeza.rotation.x += 0.3; h.cabeza.rotation.y += Math.sin(t * 0.5) * 0.12; h.brazoD.rotation.set(-0.55, 0, 0.2); h.anteD.rotation.set(-1.9, 0, 0.5); }   // la mano a la barba
    else if (e === 'habla') { h.cabeza.rotation.x += Math.sin(t * 3.1) * 0.05; h.cabeza.rotation.y += Math.sin(t * 0.9) * 0.14; }
    else h.cabeza.rotation.y += Math.sin(t * 0.35) * 0.1;
    // los cambios de gesto se funden en vez de saltar
    const k = quieto ? 1 : 1 - Math.exp(-dt * 7);
    f.huesos.forEach((b, i) => { meta.copy(b.quaternion); b.quaternion.copy(antes[i]).slerp(meta, k); antes[i].copy(b.quaternion); });
    render.render(escena, camara);
  }
  requestAnimationFrame(cuadro);
  return { el: lienzo, parar() { vivo = false; try { render.dispose(); } catch { /* ya estaba */ } } };
}

// El retrato pintado: un medallón con el Anciano, en el mismo sitio. La imagen es fija; la vida se la da la hoja de estilos
// según el gesto (respira, le tiembla la luz del candil, se enciende cuando habla y se apaga un poco cuando piensa).
// alFallar: qué hacer si la imagen no llega (la mesa pone entonces el busto).
export function crearRetrato({ estado, src, alFallar }) {
  const caja = document.createElement('div'); caja.className = 'mesa-retrato'; caja.setAttribute('aria-hidden', 'true'); caja.dataset.gesto = 'reposo';
  const reloj = setInterval(() => { const e = estado(); if (caja.dataset.gesto !== e) caja.dataset.gesto = e; }, 160);
  const img = new Image(); img.alt = ''; img.decoding = 'async'; img.draggable = false;
  img.onerror = () => { clearInterval(reloj); caja.remove(); alFallar?.(); };
  const candil = document.createElement('i'); candil.className = 'candil';
  caja.append(img, candil); img.src = src;
  return { el: caja, parar() { clearInterval(reloj); } };
}

// El retrato de quien habla con la mesa: alguien del mundo a quien el Anciano está dando voz. Cuelga al lado del suyo, con el nombre
// al pie. Se cambia con poner(src, nombre) y se quita con poner(null). Si la imagen no carga, no se ve y ya está.
export function crearInterlocutor() {
  const caja = document.createElement('figure'); caja.className = 'mesa-retrato quien'; caja.setAttribute('aria-hidden', 'true'); caja.hidden = true;
  const img = new Image(); img.alt = ''; img.decoding = 'async'; img.draggable = false;
  const candil = document.createElement('i'); candil.className = 'candil';
  const pie = document.createElement('figcaption');
  let actual = '';
  img.onload = () => { if (!actual) return; caja.hidden = false; caja.classList.remove('entra'); void caja.offsetWidth; caja.classList.add('entra'); };
  img.onerror = () => { actual = ''; caja.hidden = true; };
  caja.append(img, candil, pie);
  return { el: caja, poner(src, nombre) { if (!src) { actual = ''; caja.hidden = true; return; } pie.textContent = nombre || ''; if (src === actual) return; actual = src; img.src = src; } };
}
