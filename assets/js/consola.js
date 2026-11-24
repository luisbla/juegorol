// consola.js — la consola del director: el canal privado con el narrador.
// Se abre en otro dispositivo (el móvil) con la misma cuenta que la mesa. Lee la partida del rincón privado de esa cuenta
// y deja allí las órdenes; la mesa las recoge. Aquí no hay mapa ni archivo de máster: solo lo que la mesa ha ido guardando.
import { h, capacidades, documentos, MODELOS, ESFUERZOS, VOCES, completar, hora12, recortar } from './mesa-comun.js';

export async function iniciarConsola() {
  const raiz = document.querySelector('#consola'); raiz.hidden = false;
  raiz.replaceChildren(h('p', { class: 'con-aviso' }, 'Abriendo la consola…'));
  const cap = await capacidades(), docs = documentos(cap);
  if (!cap || !docs) { raiz.replaceChildren(h('p', { class: 'con-aviso' }, 'La consola necesita que entres en Claude con tu cuenta y que esta página pueda guardar datos. Ábrela desde tu lista de artefactos.')); return; }
  if (!cap.dueno) { raiz.replaceChildren(h('p', { class: 'con-aviso' }, 'La consola solo la puede abrir el dueño de esta página.')); return; }

  let est = null, visto = 0, vista = 'susurro', ordenes = [], enviando = false, fallo = '', lugares = [];
  try { const m = await (await fetch('assets/data/mundo.json')).json(); lugares = m.lugares.filter(l => !l.oculto).map(l => [l.id, l.nombre]); } catch { /* sin lista de lugares: el resto funciona */ }
  try { const s = await docs.director.get(); if (s.exists && Array.isArray(s.data()?.ordenes)) ordenes = structuredClone(s.data().ordenes); } catch { /* cola nueva */ }
  let cola = Promise.resolve();
  function mandar(o) {
    const id = Math.max(Date.now(), ...ordenes.map(x => x.id + 1)); ordenes.push({ id, ...o }); recortar(ordenes, 40);
    const copia = structuredClone(ordenes); enviando = true; pintar();
    cola = cola.then(() => docs.director.set({ t: Date.now(), ordenes: copia })).then(() => { fallo = ''; }, e => { fallo = 'No se ha podido enviar (' + (e?.code || 'error') + ').'; }).finally(() => { enviando = false; pintar(); });
  }
  let sinDatos = setTimeout(() => { if (!est) { fallo = 'La partida no llega todavía. ¿Está la mesa abierta con tu cuenta?'; pintar(); } }, 10000);
  docs.partida.onSnapshot(s => { clearTimeout(sinDatos); if (s.exists) { est = completar(structuredClone(s.data())); visto = Date.now(); if (fallo.startsWith('La partida no llega')) fallo = ''; } pintar(); }, e => { fallo = 'Se ha perdido la conexión con la partida (' + (e?.code || 'error') + '). Vuelve a abrir la consola.'; pintar(); });

  const texto = h('textarea', { rows: 4, placeholder: 'Lo que el Anciano tiene que saber o hacer. Los jugadores no lo ven.', 'aria-label': 'Mensaje para el Anciano' });
  const fija = h('input', { type: 'checkbox', id: 'conFija' }), ya = h('input', { type: 'checkbox', id: 'conYa' });
  const cuerpo = h('div', { class: 'con-cuerpo' }), pie = h('p', { class: 'con-pie', role: 'status' });
  const pestanas = h('nav', { class: 'con-pestanas', 'aria-label': 'Secciones de la consola' });
  raiz.replaceChildren(h('header', { class: 'con-cab' }, h('h1', {}, 'El Anciano · consola'), pie), pestanas, cuerpo);
  const boton = (t, hacer, clase = '') => h('button', { type: 'button', class: 'con-b ' + clase, onclick: hacer }, t);
  const elegir = (opciones, valor, alCambiar) => h('select', { onchange: ev => alCambiar(ev.target.value) }, ...opciones.map(o => { const [val, txt] = Array.isArray(o) ? o : [o, o]; return h('option', { value: val, selected: String(val) === String(valor) }, txt); }));
  const nombrePj = p => p.nombre || `${p.clase} ${p.especie}`;

  const VISTAS = {
    susurro() {
      const pend = est.consultas.filter(c => !c.respuesta).length + est.improvisado.filter(i => !i.veredicto).length;
      return [
        h('div', { class: 'con-estado' }, h('b', {}, est.pausa ? 'En pausa' : est.empezada ? 'Jugando' : 'Sin empezar'), ` · día ${est.mapa?.dia ?? '—'}, ${hora12(est.hora)} · ${lugares.find(l => l[0] === est.mapa?.grupo)?.[1] ?? 'sin situar'}`, est.conMaster ? '' : ' · falta el archivo de máster en la mesa'),
        texto,
        h('div', { class: 'con-fila' }, h('label', { for: 'conFija' }, fija, ' Mantener hasta que la quite'), h('label', { for: 'conYa' }, ya, ' Que lo aplique ya')),
        h('div', { class: 'con-fila' },
          boton('Susurrar al Anciano', () => { const t = texto.value.trim(); if (!t) return; mandar({ tipo: 'susurro', texto: t, fija: fija.checked, ya: ya.checked }); texto.value = ''; }, 'fuerte'),
          boton('Que lo diga tal cual', () => { const t = texto.value.trim(); if (!t) return; mandar({ tipo: 'decir', texto: t }); texto.value = ''; })),
        h('div', { class: 'con-fila' }, boton(est.pausa ? 'Quitar la pausa' : 'Pausa', () => mandar({ tipo: 'pausa', si: !est.pausa })), boton('Parar al Anciano', () => mandar({ tipo: 'parar' })), boton('Deshacer el último turno', () => mandar({ tipo: 'deshacer' }))),
        pend ? h('p', { class: 'con-nota fuerte' }, `Tienes ${pend} ${pend === 1 ? 'cosa pendiente' : 'cosas pendientes'} en «Consultas».`) : null,
        est.director.sueltas.length ? h('div', {}, h('h2', {}, 'Esperan al siguiente turno'), h('ul', {}, ...est.director.sueltas.map(t => h('li', {}, t)))) : null,
        est.director.fijas.length ? h('div', {}, h('h2', {}, 'Se mantienen'), h('ul', {}, ...est.director.fijas.map((t, i) => h('li', {}, t, ' ', boton('Quitar', () => mandar({ tipo: 'quitar_fija', i }), 'mini'))))) : null,
      ];
    },
    consultas() {
      const cons = est.consultas.filter(c => !c.respuesta), impr = est.improvisado.filter(i => !i.veredicto), hechas = est.consultas.filter(c => c.respuesta).slice(-5);
      return [
        h('h2', {}, 'El Anciano pregunta'),
        ...(cons.length ? cons.map(c => { const libre = h('input', { type: 'text', placeholder: 'Otra respuesta…', 'aria-label': 'Respuesta libre' }); return h('div', { class: 'con-tarjeta' }, h('p', {}, c.pregunta),
          h('div', { class: 'con-fila' }, ...c.opciones.map(o => boton(o, () => mandar({ tipo: 'respuesta', consulta: c.id, texto: o })))), h('div', { class: 'con-fila' }, libre, boton('Contestar', () => { if (libre.value.trim()) mandar({ tipo: 'respuesta', consulta: c.id, texto: libre.value.trim() }); }))); }) : [h('p', { class: 'con-nota' }, 'Nada pendiente.')]),
        h('h2', {}, 'Lo que ha improvisado'),
        ...(impr.length ? impr.map(i => { const por = h('input', { type: 'text', placeholder: 'Si no vale, por qué (opcional)', 'aria-label': 'Motivo' }); return h('div', { class: 'con-tarjeta' }, h('p', {}, i.texto), h('div', { class: 'con-fila' }, boton('Vale', () => mandar({ tipo: 'improvisado', improvisado: i.id, veredicto: 'vale' })), por, boton('No vale', () => mandar({ tipo: 'improvisado', improvisado: i.id, veredicto: 'no', texto: por.value.trim() })))); }) : [h('p', { class: 'con-nota' }, 'Nada por revisar. Lo que des por bueno, pásalo luego al archivo de máster.')]),
        hechas.length ? h('div', {}, h('h2', {}, 'Contestadas'), h('ul', {}, ...hechas.map(c => h('li', {}, c.pregunta, ' → ', h('b', {}, c.respuesta))))) : null,
        est.improvisado.some(i => i.veredicto === 'vale') ? h('div', {}, h('h2', {}, 'Improvisado que vale'), h('ul', {}, ...est.improvisado.filter(i => i.veredicto === 'vale').slice(-12).map(i => h('li', {}, i.texto)))) : null,
      ];
    },
    mesa() {
      const num = (valor, alCambiar, mas = {}) => h('input', { type: 'number', value: valor, onchange: ev => alCambiar(Math.round(+ev.target.value || 0)), ...mas });
      return [
        h('h2', {}, 'Dónde y cuándo'),
        h('div', { class: 'con-fila' }, h('label', {}, 'Día ', num(est.mapa?.dia ?? 1, v => mandar({ tipo: 'estado', campo: 'dia', valor: v }), { min: 1 })), h('label', {}, 'Hora ', num(Math.round(est.hora), v => mandar({ tipo: 'estado', campo: 'hora', valor: v }), { min: 0, max: 24 })), h('label', {}, 'Nivel ', num(est.nivel, v => mandar({ tipo: 'estado', campo: 'nivel', valor: v }), { min: 1, max: 20 }))),
        h('label', { class: 'con-ancho' }, 'El grupo está en ', elegir([['', '— sin situar —'], ...lugares], est.mapa?.grupo ?? '', v => { if (v) mandar({ tipo: 'estado', campo: 'grupo', valor: v }); })),
        h('label', { class: 'con-ancho con-veto' }, h('input', { type: 'checkbox', checked: est.veto_levantado, onchange: ev => mandar({ tipo: 'estado', campo: 'veto_levantado', valor: ev.target.checked }) }), ' Levantar el veto: el Anciano ya puede decir las palabras vedadas'),
        h('h2', {}, 'Personajes'),
        ...est.pjs.map(p => h('div', { class: 'con-pj' }, h('b', {}, nombrePj(p)), h('span', {}, `${p.pg}/${p.pgMax} PG · CA ${p.ca}${p.cond.length ? ' · ' + p.cond.join(', ') : ''}`),
          h('div', { class: 'con-fila' }, ...[-5, -1, 1, 5].map(n => boton((n > 0 ? '+' : '') + n, () => mandar({ tipo: 'pj', pj: p.id, campo: 'pg', valor: Math.max(0, Math.min(p.pgMax, p.pg + n)) }), 'mini')), p.cond.length ? boton('Quitar estados', () => mandar({ tipo: 'pj', pj: p.id, campo: 'cond', valor: [] }), 'mini') : null))),
        est.combate ? h('div', {}, h('h2', {}, `Combate · ronda ${est.combate.ronda}`), h('ol', {}, ...est.combate.orden.map((o, i) => h('li', { class: i === est.combate.turno ? 'toca' : '' }, `${o.nombre} (${o.ini})${o.pj ? '' : ` · ${o.pg}/${o.pgMax} PG, CA ${o.ca}`}`))), boton('Dar el combate por acabado', () => mandar({ tipo: 'estado', campo: 'combate', valor: null }))) : null,
        (est.frentes || []).length ? h('div', {}, h('h2', {}, 'Relojes de los frentes'), ...est.frentes.map(f => { const n = est.relojes[f.nombre] || 0; return h('div', { class: 'con-pj' }, h('b', {}, f.nombre), h('span', {}, `paso ${n} de ${f.pasos}`), h('div', { class: 'con-fila' }, boton('−', () => mandar({ tipo: 'reloj', frente: f.nombre, valor: Math.max(0, n - 1) }), 'mini'), boton('+', () => mandar({ tipo: 'reloj', frente: f.nombre, valor: Math.min(f.pasos, n + 1) }), 'mini'))); })) : null,
        est.pistas.length ? h('div', {}, h('h2', {}, 'Pistas y secretos revelados'), h('ul', {}, ...est.pistas.map(p => h('li', {}, h('b', {}, p.clave + ': '), p.nota, ` (día ${p.dia})`)))) : null,
        Object.keys(est.salas).length ? h('div', {}, h('h2', {}, 'Salas reveladas'), h('ul', {}, ...Object.entries(est.salas).map(([id, s]) => h('li', {}, h('b', {}, id + ': '), s.join(', '))))) : null,
        est.notas.length ? h('div', {}, h('h2', {}, 'Notas del Anciano'), h('ul', {}, ...est.notas.slice(-15).reverse().map(n => h('li', {}, `Día ${n.dia}: ${n.texto}`)))) : null,
      ];
    },
    registro() {
      const turnos = est.turnos.slice(-12).reverse();
      return [
        h('h2', {}, 'Últimos turnos'),
        ...(turnos.length ? turnos.map(t => h('div', { class: 'con-tarjeta' }, ...(t.de || []).map(l => h('p', { class: 'con-de' }, h('b', {}, l.quien + ': '), l.texto)), ...(t.dados || []).map(d => h('p', { class: 'con-dado' }, d)), t.anciano ? h('p', {}, t.anciano) : null,
          t.accionesDm?.length ? h('pre', {}, t.accionesDm.map(a => JSON.stringify(a)).join('\n')) : null)) : [h('p', { class: 'con-nota' }, 'Todavía no hay turnos.')]),
        h('h2', {}, 'Lo que ha pasado por debajo'), h('ul', { class: 'con-reg' }, ...est.registro.slice(-25).reverse().map(r => h('li', { class: r.tipo }, new Date(r.t).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) + ' · ' + r.texto))),
        est.resumenes.length ? h('div', {}, h('h2', {}, 'Resúmenes'), h('ul', {}, ...est.resumenes.slice(-6).reverse().map(r => h('li', {}, `Día ${r.dia}: ${r.texto}`)))) : null,
      ];
    },
    ajustes() {
      const cfg = (campo, valor) => mandar({ tipo: 'cfg', campo, valor });
      return [
        h('h2', {}, 'El narrador'),
        h('label', { class: 'con-ancho' }, 'Modelo ', elegir(MODELOS, est.cfg.modelo, v => cfg('modelo', v))), h('label', { class: 'con-ancho' }, 'Cuánto piensa ', elegir(ESFUERZOS, est.cfg.esfuerzo, v => cfg('esfuerzo', v))),
        h('p', { class: 'con-nota' }, 'Qué modelo ha contestado de verdad, y cuánto ha tardado, sale en «Registro».'),
        h('h2', {}, 'La voz'),
        h('label', { class: 'con-ancho' }, h('input', { type: 'checkbox', checked: est.cfg.voz, onchange: ev => cfg('voz', ev.target.checked) }), ' Leer en voz alta en la mesa'),
        h('label', { class: 'con-ancho' }, 'Voz del Anciano ', elegir(VOCES, est.cfg.vozNarrador, v => cfg('vozNarrador', v))), h('label', { class: 'con-ancho' }, 'Ritmo ', elegir([['0.75', 'Lento'], ['0.85', 'Pausado'], ['1', 'Normal'], ['1.15', 'Vivo']], est.cfg.ritmo, v => cfg('ritmo', +v))),
        h('h2', {}, 'Gasto de esta partida'),
        h('p', {}, `${est.uso.turnos} respuestas del Anciano · ${est.uso.enviados.toLocaleString('es')} caracteres enviados · ${est.uso.recibidos.toLocaleString('es')} recibidos · ${est.uso.segundos} s de espera en total.`),
        h('p', { class: 'con-nota' }, 'Cuánto supone eso de tu plan lo dice la página de uso de tu cuenta de Claude; aquí solo se cuenta lo que se manda.'),
      ];
    },
  };
  const NOMBRES = { susurro: 'Susurro', consultas: 'Consultas', mesa: 'Mesa', registro: 'Registro', ajustes: 'Ajustes' };

  function pintar() {
    const activo = document.activeElement, escribiendo = activo && cuerpo.contains(activo) && activo.matches('input[type=text], input[type=number], textarea, select');
    pie.textContent = fallo || (enviando ? 'Enviando…' : est ? `Partida al día (${new Date(visto).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' })})` : 'Esperando a la mesa…'); pie.classList.toggle('fallo', !!fallo);
    const pend = est ? est.consultas.filter(c => !c.respuesta).length + est.improvisado.filter(i => !i.veredicto).length : 0;
    pestanas.replaceChildren(...Object.keys(VISTAS).map(k => h('button', { type: 'button', 'aria-current': vista === k ? 'page' : null, onclick: () => { vista = k; pintar(true); } }, NOMBRES[k] + (k === 'consultas' && pend ? ` (${pend})` : ''))));
    if (!est) { cuerpo.replaceChildren(h('p', { class: 'con-aviso' }, 'Todavía no hay partida guardada. Abre la mesa en la pantalla grande, con esta misma cuenta, y carga el archivo de máster.')); return; }
    if (escribiendo && arguments[0] !== true) return;   // no se le quita el campo de las manos a quien está escribiendo
    cuerpo.replaceChildren(...VISTAS[vista]().filter(Boolean));
  }
  pintar();
}
