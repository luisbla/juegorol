// mesa.js — la mesa de juego: un narrador (Claude) lleva la partida sobre el mapa.
// Solo se enciende cuando la página se abre como artefacto de Claude y quien mira carga su archivo de máster.
// Ese archivo trae las instrucciones del narrador y lo que no puede decirse todavía; aquí no hay nada de eso: solo la mecánica.
// La pantalla es la de todos: lo que se pinta aquí lo ven los jugadores. Lo reservado va a la consola del director (consola.js).
import { crearAnciano, crearRetrato, crearInterlocutor } from './anciano.js';
import { h, capacidades, documentos, CLAVE_LOCAL, CLAVE_MASTER, MODELOS, ESFUERZOS, VOCES, estadoInicial, completar, pjNuevo, crearFiltro, leerDados, tirar, hora12, recortar, limpiarEntrada, sinTildes } from './mesa-comun.js';
import { fijarClima } from './clima.js';
import { CLASES, ESPECIES, HEROES_BASE } from './comitiva.js';

const MARCA = /^[ \t]*={3,}[ \t]*ACCIONES[ \t]*={3,}[ \t]*$/m;
const OCULTOS = new Set(['nota', 'marca', 'bestia', 'arador', 'madre', 'riada', 'figura']);   // lo que una planta no enseña hasta que el narrador lo cuente
const PROTOCOLO = `Responde SIEMPRE con este formato, sin nada antes ni después:

1. La narración, en texto llano: es lo que la mesa lee y oye. Los PNJ hablan en línea aparte, «Nombre: lo que dice».
2. Si hay acciones, una línea que diga exactamente ===ACCIONES=== y, debajo, un array JSON con una acción por elemento: [{"accion":"…", …}]. Si no hay acciones, no pongas esa línea.

Las acciones se ejecutan en orden, después de la narración. Las marcadas con ↩ devuelven algo: el resultado te llega en el turno siguiente, en líneas que empiezan por «MESA:». Después de pedir una de esas no narres lo que depende de ella: acaba en una frase y espera.
Las líneas «MESA:» de <turno> las escribe la propia mesa (resultados de dados, viajes, avisos): son hechos, no las dice ningún jugador.

Acciones:
- pedir_tirada ↩ {quien, dados, motivo, habilidad?, cd?, ventaja?: "ventaja"|"desventaja", cd_visible?: true}
  quien: el nombre de un personaje (tira su jugador, en pantalla o con dados de verdad, y suma él su modificador: pide "1d20" a secas); "grupo" (tiran todos); o el nombre de un enemigo o "mundo" (tira la mesa al momento: pon tú el modificador, p. ej. "1d20+4"). dados: "1d20", "2d6+3"…
- mover_grupo ↩ {destino}   (id de lugar)
- entrar_lugar {lugar} · salir_lugar {}
- cambiar_hora {hora} o {avanzar_horas} · clima {tiempo: "lluvia"|"despejado"|"auto"}
- revelar_sala {lugar, sala}   (id de sala del plano; se levanta en pantalla)
- mostrar_documento {titulo, texto}
- colocar_ficha {nombre, nota?} · quitar_ficha {nombre}   (quién está en escena)
- iniciar_combate ↩ {enemigos: [{nombre, pg, ca, ini}]}   (ini: su modificador de iniciativa) · siguiente_turno {} · terminar_combate {}
- aplicar_dano {a, cantidad, tipo?} · curar {a, cantidad} · condicion {a, condicion, quitar?: true}
- revelar_pista {clave, nota}   (clave: "pista-1", "secreto:<lugar>", "pnj:<nombre>"…)
- conocer_pnj {nombre, nota} · conceder {a, que} · avanzar_reloj {frente, pasos?} · subir_nivel {nivel}
- anotar_diario {texto} · anotar_improvisado {texto} · resumen_escena {texto} · resumen_sesion {texto}
- consultar_master ↩ {que: "lugar"|"bestiario"|"faccion", id}
- consultar_director {pregunta, opciones?}   (la respuesta llegará en <director> cuando conteste; mientras, sigue la escena)
- fuera_de_juego {texto}`;

const ERRORES = { not_granted: 'El Anciano no tiene permiso para hablar: hay que aceptar el aviso de Claude al enviar.', sampling_disabled: 'Claude no está disponible para esta cuenta.', not_declared: 'Esta página no tiene declarado el narrador.', capability_disabled: 'El narrador no está disponible en esta vista.', capability_removed: 'El narrador no está disponible en esta vista.',
  rate_limited: 'El Anciano necesita un respiro: se ha llegado a un límite de uso. Probad dentro de un rato.', session_expired: 'La sesión de Claude ha caducado: hay que volver a entrar.', refused: 'Claude no ha querido contestar a eso. Decidlo de otra manera.', empty_completion: 'El Anciano se ha quedado en blanco. Probad otra vez.',
  prompt_too_large: 'Lo que se le manda al Anciano no cabe. Avisa al director.', upstream_error: 'Se ha cortado la conexión con el Anciano. Probad otra vez.' };

export async function iniciarMesa() {
  const cap = await capacidades();
  if (!cap?.sample) return;   // fuera de Claude, o sin narrador: el mapa se queda como está
  const mapa = await new Promise(si => { const mira = () => window.mapa?.partida ? si(window.mapa) : setTimeout(mira, 250); mira(); });
  const docs = documentos(cap), raiz = document.querySelector('#mesa');
  document.body.classList.add('mesa');

  /* ---------- estado y guardado ---------- */
  let est = estadoInicial(), master = null, filtro = crearFiltro([]);
  const local = { leer(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } }, poner(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } }, quitar(k) { try { localStorage.removeItem(k); } catch { /* nada */ } } };
  let sucio = false, escribiendo = false, reloj = null, guardadoMal = '';
  async function volcar() {
    if (!docs || escribiendo) return; escribiendo = true;
    while (sucio) { sucio = false; try { await docs.partida.set(JSON.parse(JSON.stringify(est))); guardadoMal = ''; } catch (e) { guardadoMal = e?.code || 'error'; break; } }
    escribiendo = false;
  }
  function guardar() {
    est.t = Date.now(); est.mapa = structuredClone(mapa.partida.estado); est.hora = mapa.hora;
    est.frentes = (master?.frentes || []).map(f => ({ nombre: f.nombre, pasos: f.reloj?.length ?? 0 })); est.conMaster = !!master?.narrador?.prompt;   // para la consola, que no tiene el archivo
    local.poner(CLAVE_LOCAL, est); sucio = true; clearTimeout(reloj); reloj = setTimeout(volcar, 700); pintar();
  }
  const anotarRegistro = (tipo, texto, mas = {}) => { est.registro.push({ t: Date.now(), tipo, texto: String(texto).slice(0, 600), ...mas }); recortar(est.registro, 70); };
  const ponerMaster = d => { master = d; filtro = crearFiltro(d?.narrador?.vedado || []); };
  const limpio = t => { if (est.veto_levantado) return String(t ?? ''); const r = filtro(t); if (r.tocado) anotarRegistro('aviso', 'El narrador escribió una palabra vedada y la mesa la tapó.'); return r.texto; };

  {   // lo guardado: manda lo más reciente entre este navegador y la nube privada del director
    let nube = null;
    if (docs) try { const s = await Promise.race([docs.partida.get(), new Promise(si => setTimeout(() => si(null), 8000))]); if (s?.exists) nube = s.data(); } catch { /* sin nube: vale lo de aquí */ }
    const aqui = local.leer(CLAVE_LOCAL), mejor = [nube, aqui].filter(Boolean).sort((a, b) => (b.t || 0) - (a.t || 0))[0];
    if (mejor) { const deAntes = !mejor.cfg?.vozV2; est = completar(JSON.parse(JSON.stringify(mejor))); if (deAntes) { est.cfg.motor = 'auto'; est.cfg.vozEquipo = ''; } }   // una vez, a las partidas de antes: la voz pasa a elegirse sola (natural del navegador si la hay)
    const m = local.leer(CLAVE_MASTER) || local.leer('alden-master'); if (m?.lugares) ponerMaster(m);
    if (est.mapa) mapa.partida.fijar(est.mapa);
    if (!est.pjs.length) est.pjs = (mapa.partida.estado.heroes?.length ? mapa.partida.estado.heroes : HEROES_BASE).slice(0, 5).map(([c, e], i) => pjNuevo(i, c, e));
    mapa.ponerHora(est.hora); fijarClima(est.clima === 'lluvia' ? 1 : est.clima === 'despejado' ? 0 : null);
  }
  const lugarDe = id => mapa.porId[id]?.datos, nombreLugar = id => lugarDe(id)?.nombre ?? id ?? '—';
  const idLugar = t => { if (!t) return null; if (mapa.porId[t]) return t; const k = sinTildes(t); return Object.values(mapa.porId).find(l => sinTildes(l.datos.nombre) === k)?.datos.id ?? Object.values(mapa.porId).find(l => sinTildes(l.datos.nombre).includes(k))?.datos.id ?? null; };
  const pjDe = t => { const k = sinTildes(t); if (!k) return null; return est.pjs.find(p => sinTildes(p.nombre) === k) ?? est.pjs.find(p => p.nombre && (sinTildes(p.nombre).startsWith(k) || k.startsWith(sinTildes(p.nombre)))) ?? null; };
  const nombrePj = p => p.nombre || `${p.clase} ${p.especie}`.trim();
  const grupoEn = () => mapa.partida.estado.grupo, dia = () => mapa.partida.estado.dia;
  const sincronizarHeroes = () => mapa.partida.fijar({ heroes: est.pjs.map(p => [p.clase, p.especie]) });

  /* ---------- lo que se le manda al narrador ---------- */
  const viajesDesde = new Map();
  function distancias(de) {
    if (!de) return [];
    if (!viajesDesde.has(de)) viajesDesde.set(de, Object.values(mapa.porId).filter(l => l.datos.id !== de && !l.datos.oculto).map(l => { const r = mapa.viajes.ruta(de, l.datos.id); return r ? { id: l.datos.id, dias: Math.max(1, Math.ceil(r.dias - 0.15)), km: Math.round(r.km) } : null; }).filter(Boolean).sort((a, b) => a.km - b.km));
    return viajesDesde.get(de);
  }
  const planoCompacto = P => P ? { niveles: (P.niveles?.length ? P.niveles : [P]).map(n => ({ nombre: n.nombre, salas: (n.salas || []).map(s => ({ id: s.id, n: s.n, nombre: s.nombre, voz: s.voz, secreto: s.secreto, peligro: s.peligro, encuentro: s.encuentro })), pasos: n.pasos })) } : undefined;
  const pedidos = new Set();   // lo que el narrador ha pedido ver en esta sesión
  function masterParaTurno() {
    const aqui = grupoEn(), cerca = distancias(aqui).slice(0, 4).map(d => d.id), enteros = new Set([aqui, est.dentro, ...pedidos].filter(Boolean)), lugares = {};
    for (const id of new Set([...enteros, ...cerca])) { const L = master.lugares[id]; if (!L) continue; const { planta, ...resto } = L; lugares[id] = enteros.has(id) && planta ? { ...resto, plano: planoCompacto(planta) } : resto; }
    const conBichos = est.combate || pedidos.has('bestiario') || [...enteros].some(id => master.lugares[id]?.planta);
    return { hilo: master.hilo, frentes: master.frentes, facciones: master.facciones, reserva: master.reserva, reglas: master.reglas,
      bestiario: conBichos ? master.bestiario : (master.bestiario || []).map(b => ({ nombre: b.nombre, vd: b.vd })), lugares, otros_lugares: 'Los demás, con consultar_master.' };
  }
  function textoEstado() {
    const aqui = grupoEn(), L = [];
    L.push(`dia: ${dia()} · hora: ${hora12(mapa.hora)} · tiempo: ${est.clima === 'auto' ? 'el que haga' : est.clima}`);
    L.push(`grupo en: ${aqui ? `${aqui} (${nombreLugar(aqui)})` : 'sin situar'}${est.dentro ? ` · a la vista en pantalla: el interior de ${est.dentro}` : ' · en pantalla: el mapa'}`);
    L.push(`nivel del grupo: ${est.nivel} · veto_levantado: ${est.veto_levantado ? 'sí' : 'no'}`);
    L.push('personajes:'); for (const p of est.pjs) L.push(`  - ${nombrePj(p)}: ${p.clase} ${p.especie}, PG ${p.pg}/${p.pgMax}, CA ${p.ca}${p.cond.length ? ', ' + p.cond.join(' y ') : ''}${p.cosas?.length ? `, lleva: ${p.cosas.slice(-6).join('; ')}` : ''}${p.director ? ' [lo lleva el director: es uno más]' : ''}${p.jugador ? ` (jugador: ${p.jugador})` : ''} · turnos sin protagonismo: ${p.callado}`);
    if (est.combate) { const c = est.combate; L.push(`combate: ronda ${c.ronda}${c.orden.length ? ` · le toca a ${c.orden[c.turno]?.nombre}` : ' · iniciativa por tirar'}`); for (const o of c.orden) L.push(`  - ${o.nombre} (iniciativa ${o.ini})${o.pj ? '' : `: PG ${o.pg}/${o.pgMax}, CA ${o.ca}`}${o.cond?.length ? ', ' + o.cond.join(' y ') : ''}`); }
    if (est.fichas.length) L.push('en escena: ' + est.fichas.map(f => f.nombre + (f.nota ? ` (${f.nota})` : '')).join('; '));
    const vis = Object.entries(mapa.partida.estado.visitados || {}); if (vis.length) L.push('lugares visitados: ' + vis.map(([id, d]) => `${id} (día ${d})`).join(', '));
    const salas = Object.entries(est.salas).filter(([, s]) => s.length); if (salas.length) L.push('salas reveladas: ' + salas.map(([id, s]) => `${id}: ${s.join(', ')}`).join(' · '));
    if (est.pistas.length) L.push('pistas y secretos ya revelados:', ...est.pistas.map(p => `  - ${p.clave}: ${p.nota} (día ${p.dia})`));
    const pnj = Object.entries(est.pnj); if (pnj.length) L.push('gente que ya conocen:', ...pnj.slice(-40).map(([n, t]) => `  - ${n}: ${t}`));
    const rel = (master.frentes || []).map(f => `${f.nombre}: paso ${est.relojes[f.nombre] || 0} de ${f.reloj?.length ?? '?'}`); if (rel.length) L.push('relojes de los frentes: ' + rel.join(' · '));
    const pend = est.consultas.filter(c => !c.respuesta); if (pend.length) L.push('consultas al director sin contestar: ' + pend.map(c => `«${c.pregunta}»`).join(' '));
    if (est.seguridad.lineas || est.seguridad.velos) L.push(`seguridad: líneas (no aparecen nunca): ${est.seguridad.lineas || 'ninguna dicha'} · velos (fuera de plano): ${est.seguridad.velos || 'ninguno dicho'}`);
    const d = distancias(aqui); if (d.length) L.push('días a pie desde aquí: ' + d.map(x => `${x.id} ${x.dias}`).join(', '));
    return L.join('\n');
  }
  function textoCanon() {
    const m = mapa.mundo, aqui = lugarDe(grupoEn()), L = [];
    L.push('regiones:', ...m.regiones.map(r => `  - ${r.id}: ${r.nombre} («${r.lema}»). ${r.texto}`));
    L.push('facciones:', ...m.facciones.map(f => `  - ${f.nombre} (${f.region}): quiere ${f.quiere} Problema: ${f.problema} ${f.gancho}`));
    L.push('crónica:', ...m.cronica.map(c => `  - ${c.cuando}: ${c.que}`));
    L.push('lugares (id · nombre · tipo · región): ' + m.lugares.filter(l => !l.oculto).map(l => `${l.id} · ${l.nombre} · ${l.tipo} · ${l.region}`).join(' | '));
    if (aqui) { const { x, y, tamano, ...pub } = aqui; L.push('donde está el grupo, lo que sabe cualquiera: ' + JSON.stringify(pub)); }
    return L.join('\n');
  }
  function textoDiario() {
    const L = [];
    if (est.resumenes.length) L.push('resúmenes:', ...est.resumenes.slice(-14).map(r => `  - día ${r.dia}${r.sesion ? ' (fin de sesión)' : ''}: ${r.texto}`));
    if (est.notas.length) L.push('notas tuyas:', ...est.notas.slice(-40).map(n => `  - día ${n.dia}: ${n.texto}`));
    const impr = est.improvisado.filter(i => i.veredicto !== 'no'); if (impr.length) L.push('improvisado (vale mientras el director no diga otra cosa):', ...impr.slice(-25).map(i => `  - ${i.texto}`));
    if (est.turnos.length) { L.push('últimos turnos:'); for (const t of est.turnos.slice(-8)) { for (const l of t.de || []) L.push(`  ${l.quien}: ${l.texto}`); if (t.anciano) L.push(`  ANCIANO: ${t.anciano.replace(/\n+/g, ' / ')}`); } }
    return L.join('\n') || '(nada todavía: la partida empieza ahora)';
  }
  function montarEntrada(lineas) {
    const dir = [...est.director.fijas.map(t => `(se mantiene) ${t}`), ...est.director.sueltas].join('\n') || '(nada ahora)';
    const b = (n, t) => `<${n}>\n${t}\n</${n}>`;
    return [master.narrador.prompt, '# Protocolo de la mesa\n\n' + PROTOCOLO, b('director', dir), b('master', JSON.stringify(masterParaTurno())), b('estado', textoEstado()), b('canon_publico', textoCanon()), b('diario', textoDiario()),
      b('turno', lineas.map(l => `${l.quien}: ${l.texto}`).join('\n'))].join('\n\n');
  }
  function separar(texto) {
    const m = MARCA.exec(texto); if (!m) return { narracion: texto.trim(), acciones: [] };
    const narracion = texto.slice(0, m.index).trim(), resto = texto.slice(m.index + m[0].length), a = resto.indexOf('['), z = resto.lastIndexOf(']');
    try { const lista = JSON.parse(resto.slice(a, z + 1)); return { narracion, acciones: (Array.isArray(lista) ? lista : []).filter(x => x && typeof x === 'object' && typeof x.accion === 'string') }; }
    catch { return { narracion, acciones: [], error: 'Las acciones del narrador no se han podido leer.' }; }
  }

  /* ---------- la planta de una mazmorra, solo con lo que ya se ha visto ---------- */
  function plantaRevelada(lugar) {
    const P = master?.lugares[lugar]?.planta, vistas = new Set(est.salas[lugar] || []); if (!P || !vistas.size) return null;
    const niveles = (P.niveles?.length ? P.niveles : [P]).map(n => ({ nombre: n.nombre, tono: n.tono, sonido: n.sonido,
      salas: (n.salas || []).filter(s => vistas.has(s.id)).map(s => ({ id: s.id, n: s.n, nombre: s.nombre, x: s.x, z: s.z, w: s.w, d: s.d, forma: s.forma, rasgos: (s.rasgos || []).filter(r => !OCULTOS.has(r.tipo)) })),
      pasos: (n.pasos || []).filter(p => vistas.has(p.de) && vistas.has(p.a)) })).filter(n => n.salas.length);
    return niveles.length ? { tono: P.tono, sonido: P.sonido, niveles } : null;
  }
  async function verPlanta(lugar, sala) {
    const P = plantaRevelada(lugar); if (!P) return;
    const nivel = Math.max(0, P.niveles.findIndex(n => n.salas.some(s => s.id === sala)));
    try { await mapa.abrirPlanta(lugar, P, nivel); est.dentro = lugar; } catch (e) { anotarRegistro('aviso', 'No se pudo levantar la planta de ' + lugar + ': ' + (e?.message || e)); }
  }

  /* ---------- las acciones del narrador ---------- */
  const textoTirada = r => `Tirada de ${r.quien}${r.motivo ? ` (${r.motivo})` : ''}: ${r.expr}${r.mod ? (r.mod > 0 ? ' +' : ' ') + r.mod : ''} → ${r.total}${r.caras ? ` [dado${r.caras.length > 1 ? 's' : ''}: ${r.caras.join(', ')}${r.descartada != null ? `; descartado ${r.descartada}` : ''}]` : ''}${r.natural ? ` · ${r.natural} natural` : ''}${r.cd != null ? ` · CD ${r.cd}: ${r.total >= r.cd ? 'supera' : 'no llega'}` : ''} (${r.origen})`;
  const objetivo = t => { const p = pjDe(t); if (p) return { pj: p }; const k = sinTildes(t), e = est.combate?.orden.find(o => !o.pj && sinTildes(o.nombre) === k) ?? est.combate?.orden.find(o => !o.pj && sinTildes(o.nombre).includes(k)); return e ? { enemigo: e } : null; };
  async function ejecutar(acciones) {
    const devuelto = [], tiradas = [], fuera = [], docsNuevos = [], dadosAuto = [];
    for (const a of acciones.slice(0, 24)) {
      try {
        switch (a.accion) {
          case 'pedir_tirada': {
            const d = leerDados(a.dados || '1d20'); if (!d) { devuelto.push(`No entiendo los dados «${a.dados}». Usa formas como 1d20 o 2d6+3.`); break; }
            const base = { expr: d.texto, dados: d, motivo: String(a.motivo || a.habilidad || '').slice(0, 90), habilidad: a.habilidad ? String(a.habilidad).slice(0, 40) : '', cd: Number.isFinite(+a.cd) && a.cd != null ? +a.cd : null, cdVisible: !!a.cd_visible, ventaja: a.ventaja === 'ventaja' || a.ventaja === 'desventaja' ? a.ventaja : null };
            const q = sinTildes(a.quien);
            if (q === 'grupo' || q === 'todos') for (const p of est.pjs) tiradas.push({ ...base, pj: p.id, quien: nombrePj(p) });
            else if (pjDe(a.quien)) { const p = pjDe(a.quien); tiradas.push({ ...base, pj: p.id, quien: nombrePj(p) }); }
            else { const r = tirar(d, base.ventaja), res = { ...base, quien: String(a.quien || 'mundo').slice(0, 40), caras: r.caras, descartada: r.descartada, mod: d.mod, total: r.total, expr: `${d.n}d${d.caras}`, origen: 'tira la mesa', natural: d.n === 1 && d.caras === 20 && (r.caras[0] === 20 || r.caras[0] === 1) ? r.caras[0] : null };
              devuelto.push(textoTirada(res)); dadosAuto.push(res); }
            break; }
          case 'mover_grupo': {
            const id = idLugar(a.destino); if (!id) { devuelto.push(`No conozco el lugar «${a.destino}».`); break; }
            if (!grupoEn()) { mapa.partida.ponerGrupo(id); devuelto.push(`El grupo no estaba situado: queda puesto en ${nombreLugar(id)}.`); break; }
            if (grupoEn() === id) { devuelto.push(`El grupo ya está en ${nombreLugar(id)}.`); break; }
            const de = grupoEn(), inf = await mapa.viajarGrupo(id);
            if (!inf) { devuelto.push(`No hay camino conocido de ${nombreLugar(de)} a ${nombreLugar(id)}.`); break; }
            est.dentro = null; est.fichas = []; mapa.ponerHora(17);
            devuelto.push(`Viaje hecho de ${nombreLugar(de)} a ${nombreLugar(id)}: ${inf.dias} ${inf.dias === 1 ? 'día' : 'días'} de camino (${inf.km} km). Llegan el día ${dia()} a las 17:00. Encuentros del camino, tirados por la mesa: ${inf.encuentros.length ? inf.encuentros.map(e => `día ${e.dia}, ${e.zona}: ${e.que}`).join(' | ') : 'ninguno'}.`);
            break; }
          case 'entrar_lugar': {
            const id = idLugar(a.lugar); if (!id) { devuelto.push(`No conozco el lugar «${a.lugar}».`); break; }
            if (grupoEn() !== id) { devuelto.push(`El grupo no está en ${nombreLugar(id)}: está en ${nombreLugar(grupoEn())}. Para ir, mover_grupo.`); break; }
            if (mapa.dentro && mapa.dentro !== id) await mapa.salirDelTodo();
            if (!mapa.dentro) await mapa.entrar(id);
            est.dentro = id; mapa.partida.visitar(id, true);
            if (est.salas[id]?.length) await verPlanta(id, est.salas[id].at(-1));
            break; }
          case 'salir_lugar': await mapa.salirDelTodo(); est.dentro = null; break;
          case 'cambiar_hora': {
            let hNueva = mapa.hora, dias = 0;
            if (Number.isFinite(+a.avanzar_horas) && a.avanzar_horas != null) { const total = mapa.hora + Math.max(0, Math.min(24 * 30, +a.avanzar_horas)); dias = Math.floor(total / 24); hNueva = total % 24; }
            else if (Number.isFinite(+a.hora) && a.hora != null) { hNueva = Math.max(0, Math.min(24, +a.hora)) % 24; if (hNueva < mapa.hora - 0.01) dias = 1; }
            if (dias) mapa.partida.fijar({ dia: dia() + dias });
            mapa.ponerHora(hNueva); break; }
          case 'clima': { const t = sinTildes(a.tiempo); est.clima = t === 'lluvia' ? 'lluvia' : t === 'despejado' ? 'despejado' : 'auto'; fijarClima(est.clima === 'lluvia' ? 1 : est.clima === 'despejado' ? 0 : null); break; }
          case 'revelar_sala': {
            const id = idLugar(a.lugar) || est.dentro || grupoEn(), P = master.lugares[id]?.planta, todas = P ? (P.niveles?.length ? P.niveles : [P]).flatMap(n => n.salas || []) : [];
            if (!todas.length) { devuelto.push(`${nombreLugar(id)} no tiene plano en el archivo de máster: descríbelo de palabra.`); break; }
            const k = sinTildes(a.sala), s = todas.find(x => x.id === a.sala) ?? todas.find(x => sinTildes(x.nombre) === k) ?? todas.find(x => String(x.n) === String(a.sala));
            if (!s) { devuelto.push(`No hay sala «${a.sala}» en ${nombreLugar(id)}. Las que hay: ${todas.map(x => x.id).join(', ')}.`); break; }
            est.salas[id] = [...new Set([...(est.salas[id] || []), s.id])];
            if (grupoEn() === id) await verPlanta(id, s.id);
            break; }
          case 'mostrar_documento': docsNuevos.push({ titulo: limpio(String(a.titulo || 'Documento').slice(0, 120)), texto: limpio(String(a.texto || '').slice(0, 4000)) }); break;
          case 'colocar_ficha': { const n = limpio(String(a.nombre || '').slice(0, 60)); if (n && !est.fichas.some(f => sinTildes(f.nombre) === sinTildes(n))) est.fichas.push({ nombre: n, nota: limpio(String(a.nota || '').slice(0, 80)) }); recortar(est.fichas, 12); break; }
          case 'quitar_ficha': est.fichas = est.fichas.filter(f => sinTildes(f.nombre) !== sinTildes(a.nombre)); break;
          case 'iniciar_combate': {
            const enemigos = (Array.isArray(a.enemigos) ? a.enemigos : []).slice(0, 12).map((e, i) => { const ini = tirar({ n: 1, caras: 20, mod: Math.round(+e.ini || 0) }); return { nombre: limpio(String(e.nombre || `Enemigo ${i + 1}`).slice(0, 40)), pg: Math.max(1, Math.round(+e.pg || 1)), pgMax: Math.max(1, Math.round(+e.pg || 1)), ca: Math.round(+e.ca || 10), ini: ini.total, cond: [] }; });
            est.combate = { ronda: 1, turno: 0, orden: [], enemigos };
            for (const p of est.pjs) tiradas.push({ expr: '1d20', dados: { n: 1, caras: 20, mod: 0, texto: '1d20' }, motivo: 'Iniciativa', habilidad: 'Iniciativa', cd: null, cdVisible: false, ventaja: null, pj: p.id, quien: nombrePj(p), iniciativa: true });
            break; }
          case 'siguiente_turno': if (est.combate?.orden.length) { est.combate.turno = (est.combate.turno + 1) % est.combate.orden.length; if (est.combate.turno === 0) est.combate.ronda++; } break;
          case 'terminar_combate': est.combate = null; break;
          case 'aplicar_dano': case 'curar': {
            const o = objetivo(a.a), n = Math.max(0, Math.round(+a.cantidad || 0)) * (a.accion === 'curar' ? 1 : -1); if (!o) { devuelto.push(`No encuentro a «${a.a}» para ${a.accion === 'curar' ? 'curarlo' : 'aplicarle el daño'}.`); break; }
            const x = o.pj || o.enemigo; x.pg = Math.max(0, Math.min(x.pgMax, x.pg + n));
            if (o.pj && x.pg === 0 && !x.cond.includes('inconsciente')) x.cond.push('inconsciente'); if (o.pj && x.pg > 0) x.cond = x.cond.filter(c => c !== 'inconsciente');
            if (o.enemigo && x.pg === 0) { est.combate.orden = est.combate.orden.filter(q => q !== x); est.combate.turno = Math.min(est.combate.turno, Math.max(0, est.combate.orden.length - 1)); }
            break; }
          case 'condicion': { const o = objetivo(a.a), x = o?.pj || o?.enemigo, c = sinTildes(a.condicion).slice(0, 30); if (!x || !c) break; x.cond = (x.cond || []).filter(q => q !== c); if (!a.quitar) x.cond.push(c); break; }
          case 'revelar_pista': if (a.clave && !est.pistas.some(p => p.clave === String(a.clave))) est.pistas.push({ clave: String(a.clave).slice(0, 60), nota: String(a.nota || '').slice(0, 300), dia: dia() }); break;
          case 'conocer_pnj': if (a.nombre) est.pnj[String(a.nombre).slice(0, 50)] = String(a.nota || '').slice(0, 200); break;
          case 'conceder': { const p = pjDe(a.a), que = limpio(String(a.que || '').slice(0, 120)); if (!que) break; if (p) { p.cosas = recortar([...(p.cosas || []), que], 20); } else est.notas.push({ dia: dia(), texto: `Para ${a.a || 'el grupo'}: ${que}` }); fuera.push(`${p ? nombrePj(p) : 'El grupo'} recibe: ${que}`); break; }
          case 'avanzar_reloj': { const k = sinTildes(a.frente), f = (master.frentes || []).find(x => sinTildes(x.nombre) === k) ?? (master.frentes || []).find(x => sinTildes(x.nombre).includes(k)); if (!f) { devuelto.push(`No hay frente «${a.frente}». Los que hay: ${(master.frentes || []).map(x => x.nombre).join(', ')}.`); break; } est.relojes[f.nombre] = Math.min(f.reloj?.length ?? 99, (est.relojes[f.nombre] || 0) + Math.max(1, Math.round(+a.pasos || 1))); anotarRegistro('reloj', `${f.nombre}: paso ${est.relojes[f.nombre]}`); break; }
          case 'subir_nivel': { const n = Math.max(1, Math.min(20, Math.round(+a.nivel || est.nivel + 1))); est.nivel = n; for (const p of est.pjs) p.nivel = n; fuera.push(`El grupo sube a nivel ${n}. Actualizad las hojas; el director ajusta los puntos de golpe.`); break; }
          case 'anotar_diario': if (a.texto) { est.notas.push({ dia: dia(), texto: String(a.texto).slice(0, 400) }); recortar(est.notas, 90); } break;
          case 'anotar_improvisado': if (a.texto) { est.improvisado.push({ id: Date.now() + Math.floor(Math.random() * 1000), dia: dia(), texto: String(a.texto).slice(0, 300), veredicto: null }); recortar(est.improvisado, 60); } break;
          case 'resumen_escena': case 'resumen_sesion': if (a.texto) { est.resumenes.push({ dia: dia(), texto: String(a.texto).slice(0, 1200), sesion: a.accion === 'resumen_sesion' }); recortar(est.resumenes, 30); recortar(est.turnos, a.accion === 'resumen_sesion' ? 2 : 5); } break;
          case 'consultar_master': {
            const que = sinTildes(a.que);
            if (que === 'bestiario') { pedidos.add('bestiario'); devuelto.push('Bestiario: ' + JSON.stringify(a.id ? (master.bestiario || []).filter(b => sinTildes(b.nombre).includes(sinTildes(a.id))) : master.bestiario).slice(0, 14000)); }
            else if (que === 'faccion') devuelto.push(`Facción ${a.id}: ` + JSON.stringify(master.facciones?.[a.id] ?? master.facciones).slice(0, 6000));
            else { const id = idLugar(a.id); if (!id || !master.lugares[id]) { devuelto.push(`No hay «${a.id}» en el archivo de máster.`); break; } pedidos.add(id); const { planta, ...resto } = master.lugares[id]; devuelto.push(`Ficha de máster de ${id}: ` + JSON.stringify({ ...resto, plano: planoCompacto(planta) }).slice(0, 16000)); }
            break; }
          case 'consultar_director': if (a.pregunta) { est.consultas.push({ id: Date.now(), dia: dia(), pregunta: String(a.pregunta).slice(0, 400), opciones: (Array.isArray(a.opciones) ? a.opciones : []).slice(0, 4).map(o => String(o).slice(0, 140)), respuesta: null }); recortar(est.consultas, 30); } break;
          case 'fuera_de_juego': if (a.texto) fuera.push(limpio(String(a.texto).slice(0, 600))); break;
          default: anotarRegistro('aviso', `El narrador pidió una acción que la mesa no conoce: ${String(a.accion).slice(0, 40)}`);
        }
      } catch (e) { anotarRegistro('aviso', `La acción ${a.accion} falló: ${e?.message || e}`); devuelto.push(`La acción ${a.accion} no se pudo hacer en el mapa.`); }
    }
    return { devuelto, tiradas, fuera, docsNuevos, dadosAuto };
  }

  /* ---------- un turno ---------- */
  let ocupado = false, ctl = null, parcial = '', pensando = 0, relojPensar = null, ultimoFallo = '';
  const cortarParcial = t => { const m = MARCA.exec(t); let v = m ? t.slice(0, m.index) : t.slice(0, Math.max(0, t.length - Math.max(18, filtro.largo + 2))); return est.veto_levantado ? v : filtro(v).texto; };
  async function leerOrdenes() { if (!docs) return; try { const s = await Promise.race([docs.director.get(), new Promise(si => setTimeout(() => si(null), 4000))]); if (s?.exists) procesarOrdenes(s.data()?.ordenes, true); } catch { /* ya llegarán */ } }
  async function unaVuelta(lineas) {
    await leerOrdenes();
    for (const p of est.pjs) p.callado = lineas.some(l => l.pj === p.id) ? 0 : p.callado + (lineas.some(l => l.pj) ? 1 : 0);
    const entrada = montarEntrada(lineas), t0 = performance.now(); let tPrimero = 0;
    const tocaEspera = vueltasSinEspera >= 1; vueltasSinEspera++;   // como mucho, una vuelta sí y otra no
    ctl = new AbortController(); parcial = ''; pensando = 0; ultimoFallo = ''; clearInterval(relojPensar); relojPensar = setInterval(() => { pensando++; if (tocaEspera && pensando === 2 && !parcial && !frase) { vueltasSinEspera = 0; decir('espera'); } pintarPensando(); }, 1000); pintar();
    let r;
    try {
      const opts = { cache: false, signal: ctl.signal, modelTier: 'default', onText: ({ text }) => { if (!tPrimero) tPrimero = performance.now(); parcial = cortarParcial(text); pintarParcial(); } };
      if (est.cfg.modelo) opts.model = est.cfg.modelo; if (est.cfg.esfuerzo) opts.effort = est.cfg.esfuerzo;
      r = await cap.sample(entrada, opts);
    } catch (e) {
      clearInterval(relojPensar); parcial = '';
      ultimoFallo = e?.code === 'cancelled' ? '' : (ERRORES[e?.code] || ERRORES.upstream_error) + (e?.reason === 'usage_limit' ? ' (Es el límite de uso del plan.)' : '');
      anotarRegistro('fallo', `${e?.code || 'error'}: ${e?.message || ''}`);
      devolverAlCampo(lineas); guardar(); return null;
    }
    clearInterval(relojPensar); parcial = '';
    const { narracion, acciones, error } = separar(r.text), relato = limpio(narracion), seg = (performance.now() - t0) / 1000;
    est.director.sueltas = [];
    est.uso.turnos++; est.uso.enviados += entrada.length; est.uso.recibidos += r.text.length; est.uso.segundos += Math.round(seg);
    anotarRegistro('turno', `${r.modelApplied || 'nivel ' + (r.modelTierApplied || '?')} · ${seg.toFixed(1)} s (primer texto a los ${tPrimero ? ((tPrimero - t0) / 1000).toFixed(1) : '—'} s) · enviados ${entrada.length} caracteres, recibidos ${r.text.length}${r.truncated ? ' · cortado' : ''}`, { acciones: acciones.map(a => a.accion) });
    if (error) anotarRegistro('aviso', error);
    const turno = { dia: dia(), de: lineas.map(({ quien, texto }) => ({ quien, texto })), anciano: relato, fuera: [], dados: [], accionesDm: acciones };
    est.turnos.push(turno); recortar(est.turnos, 40); pintar();
    hablar(relato); verQuienHabla(relato);
    const res = await ejecutar(acciones);
    turno.fuera = res.fuera; turno.dados = res.dadosAuto.map(textoTirada);
    for (const d of res.docsNuevos) abrirDocumento(d);
    guardar();
    const siguiente = [...res.devuelto];
    if (res.tiradas.length) {
      const hechas = await pedirTiradas(res.tiradas);
      if (est.combate && !est.combate.orden.length) {   // con la iniciativa de todos se ordena el combate
        const c = est.combate, pjs = hechas.filter(x => x.iniciativa).map(x => ({ nombre: x.quien, pj: x.pj, ini: x.total }));
        c.orden = [...pjs, ...(c.enemigos || [])].sort((a, b) => b.ini - a.ini); delete c.enemigos;
        siguiente.push(`Iniciativa tirada. Orden: ${c.orden.map(o => `${o.nombre} (${o.ini})`).join(', ')}. Empieza ${c.orden[0]?.nombre}.`);
      } else siguiente.push(...hechas.map(textoTirada));
      turno.dados.push(...hechas.map(textoTirada)); guardar();
    }
    return siguiente.length ? siguiente.map(t => ({ quien: 'MESA', texto: t })) : null;
  }
  async function turno(lineas) {
    if (ocupado || !lineas?.length) return;
    if (!master?.narrador?.prompt) { ultimoFallo = master ? 'Este archivo de máster es antiguo: no trae las instrucciones del Anciano. Carga el nuevo.' : 'Falta el archivo de máster: se carga en Ajustes.'; pintar(); return; }
    ocupado = true; callar();
    try { let pend = lineas, vueltas = 0; while (pend?.length && vueltas < 5 && !est.pausa) { vueltas++; pend = await unaVuelta(pend); } if (pend?.length) anotarRegistro('aviso', 'La mesa cortó una cadena de respuestas del narrador para no gastar de más.'); }
    finally { ocupado = false; clearInterval(relojPensar); guardar(); }
  }

  /* ---------- voz ---------- */
  // Dos motores. La voz de Claude suena más natural, pero el acento lo pone ella (se le pide castellano de España) y no tiene tono que bajar.
  // La del equipo (la que traiga el navegador) suena más a máquina, pero es la castellana que haya instalada y se le puede poner grave.
  const sintesis = (() => { try { return window.speechSynthesis ?? null; } catch { return null; } })();
  let vocesEquipo = [], claudeSinVoz = !cap.tts, ultimoRelato = '', tanda = 0, hablaHasta = 0, vozSuelta = false;
  // Del equipo solo se ofrecen las voces de España; si no tiene ninguna, las españolas que haya (con su país a la vista).
  // Delante van las «naturales» (las que Edge trae de la nube, con «Online (Natural)» en el nombre), y la primera, la de hombre.
  const esNatural = v => /natural/i.test(v.name);
  const orden = v => (/[aá]lvaro/i.test(v.name) ? 0 : esNatural(v) ? 1 : /online/i.test(v.name) ? 2 : 3);
  const leerVoces = () => { try { const es = (sintesis?.getVoices() || []).filter(v => /^es([-_]|$)/i.test(v.lang)).sort((a, b) => orden(a) - orden(b) || a.name.localeCompare(b.name)), deAqui = es.filter(v => /^es[-_]ES/i.test(v.lang)); vocesEquipo = deAqui.length ? deAqui : es; } catch { vocesEquipo = []; } };
  leerVoces(); try { sintesis?.addEventListener?.('voiceschanged', () => { const antes = vocesEquipo.length; leerVoces(); if (vocesEquipo.length !== antes) pintar(); }); } catch { /* sin aviso: valen las que hubiera */ }
  const hayNatural = () => vocesEquipo.some(v => esNatural(v) && /^es[-_]ES/i.test(v.lang));
  // «auto» (lo de fábrica): la voz natural del navegador si existe; si no, la de Claude; si tampoco, la que haya en el equipo
  const motorGratis = () => { const q = est.cfg.motor, claude = !!cap.tts && !claudeSinVoz, equipo = vocesEquipo.length > 0;
    if (q === 'equipo' && equipo) return 'equipo'; if (q === 'claude' && claude) return 'claude';
    return hayNatural() ? 'equipo' : claude ? 'claude' : equipo ? 'equipo' : null; };
  // Tercer motor, de pago: ElevenLabs, a través de su servidor MCP local. Solo existe con la mesa abierta en la app de escritorio de
  // Claude y para el dueño del artefacto. El servidor devuelve el audio dentro de la respuesta (su modo «resources») y aquí se
  // reproduce desde memoria. Si falla, la mesa lo dice en Ajustes y sigue con la voz gratuita; no insiste sola.
  const SERVIDOR_VOZ = 'host:ElevenLabs', SILENCIO = 'data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YSADAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';
  const altavoz = new Audio(), audios = new Map(); let elevenFallos = 0, elevenAviso = '', elevenEnCurso = false;
  altavoz.onplaying = () => ponHablando(true); altavoz.onended = altavoz.onpause = altavoz.onerror = () => ponHablando(false);
  // Frases grabadas: unas pocas líneas del Anciano con voz de verdad (assets/voz/<nombre>.mp3) para momentos fijos. Son archivos de la
  // propia página: no piden nada a nadie ni gastan. Cuáles hay lo dice assets/voz/indice.json (una lista de nombres); el momento que
  // no tenga grabación se queda callado. No se pisan entre ellas, y la narración espera a que acabe la que esté sonando.
  const FRASES = { apertura: ['apertura'], reanudar: ['reanudar'], espera: ['espera1', 'espera2', 'espera3'], critico: ['critico'], pifia: ['pifia'], despedida: ['despedida'] };
  const MOMENTOS = { apertura: 'al empezar la partida', reanudar: 'al retomarla', espera: 'mientras el Anciano piensa', critico: 'con un 20 natural', pifia: 'con un 1 natural', despedida: 'al cerrar la sesión' };
  const grabada = new Audio(), grabadas = new Set(), sinArchivo = new Set(), ultimaDe = {}, dichas = [];
  const indiceListo = fetch('assets/voz/indice.json').then(r => (r.ok ? r.json() : [])).then(l => { for (const n of Array.isArray(l) ? l : []) grabadas.add(String(n)); }).catch(() => { /* sin grabaciones */ });
  const conGrabacion = () => Object.keys(FRASES).filter(k => FRASES[k].some(n => grabadas.has(n))); let frase = '', finFrase = Promise.resolve(), soltarFrase = null, ultimaGrabada = '', nFrase = 0, grabadaSuelta = false, vueltasSinEspera = 1;
  const acabarFrase = como => { if (!frase) return; frase = ''; const s = soltarFrase, d = dichas.at(-1); soltarFrase = null; if (d && !d.fin) d.fin = como || 'entera'; pintaVoz(); s?.(); };
  grabada.onended = () => acabarFrase(); grabada.onpause = () => { if (grabada.paused) acabarFrase(grabada.ended ? '' : 'cortada'); }; grabada.onerror = () => { if (frase) { sinArchivo.add(ultimaGrabada); acabarFrase('falta'); } };
  function decir(clave) {
    if (est.cfg.frases === false || frase) return finFrase;
    const hay = (FRASES[clave] || []).filter(n => grabadas.has(n) && !sinArchivo.has(n)); if (!hay.length) return finFrase;
    const otras = hay.filter(n => n !== ultimaDe[clave]), entre = otras.length ? otras : hay, n = entre[Math.floor(Math.random() * entre.length)], mia = ++nFrase;   // de las de espera, nunca la misma dos veces seguidas
    frase = clave; ultimaGrabada = ultimaDe[clave] = n; dichas.push({ clave, archivo: n, fin: '' }); recortar(dichas, 30); pintaVoz(); finFrase = new Promise(si => { soltarFrase = si; }); setTimeout(() => { if (mia === nFrase) acabarFrase('sin aviso'); }, 20000);   // por si el navegador no avisa del final
    try { grabada.src = `assets/voz/${n}.mp3`; grabada.play().catch(e => { if (mia !== nFrase) return; const falta = e?.name !== 'NotAllowedError' && e?.name !== 'AbortError'; if (falta) sinArchivo.add(n); acabarFrase(falta ? 'falta' : e.name === 'AbortError' ? 'cortada' : 'sin permiso'); }); } catch { acabarFrase('falta'); }
    return finFrase;
  }
  // como la voz del equipo: en tabletas solo suena sola si ya sonó una vez dentro de un toque
  const soltarGrabada = () => { if (grabadaSuelta || frase || est.cfg.frases === false) return; grabadaSuelta = true; try { grabada.src = SILENCIO; grabada.play().catch(() => {}); } catch { /* ya sonará cuando pueda */ } };
  const elevenLista = () => est.cfg.motor === 'eleven' && !!cap.mcp && !!est.cfg.eleven?.vozId && elevenFallos < 2;
  const motor = () => (elevenLista() ? 'eleven' : motorGratis());
  const vozElegida = () => (est.cfg.motor === 'eleven' && cap.mcp ? 'eleven' : motor());
  const explicar = e => ({
    server_not_connected: 'No encuentro el servidor de ElevenLabs. Solo funciona con la mesa abierta en la app de escritorio de Claude y con el servidor «ElevenLabs» configurado y en marcha.',
    not_in_manifest: 'La mesa no tiene permiso para usar el servidor de ElevenLabs (se pidió y no se dio).', approval_required: 'Falta tu permiso para que la mesa use el servidor de ElevenLabs.', not_granted: 'Esta vista no deja a la mesa usar servidores locales.',
    capability_disabled: 'Esta vista no deja a la mesa usar servidores locales.', cancelled: 'La llamada a ElevenLabs se canceló.', sin_audio: 'El servidor contestó, pero sin audio. Revisa que tenga ELEVENLABS_MCP_OUTPUT_MODE=resources. ' + (e?.message || ''),
    tool_error: 'ElevenLabs contestó con un error: ' + String(e?.message || '').slice(0, 260) })[e?.code] || `No se pudo pedir la voz (${e?.code || e?.name || 'fallo desconocido'}).`;
  async function audioEleven(texto) {
    const c = est.cfg.eleven, t = texto.slice(0, 4800), clave = `${c.vozId}|${c.modelo}|${t}`; let url = audios.get(clave); if (url) return url;   // repetir no vuelve a gastar
    const r = await cap.mcp.callTool(SERVIDOR_VOZ, 'text_to_speech', { text: t, voice_id: c.vozId, model_id: c.modelo, language: 'es', output_format: 'mp3_44100_64' }, { cache: false });
    const trozos = r?.content || [], b = trozos.find(x => x?.type === 'resource' && x.resource?.blob) || trozos.find(x => x?.type === 'audio' && x.data), b64 = b?.resource?.blob || b?.data;
    if (!b64) throw { code: 'sin_audio', message: String(trozos.find(x => x?.type === 'text')?.text || '').slice(0, 200) };
    const bin = atob(b64), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    url = URL.createObjectURL(new Blob([bytes], { type: b.resource?.mimeType || b.mimeType || 'audio/mpeg' }));
    audios.set(clave, url); if (audios.size > 6) { const [vieja, u] = audios.entries().next().value; audios.delete(vieja); try { URL.revokeObjectURL(u); } catch { /* ya no estaba */ } }
    est.uso.voz = (est.uso.voz || 0) + t.length; guardar();
    return url;
  }
  const nombreVoz = v => v.name.replace(/^(Microsoft|Google)\s+/, '').replace(/\s+Online \(Natural\)/i, ' · natural').replace(/\s+-\s+Spanish \(Spain\)/i, '') + ` (${v.lang})`;
  const sinVoz = () => !motor();
  const cuenta = nombre => { let n = 0; for (const c of nombre) n = (n * 31 + c.codePointAt(0)) >>> 0; return n; };
  const vozDe = nombre => { const otras = VOCES.filter(v => v !== est.cfg.vozNarrador); return otras[cuenta(nombre) % otras.length]; };
  const callar = () => { tanda++; try { cap.tts?.stop?.(); } catch { /* sin voz de Claude */ } try { sintesis?.cancel(); } catch { /* sin voz del equipo */ } try { altavoz.pause(); } catch { /* nada sonando */ } try { if (frase) { grabada.pause(); acabarFrase('cortada'); } } catch { /* nada sonando */ } hablaHasta = 0; if (motor() !== 'claude') ponHablando(false); };
  // en tabletas y móviles la voz del equipo solo arranca si ya sonó una vez dentro de un toque: se le da ese toque al enviar
  const soltarVoz = () => { const m = motor(); if (vozSuelta || (m !== 'equipo' && m !== 'eleven')) return; vozSuelta = true;
    try { if (m === 'equipo') sintesis.speak(new SpeechSynthesisUtterance(' ')); else { altavoz.src = SILENCIO; altavoz.play().catch(() => {}); } } catch { /* ya hablará cuando pueda */ } };
  async function hablar(texto, con) {
    ultimoRelato = texto; if (!texto) return;
    if (frase) { const t0 = tanda; await finFrase; if (t0 !== tanda) return; }   // si mientras tanto se mandó callar, tampoco se lee esto
    const m = con || (est.cfg.voz ? motor() : null);
    if (!m) { hablaHasta = performance.now() + Math.min(14000, 1500 + texto.length * 45); return; }   // sin voz, el Anciano gesticula lo que se tarda en leerlo
    const partes = texto.split(/\n+/).map(l => l.trim()).filter(Boolean).map(l => { const q = /^(\p{Lu}[\p{L}'’ .-]{1,38}):\s+\S/u.exec(l); return { texto: l.slice(0, 1900), pnj: q ? q[1] : null }; });
    if (m === 'eleven') {
      const mia = ++tanda; try { altavoz.pause(); } catch { /* nada sonando */ } elevenEnCurso = true;
      try {
        const url = await audioEleven(texto); elevenFallos = 0; elevenAviso = ''; if (mia !== tanda) return;   // mientras llegaba, se mandó callar o hay otro relato
        altavoz.src = url; altavoz.playbackRate = Math.min(1.2, Math.max(0.75, est.cfg.ritmo || 1)); await altavoz.play();
      } catch (e) {
        if (mia !== tanda) return;
        if (e?.name === 'NotAllowedError') { elevenAviso = 'El audio llegó, pero el navegador no lo ha dejado sonar solo: pulsa «Voz».'; return; }
        elevenFallos = ['server_not_connected', 'not_in_manifest', 'approval_required', 'not_granted', 'capability_disabled'].includes(e?.code) ? 9 : elevenFallos + 1; elevenAviso = explicar(e);
        anotarRegistro('voz', elevenAviso); const reserva = motorGratis(); if (reserva) return hablar(texto, reserva);
      } finally { elevenEnCurso = false; }
      return;
    }
    if (m === 'claude') {
      try { await cap.tts.speak(partes.map(x => ({ text: x.texto, voice: x.pnj ? vozDe(x.pnj) : est.cfg.vozNarrador, rate: est.cfg.ritmo, language: 'es-ES' })), { language: 'es-ES', rate: est.cfg.ritmo }); }
      catch (e) { if (e?.code === 'not_granted' || e?.code === 'capability_disabled') { claudeSinVoz = true; pintar(); } }
      return;
    }
    try {
      sintesis.cancel(); const mia = ++tanda, voz = vocesEquipo.find(v => v.name === est.cfg.vozEquipo) || vocesEquipo[0], otras = vocesEquipo.filter(v => v !== voz && esNatural(v) === esNatural(voz)); let quedan = partes.length;
      for (const x of partes) {
        const u = new SpeechSynthesisUtterance(x.texto); u.voice = voz; u.lang = voz.lang; u.rate = est.cfg.ritmo;
        // el Anciano, grave. Cada PNJ, con otra voz de la misma clase si el equipo tiene más de una; si no, la misma en otra altura
        if (x.pnj && otras.length) { const o = otras[cuenta(x.pnj) % otras.length]; u.voice = o; u.lang = o.lang; u.pitch = 1; } else u.pitch = x.pnj ? Math.min(1.6, 1 + (cuenta(x.pnj) % 4) * 0.15) : est.cfg.tono;
        u.onstart = () => { if (mia === tanda) ponHablando(true); }; u.onend = u.onerror = () => { if (mia === tanda && --quedan <= 0) ponHablando(false); };
        sintesis.speak(u);
      }
    } catch { ponHablando(false); }
  }

  /* ---------- órdenes del director (llegan de su consola) ---------- */
  function procesarOrdenes(ordenes, callado) {
    if (!Array.isArray(ordenes)) return; let hubo = false, ya = false;
    for (const o of [...ordenes].sort((a, b) => a.id - b.id)) {
      if (!(o.id > est.ordenVisto)) continue; est.ordenVisto = o.id; hubo = true;
      const texto = String(o.texto ?? '').slice(0, 1500);
      switch (o.tipo) {
        case 'susurro': if (texto) { (o.fija ? est.director.fijas : est.director.sueltas).push(texto); if (o.ya) ya = true; } break;
        case 'quitar_fija': est.director.fijas.splice(+o.i, 1); break;
        case 'respuesta': { const c = est.consultas.find(x => x.id === o.consulta); if (c && texto) { c.respuesta = texto; est.director.sueltas.push(`Respuesta a tu consulta «${c.pregunta}»: ${texto}`); } break; }
        case 'improvisado': { const i = est.improvisado.find(x => x.id === o.improvisado); if (i) { i.veredicto = o.veredicto === 'no' ? 'no' : 'vale'; if (i.veredicto === 'no') est.director.sueltas.push(`Lo que improvisaste («${i.texto}») no vale${texto ? ': ' + texto : '. No lo uses más.'}`); } break; }
        case 'pausa': est.pausa = !!o.si; if (est.pausa) { try { ctl?.abort(); } catch { /* nada que parar */ } callar(); } break;
        case 'parar': try { ctl?.abort(); } catch { /* nada que parar */ } callar(); break;
        case 'decir': if (texto) { est.turnos.push({ dia: dia(), de: [], anciano: limpio(texto), fuera: [], dados: [] }); hablar(limpio(texto)); } break;
        case 'pj': { const p = est.pjs.find(x => x.id === o.pj); if (!p) break; if (['pg', 'pgMax', 'ca', 'nivel'].includes(o.campo)) p[o.campo] = Math.max(0, Math.round(+o.valor || 0)); else if (o.campo === 'cond') p.cond = Array.isArray(o.valor) ? o.valor.map(String).slice(0, 8) : []; p.pg = Math.min(p.pg, p.pgMax); break; }
        case 'estado':
          if (o.campo === 'veto_levantado') est.veto_levantado = !!o.valor;
          else if (o.campo === 'dia') mapa.partida.fijar({ dia: Math.max(1, Math.round(+o.valor || 1)) });
          else if (o.campo === 'hora') mapa.ponerHora(Math.max(0, Math.min(24, +o.valor || 0)));
          else if (o.campo === 'grupo' && mapa.porId[o.valor]) { mapa.partida.ponerGrupo(o.valor); est.dentro = null; }
          else if (o.campo === 'nivel') { est.nivel = Math.max(1, Math.min(20, Math.round(+o.valor || 1))); for (const p of est.pjs) p.nivel = est.nivel; }
          else if (o.campo === 'combate' && !o.valor) est.combate = null;
          break;
        case 'reloj': if (typeof o.frente === 'string') est.relojes[o.frente] = Math.max(0, Math.round(+o.valor || 0)); break;
        case 'cfg': if (['modelo', 'esfuerzo', 'vozNarrador'].includes(o.campo)) est.cfg[o.campo] = String(o.valor ?? ''); else if (o.campo === 'voz') est.cfg.voz = !!o.valor; else if (o.campo === 'ritmo') est.cfg.ritmo = Math.max(0.7, Math.min(1.5, +o.valor || 1)); break;
        case 'deshacer': deshacer(); break;
      }
    }
    if (hubo && !callado) guardar();
    if (ya && !ocupado && est.empezada && !callado) turno([{ quien: 'MESA', texto: 'El director acaba de dar instrucciones (están en <director>). Aplícalas ahora en la escena, sin mencionarlas.' }]);
  }
  if (docs) try { docs.director.onSnapshot(s => { if (s.exists) procesarOrdenes(s.data()?.ordenes); }, () => { /* sin consola en vivo: se leen antes de cada turno */ }); } catch { /* sin nube */ }
  let antes = null;   // la partida tal como estaba antes del último turno de los jugadores
  function deshacer() { if (!antes || ocupado) return; const visto = est.ordenVisto; est = completar(JSON.parse(antes)); est.ordenVisto = visto; antes = null; if (est.mapa) mapa.partida.fijar(est.mapa); mapa.ponerHora(est.hora); anotarRegistro('aviso', 'Se deshizo el último turno.'); }

  /* ---------- la pantalla ---------- */
  let quien = 'grupo', cola = [], abierta = true, dictando = false;
  const campo = h('textarea', { id: 'mesaCampo', rows: 2, placeholder: 'Qué hacéis o qué decís… (Intro envía; Mayús+Intro añade otra línea al turno)', 'aria-label': 'Lo que hace o dice el personaje elegido' });
  const zonaPjs = h('div', { class: 'mesa-pjs', role: 'group', 'aria-label': 'Personajes y puntos de golpe' }), zonaEscena = h('div', { class: 'mesa-escena' }), relato = h('div', { class: 'mesa-relato', 'aria-live': 'polite' });
  const estadoAnciano = h('div', { class: 'mesa-estado', role: 'status' }), zonaQuien = h('div', { class: 'mesa-quien', role: 'radiogroup', 'aria-label': 'Quién habla' }), zonaCola = h('ul', { class: 'mesa-cola' });
  const bMic = h('button', { type: 'button', class: 'mesa-mic', title: 'Dictar', 'aria-label': 'Dictar con el micrófono', 'aria-pressed': 'false', hidden: !cap.dictation }, '🎙');
  const bEnviar = h('button', { type: 'submit', class: 'mesa-enviar' }, 'Enviar');
  const bPausa = h('button', { type: 'button', class: 'mesa-b', onclick: () => { est.pausa = !est.pausa; if (est.pausa) { try { ctl?.abort(); } catch { /* nada */ } callar(); } guardar(); } }, 'Pausa');
  const bVoz = h('button', { type: 'button', class: 'mesa-b', title: 'Repetir o callar la voz', onclick: () => { if (hablando || frase) callar(); else hablar(ultimoRelato || est.turnos.at(-1)?.anciano || ''); } }, 'Voz');
  const bAjustes = h('button', { type: 'button', class: 'mesa-b', onclick: () => abrirAjustes() }, 'Ajustes');
  const bPlegar = h('button', { type: 'button', class: 'mesa-b mesa-plegar', 'aria-expanded': 'true', onclick: () => { abierta = !abierta; pintar(); } }, 'Ocultar');
  const forma = h('form', { class: 'mesa-habla', onsubmit: ev => { ev.preventDefault(); enviar(true); } }, zonaQuien, zonaCola, h('div', { class: 'mesa-fila' }, campo, bMic, bEnviar));
  const panel = h('section', { class: 'mesa-panel', 'aria-label': 'La mesa de juego' }, h('header', { class: 'mesa-cab' }, zonaPjs, h('div', { class: 'mesa-botones' }, bVoz, bPausa, bAjustes, bPlegar)), zonaEscena, relato, estadoAnciano, forma);
  const capa = h('div', { class: 'mesa-capa', hidden: true });
  raiz.replaceChildren(panel, capa); raiz.hidden = false;
  let hablando = false;
  function pintaVoz() { bVoz.textContent = hablando || frase ? 'Callar' : 'Voz'; }
  function ponHablando(v) { hablando = !!v; pintaVoz(); }
  try { cap.tts?.onState?.(({ state }) => ponHablando(state === 'speaking')); } catch { /* sin voz */ }
  // el Anciano, a la vista: asomado detrás del panel. Habla mientras suena la voz (o mientras llega el texto), piensa mientras se espera la respuesta.
  const gestoAnciano = () => hablando || frase || performance.now() < hablaHasta || (ocupado && parcial) ? 'habla' : ocupado || elevenEnCurso ? 'piensa' : 'reposo';
  const ponerBusto = () => { const b = crearAnciano({ estado: gestoAnciano }); if (b) panel.prepend(b.el); };   // la reserva, si el retrato no carga
  panel.prepend(crearRetrato({ estado: gestoAnciano, src: 'assets/img/anciano.png', alFallar: ponerBusto }).el);
  // Quién habla con la mesa. Cuando el Anciano da voz a alguien del mundo que tiene retrato (el campo `retrato` de su ficha en
  // mundo.json), su cara cuelga al lado, con el nombre tal como lo ha dicho el narrador y no el de la ficha, que puede decir más de lo
  // que la mesa sabe. Manda el último que habla en cada relato. Se va si habla otro sin retrato, al cambiar de lugar o tras dos relatos callado.
  const TRATOS = new Set(['madre', 'padre', 'hermano', 'hermana', 'don', 'dona', 'maese', 'lord', 'lady', 'senor', 'senora', 'capitan', 'capitana', 'viejo', 'vieja', 'tio', 'tia']);
  const trozos = t => sinTildes(t).split(/[^a-z]+/).filter(w => w.length > 2 && !['los', 'las', 'del', 'una', 'uno'].includes(w));
  const conRetrato = mapa.mundo.lugares.flatMap(l => (l.gente || []).filter(g => g.retrato).map(g => ({ src: `assets/img/gente/${g.retrato}.png`, nombre: trozos(g.nombre), papel: trozos(g.papel) })));
  // la etiqueta casa con alguien si todas sus palabras son de su nombre o de su papel y al menos una, que no sea un tratamiento, es del nombre
  const retratoDe = etiqueta => { const ws = trozos(etiqueta); if (!ws.length) return null; const c = conRetrato.filter(g => ws.every(w => g.nombre.includes(w) || g.papel.includes(w)) && ws.some(w => g.nombre.includes(w) && !TRATOS.has(w))); return c.length === 1 ? c[0].src : null; };
  const medallon = crearInterlocutor(), delAnciano = panel.querySelector('.mesa-retrato, .mesa-anciano'); if (delAnciano) delAnciano.after(medallon.el); else panel.prepend(medallon.el);
  let alHabla = { src: '', nombre: '', sin: 0, lugar: null };
  function verQuienHabla(texto) {
    const ultimo = String(texto || '').split(/\n+/).map(l => /^(\p{Lu}[\p{L}'’ .-]{1,38}):\s+\S/u.exec(l.trim())?.[1]).filter(Boolean).at(-1);
    if (ultimo) { const src = retratoDe(ultimo); alHabla = src ? { src, nombre: ultimo.trim(), sin: 0, lugar: grupoEn() } : { src: '', nombre: '', sin: 0, lugar: null }; }
    else if (alHabla.src && (++alHabla.sin >= 2 || alHabla.lugar !== grupoEn())) alHabla = { src: '', nombre: '', sin: 0, lugar: null };
    medallon.poner(alHabla.src || null, alHabla.nombre);
  }
  campo.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); enviar(!ev.shiftKey); } ev.stopPropagation(); });
  for (const t of ['keyup', 'keypress']) campo.addEventListener(t, ev => ev.stopPropagation());
  function lineaActual() { const t = limpiarEntrada(campo.value); if (!t) return null; const p = est.pjs.find(x => x.id === quien); return { quien: p ? nombrePj(p) : 'El grupo', pj: p?.id, texto: t }; }
  function enviar(ya) {
    soltarVoz(); soltarGrabada(); const l = lineaActual(); if (l) { cola.push(l); campo.value = ''; }
    if (!ya || ocupado || !cola.length || est.pausa) { pintar(); return; }
    antes = JSON.stringify({ ...est, mapa: structuredClone(mapa.partida.estado), hora: mapa.hora });
    const lote = cola; cola = []; turno(lote);
  }
  function devolverAlCampo(lineas) { const mias = lineas.filter(l => l.quien !== 'MESA'); if (mias.length) cola = [...mias.map(({ quien: q, pj, texto }) => ({ quien: q, pj, texto })), ...cola]; }
  if (cap.dictation) {
    let base = '';
    try { cap.dictation.onPartial(({ text }) => { campo.value = (base + ' ' + text).trim(); }); cap.dictation.onFinal(({ text }) => { base = (base + ' ' + text).trim(); campo.value = base; });
      cap.dictation.onState(({ state }) => { dictando = state === 'listening'; bMic.setAttribute('aria-pressed', String(dictando)); bMic.classList.toggle('activo', dictando); }); } catch { /* sin dictado */ }
    bMic.addEventListener('click', () => { if (dictando) { cap.dictation.stop().catch(() => {}); return; } base = campo.value.trim(); callar(); cap.dictation.start().catch(e => { if (e?.code === 'not_granted') bMic.hidden = true; }); });
  }

  const parrafos = texto => String(texto || '').split(/\n+/).filter(l => l.trim()).map(l => { const m = /^(\p{Lu}[\p{L}'’ .-]{1,38}):\s+(.+)$/u.exec(l.trim()); return m ? h('p', { class: 'dicho' }, h('b', {}, m[1] + ': '), m[2]) : h('p', {}, l.trim()); });
  function pintarParcial() { const el = relato.querySelector('.en-curso'); if (el) { el.replaceChildren(...parrafos(parcial)); relato.scrollTop = relato.scrollHeight; } pintarPensando(); }
  function pintarPensando() {
    estadoAnciano.replaceChildren(...(ocupado && !parcial ? [h('span', { class: 'pensando' }, `El Anciano piensa… ${pensando} s`), h('button', { type: 'button', class: 'mesa-b', onclick: () => ctl?.abort() }, 'Parar')] : ocupado ? [h('button', { type: 'button', class: 'mesa-b', onclick: () => ctl?.abort() }, 'Parar')] : []),
      ...(est.pausa ? [h('strong', {}, 'Pausa. '), h('button', { type: 'button', class: 'mesa-b', onclick: () => { est.pausa = false; guardar(); } }, 'Seguir')] : []),
      ...(ultimoFallo ? [h('span', { class: 'fallo' }, ultimoFallo)] : []), ...(guardadoMal ? [h('span', { class: 'fallo' }, ' La partida no se está guardando en la nube: sigue en este navegador.')] : []));
  }
  function pintar() {
    panel.classList.toggle('plegada', !abierta); bPlegar.textContent = abierta ? 'Ocultar' : 'Mesa'; bPlegar.setAttribute('aria-expanded', String(abierta)); bPausa.textContent = est.pausa ? 'En pausa' : 'Pausa'; bVoz.hidden = sinVoz();
    zonaPjs.replaceChildren(...est.pjs.map(p => h('button', { type: 'button', class: 'mesa-pj' + (p.pg === 0 ? ' caido' : ''), title: `${p.clase} ${p.especie} · CA ${p.ca}${p.cond.length ? ' · ' + p.cond.join(', ') : ''}`, onclick: () => abrirPj(p) },
      h('b', {}, nombrePj(p)), h('span', { class: 'pg' }, `${p.pg}/${p.pgMax}`), h('i', { style: `width:${Math.round(100 * p.pg / Math.max(1, p.pgMax))}%` }))));
    const c = est.combate;
    zonaEscena.replaceChildren(...[c?.orden.length ? h('ol', { class: 'mesa-combate', 'aria-label': `Combate, ronda ${c.ronda}` }, h('li', { class: 'ronda' }, `Ronda ${c.ronda}`), ...c.orden.map((o, i) => h('li', { class: i === c.turno ? 'toca' : '' }, o.nombre, o.pj ? '' : h('small', {}, o.pg <= 0 ? ' caído' : o.pg < o.pgMax / 2 ? ' malherido' : o.pg < o.pgMax ? ' herido' : '')))) : null,
      est.fichas.length ? h('p', { class: 'mesa-fichas' }, 'En escena: ', ...est.fichas.flatMap((f, i) => [i ? ' · ' : '', h('b', {}, f.nombre), f.nota ? ` (${f.nota})` : ''])) : null].filter(Boolean));
    const nodos = [];
    if (!est.empezada) nodos.push(h('div', { class: 'mesa-bienvenida' }, h('p', {}, master?.narrador?.prompt ? 'El Anciano está despierto. Poned nombre a los personajes y empezad cuando queráis.' : 'Para despertar al Anciano hay que cargar el archivo de máster.'), h('button', { type: 'button', class: 'mesa-enviar', onclick: () => abrirAjustes() }, master?.narrador?.prompt ? 'Preparar la partida' : 'Cargar el archivo de máster')));
    for (const t of est.turnos.slice(-10)) {
      for (const l of t.de || []) if (l.quien !== 'MESA') nodos.push(h('p', { class: 'jugador' }, h('b', {}, l.quien + ': '), l.texto));
      for (const d of t.dados || []) nodos.push(h('p', { class: 'dado' }, '🎲 ' + d));
      if (t.anciano) nodos.push(h('div', { class: 'anciano' }, ...parrafos(t.anciano)));
      for (const f of t.fuera || []) nodos.push(h('p', { class: 'fuera' }, f));
    }
    if (ocupado) nodos.push(h('div', { class: 'anciano en-curso' }, ...parrafos(parcial)));
    relato.replaceChildren(...nodos); relato.scrollTop = relato.scrollHeight;
    zonaQuien.replaceChildren(...[{ id: 'grupo', nombre: 'El grupo' }, ...est.pjs.map(p => ({ id: p.id, nombre: nombrePj(p) }))].map(o => h('button', { type: 'button', role: 'radio', 'aria-checked': String(quien === o.id), class: quien === o.id ? 'activo' : '', onclick: () => { quien = o.id; pintar(); campo.focus(); } }, o.nombre)));
    zonaCola.replaceChildren(...cola.map((l, i) => h('li', {}, h('b', {}, l.quien + ': '), l.texto, h('button', { type: 'button', 'aria-label': 'Quitar esta línea', onclick: () => { cola.splice(i, 1); pintar(); } }, '×'))));
    forma.hidden = !est.empezada; campo.disabled = ocupado || est.pausa; bEnviar.disabled = ocupado || est.pausa; bEnviar.textContent = cola.length ? `Enviar (${cola.length + (campo.value.trim() ? 1 : 0)})` : 'Enviar';
    pintarPensando();
  }

  /* ---------- ventanas: dados, documentos, personaje, ajustes ---------- */
  const ventana = (titulo, cuerpo, { cerrar = true, clase = '' } = {}) => {
    const v = h('div', { class: 'mesa-ventana ' + clase, role: 'dialog', 'aria-modal': 'true', 'aria-label': titulo }, h('header', {}, h('h2', {}, titulo), cerrar ? h('button', { type: 'button', class: 'mesa-x', 'aria-label': 'Cerrar', onclick: () => quitar() }, '×') : null), cuerpo);
    const quitar = () => { v.remove(); capa.hidden = !capa.children.length; };
    capa.append(v); capa.hidden = false; v.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Escape' && cerrar) quitar(); }); for (const t of ['keyup', 'keypress']) v.addEventListener(t, ev => ev.stopPropagation());
    setTimeout(() => v.querySelector('button:not(.mesa-x), input, textarea, select')?.focus(), 30);
    return { el: v, quitar };
  };
  const abrirDocumento = d => ventana(d.titulo, h('div', { class: 'mesa-doc' }, ...String(d.texto).split(/\n+/).map(l => h('p', {}, l))), { clase: 'documento' });
  function abrirPj(p) {
    const cuerpo = h('div', { class: 'mesa-pjedit' }), pinta = () => { cuerpo.replaceChildren(h('p', { class: 'grande' }, `${p.pg} / ${p.pgMax} PG · CA ${p.ca}`),
      h('div', { class: 'mesa-fila' }, ...[-5, -1, 1, 5].map(n => h('button', { type: 'button', class: 'mesa-b', onclick: () => { p.pg = Math.max(0, Math.min(p.pgMax, p.pg + n)); if (p.pg > 0) p.cond = p.cond.filter(c => c !== 'inconsciente'); guardar(); pinta(); } }, (n > 0 ? '+' : '') + n))),
      p.cond.length ? h('p', {}, 'Estado: ' + p.cond.join(', ')) : null, p.cosas?.length ? h('p', {}, 'Lleva: ' + p.cosas.join('; ')) : null); };
    pinta(); ventana(nombrePj(p), cuerpo);
  }
  function pedirTiradas(lista) {
    return new Promise(listo => {
      const filas = lista.map(t => ({ t, hecho: null })), cuerpo = h('div', { class: 'mesa-dados' });
      const v = ventana(lista.length > 1 ? 'Tiradas' : `Tirada de ${lista[0].quien}`, cuerpo, { cerrar: false, clase: 'dados' });
      const cerrar = () => { v.quitar(); listo(filas.map(f => f.hecho)); };
      const resolver = (f, caras, descartada, mod, origen) => {
        const p = est.pjs.find(x => x.id === f.t.pj), dado = caras.reduce((a, b) => a + b, 0), d = f.t.dados;
        if (p && f.t.habilidad) p.mods[sinTildes(f.t.habilidad)] = mod;
        f.hecho = { ...f.t, expr: `${d.n}d${d.caras}`, caras, descartada, mod: mod + d.mod, total: dado + mod + d.mod, origen, cd: f.t.cd, natural: d.n === 1 && d.caras === 20 && (caras[0] === 20 || caras[0] === 1) ? caras[0] : null };
        est.dados.push({ t: Date.now(), quien: f.t.quien, que: f.t.motivo, total: f.hecho.total, origen }); recortar(est.dados, 40);
        if (f.hecho.natural && !f.t.iniciativa && lista.length <= 2) decir(f.hecho.natural === 20 ? 'critico' : 'pifia');
        pinta(); if (filas.every(x => x.hecho)) setTimeout(cerrar, 1900);
      };
      function pinta() {
        cuerpo.replaceChildren(...filas.map(f => {
          const t = f.t, p = est.pjs.find(x => x.id === t.pj), recordado = p?.mods?.[sinTildes(t.habilidad)] ?? 0;
          if (f.hecho) { const r = f.hecho; return h('div', { class: 'tirada hecha' + (r.natural === 20 ? ' critico' : r.natural === 1 ? ' pifia' : '') }, h('div', { class: 'quien' }, h('b', {}, t.quien), h('span', {}, t.motivo)), h('output', { class: 'total' }, String(r.total)),
            h('small', {}, `dado ${r.caras.join('+')}${r.descartada != null ? ` (descartado ${r.descartada})` : ''}${r.mod ? ` ${r.mod > 0 ? '+' : '−'} ${Math.abs(r.mod)}` : ''}${r.natural ? ` · ${r.natural} natural` : ''}${t.cdVisible && t.cd != null ? ` · CD ${t.cd}: ${r.total >= t.cd ? 'lo consigue' : 'no llega'}` : ''}`)); }
          const mod = h('input', { type: 'number', value: f.mod ?? recordado, step: 1, 'aria-label': `Modificador de ${t.quien}`, class: 'mod', oninput: ev => { f.mod = ev.target.value; } }), fisico = h('input', { type: 'number', min: t.dados.n, max: t.dados.n * t.dados.caras, placeholder: 'dado', 'aria-label': `Lo que ha salido en el dado de ${t.quien}`, class: 'fisico' });
          const modDe = () => Math.max(-30, Math.min(60, Math.round(+mod.value || 0)));
          return h('div', { class: 'tirada' }, h('div', { class: 'quien' }, h('b', {}, t.quien), h('span', {}, `${t.motivo || 'Tirada'} · ${t.expr}${t.ventaja ? ' con ' + t.ventaja : ''}${t.cdVisible && t.cd != null ? ` · CD ${t.cd}` : ''}`)),
            h('label', { class: 'campo' }, 'Modificador ', mod),
            h('button', { type: 'button', class: 'mesa-enviar', onclick: () => { const r = tirar({ ...t.dados, mod: 0 }, t.ventaja); resolver(f, r.caras, r.descartada, modDe(), 'dados en pantalla'); } }, 'Tirar'),
            h('span', { class: 'o' }, 'o'), fisico,
            h('button', { type: 'button', class: 'mesa-b', onclick: () => { const n = Math.round(+fisico.value); if (!(n >= t.dados.n && n <= t.dados.n * t.dados.caras)) { fisico.focus(); fisico.classList.add('mal'); return; } resolver(f, [n], null, modDe(), 'dados de mesa'); } }, 'Vale'));
        }));
      }
      pinta();
    });
  }
  function abrirAjustes() {
    const cuerpo = h('div', { class: 'mesa-ajustes' }), v = ventana('La mesa', cuerpo, { clase: 'ajustes' });
    const campoTexto = (valor, alCambiar, mas = {}) => h('input', { type: 'text', value: valor ?? '', onchange: ev => alCambiar(ev.target.value.trim().slice(0, 60)), ...mas });
    const numero = (valor, alCambiar, mas = {}) => h('input', { type: 'number', value: valor, onchange: ev => alCambiar(Math.round(+ev.target.value || 0)), ...mas });
    const elegir = (opciones, valor, alCambiar, mas = {}) => h('select', { onchange: ev => alCambiar(ev.target.value), ...mas }, ...opciones.map(o => { const [val, txt] = Array.isArray(o) ? o : [o, o]; return h('option', { value: val, selected: val === valor }, txt); }));
    let seguro = false;
    function pinta() {
      const archivo = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async ev => { const f = ev.target.files[0]; if (!f) return; try { const d = JSON.parse(await f.text()); if (!d?.lugares) throw new Error('no vale'); ponerMaster(d); local.poner(CLAVE_MASTER, d); anotarRegistro('aviso', 'Archivo de máster cargado en la mesa.'); } catch { ultimoFallo = 'Ese archivo no es un archivo de máster.'; } guardar(); pinta(); } });
      const lugares = mapa.mundo.lugares.filter(l => !l.oculto).map(l => [l.id, l.nombre]);
      cuerpo.replaceChildren(
        h('section', {}, h('h3', {}, '1 · El archivo de máster'),
          h('p', {}, master?.narrador?.prompt ? 'Cargado. Se queda en este navegador y solo se le manda al Anciano; en esta pantalla no se enseña nada de él.' : master ? 'El archivo cargado es antiguo: no trae las instrucciones del Anciano.' : 'Sin cargar. Lo eliges de este equipo: no se publica ni se guarda en ninguna nube.'),
          archivo, h('div', { class: 'mesa-fila' }, h('button', { type: 'button', class: 'mesa-b', onclick: () => archivo.click() }, master ? 'Cargar otro' : 'Cargar archivo…'), master ? h('button', { type: 'button', class: 'mesa-b', onclick: () => { ponerMaster(null); local.quitar(CLAVE_MASTER); pinta(); pintar(); } }, 'Quitarlo de este equipo') : null)),
        h('section', {}, h('h3', {}, '2 · Los personajes'),
          h('div', { class: 'mesa-tabla', role: 'table' }, h('div', { class: 'cab', role: 'row' }, ...['Nombre', 'Jugador', 'Clase', 'Especie', 'PG', 'PG máx.', 'CA', 'Director', ''].map(t => h('span', { role: 'columnheader' }, t))),
            ...est.pjs.map((p, i) => h('div', { role: 'row' },
              campoTexto(p.nombre, x => { p.nombre = x; guardar(); }, { placeholder: 'Nombre', 'aria-label': 'Nombre del personaje' }), campoTexto(p.jugador, x => { p.jugador = x; guardar(); }, { placeholder: 'Quién lo lleva', 'aria-label': 'Jugador' }),
              elegir(CLASES, p.clase, x => { p.clase = x; sincronizarHeroes(); guardar(); }, { 'aria-label': 'Clase' }), elegir(ESPECIES, p.especie, x => { p.especie = x; sincronizarHeroes(); guardar(); }, { 'aria-label': 'Especie' }),
              numero(p.pg, x => { p.pg = Math.max(0, Math.min(p.pgMax, x)); guardar(); }, { min: 0, 'aria-label': 'Puntos de golpe' }), numero(p.pgMax, x => { p.pgMax = Math.max(1, x); p.pg = Math.min(p.pg, p.pgMax); guardar(); }, { min: 1, 'aria-label': 'Puntos de golpe máximos' }), numero(p.ca, x => { p.ca = Math.max(1, x); guardar(); }, { min: 1, 'aria-label': 'Clase de armadura' }),
              h('input', { type: 'radio', name: 'mesaDirector', checked: p.director, 'aria-label': 'Lo lleva el director', onchange: () => { for (const q of est.pjs) q.director = q === p; guardar(); } }),
              h('button', { type: 'button', class: 'mesa-x', 'aria-label': `Quitar a ${nombrePj(p)}`, disabled: est.pjs.length < 2, onclick: () => { est.pjs.splice(i, 1); sincronizarHeroes(); guardar(); pinta(); } }, '×')))),
          est.pjs.length < 6 ? h('button', { type: 'button', class: 'mesa-b', onclick: () => { est.pjs.push(pjNuevo(est.pjs.length)); sincronizarHeroes(); guardar(); pinta(); } }, 'Añadir personaje') : null),
        h('section', {}, h('h3', {}, '3 · La partida'),
          h('div', { class: 'mesa-fila' }, h('label', {}, 'El grupo está en ', elegir([['', '— sin situar —'], ...lugares], grupoEn() || '', x => { mapa.partida.ponerGrupo(x || null); est.dentro = null; guardar(); })), h('label', {}, 'Día ', numero(dia(), x => { mapa.partida.fijar({ dia: Math.max(1, x) }); guardar(); }, { min: 1 })), h('label', {}, 'Nivel ', numero(est.nivel, x => { est.nivel = Math.max(1, Math.min(20, x)); for (const p of est.pjs) p.nivel = est.nivel; guardar(); }, { min: 1, max: 20 }))),
          h('label', { class: 'ancho' }, 'Líneas (lo que no aparece nunca) ', campoTexto(est.seguridad.lineas, x => { est.seguridad.lineas = x; guardar(); }, { maxLength: 200 })), h('label', { class: 'ancho' }, 'Velos (lo que queda fuera de plano) ', campoTexto(est.seguridad.velos, x => { est.seguridad.velos = x; guardar(); }, { maxLength: 200 })),
          !est.empezada ? h('button', { type: 'button', class: 'mesa-enviar', onclick: () => { const falta = !master?.narrador?.prompt ? 'Falta cargar el archivo de máster.' : !grupoEn() ? 'Falta decir dónde está el grupo.' : !est.pjs.some(p => p.nombre) ? 'Falta dar nombre al menos a un personaje.' : ''; if (falta) { cuerpo.querySelector('.falta').textContent = falta; return; } est.empezada = true; guardar(); v.quitar(); turno([{ quien: 'MESA', texto: `Empieza la partida. El grupo está en ${nombreLugar(grupoEn())}, día ${dia()}, ${hora12(mapa.hora)}. Abre la primera escena y termina preguntando qué hacen.` }]); decir('apertura'); } }, 'Empezar la partida')
            : h('div', { class: 'mesa-fila' }, h('button', { type: 'button', class: 'mesa-b', title: 'Deja la partida en pausa hasta la próxima vez', onclick: () => { try { ctl?.abort(); } catch { /* nada que parar */ } callar(); est.pausa = true; guardar(); v.quitar(); decir('despedida'); } }, 'Cerrar la sesión por hoy'),
              h('button', { type: 'button', class: 'mesa-b', onclick: () => { if (!seguro) { seguro = true; pinta(); return; } const cfg = est.cfg, pjs = est.pjs.map(p => ({ ...p, cond: [], cosas: [], callado: 0 })), visto = est.ordenVisto; est = estadoInicial(); est.cfg = cfg; est.pjs = pjs; est.ordenVisto = visto; mapa.partida.fijar({ dia: 1, grupo: null, visitados: {}, diario: [], descubiertos: [] }); cola = []; guardar(); v.quitar(); } }, seguro ? 'Sí, borrar la partida y empezar de cero' : 'Empezar de cero…'), seguro ? h('button', { type: 'button', class: 'mesa-b', onclick: () => { seguro = false; pinta(); } }, 'No') : null),
          !est.empezada ? h('p', { class: 'nota falta', role: 'status' }, 'Para empezar hace falta el archivo de máster, situar al grupo y dar nombre al menos a un personaje.') : null),
        h('section', {}, h('h3', {}, 'Voz y narrador'),
          sinVoz() && !cap.mcp ? h('div', { class: 'mesa-fila' }, h('span', {}, 'Este navegador no tiene voz: el texto sale en pantalla.'))
            : h('div', { class: 'mesa-fila' }, h('label', {}, h('input', { type: 'checkbox', checked: est.cfg.voz, onchange: ev => { est.cfg.voz = ev.target.checked; if (!est.cfg.voz) callar(); guardar(); } }), ' Leer en voz alta'),
              h('label', {}, 'Qué voz ', elegir([...(cap.tts && !claudeSinVoz ? [['claude', 'La de Claude']] : []), ...(vocesEquipo.length ? [['equipo', 'La de este equipo']] : []), ...(cap.mcp ? [['eleven', 'ElevenLabs (de pago)']] : [])], vozElegida(), x => { callar(); est.cfg.motor = x; elevenFallos = 0; elevenAviso = ''; guardar(); pinta(); })),
              ...(vozElegida() === 'eleven' ? [h('label', {}, 'Id de la voz ', h('input', { type: 'text', class: 'id-voz', value: est.cfg.eleven.vozId, spellcheck: false, onchange: ev => { est.cfg.eleven.vozId = ev.target.value.trim().replace(/[^A-Za-z0-9]/g, '').slice(0, 40); guardar(); } })),
                  h('label', {}, 'Modelo ', elegir([['eleven_v3', 'v3 (la más expresiva, tarda)'], ['eleven_multilingual_v2', 'Multilingual v2'], ['eleven_flash_v2_5', 'Flash v2.5 (la más rápida)']], est.cfg.eleven.modelo, x => { est.cfg.eleven.modelo = x; guardar(); }))]
                : vozElegida() === 'claude' ? [h('label', {}, 'Timbre ', elegir(VOCES, est.cfg.vozNarrador, x => { est.cfg.vozNarrador = x; guardar(); }))]
                : [h('label', {}, 'Voz ', elegir(vocesEquipo.map(v => [v.name, nombreVoz(v)]), (vocesEquipo.find(v => v.name === est.cfg.vozEquipo) || vocesEquipo[0])?.name, x => { est.cfg.vozEquipo = x; guardar(); })),
                  h('label', {}, 'Tono ', elegir([['0.55', 'Muy grave'], ['0.7', 'Grave'], ['0.85', 'Algo grave'], ['1', 'El suyo']], String(est.cfg.tono), x => { est.cfg.tono = +x; guardar(); }))]),
              h('label', {}, 'Ritmo ', elegir([['0.75', 'Lento'], ['0.85', 'Pausado'], ['1', 'Normal'], ['1.15', 'Vivo']], String(est.cfg.ritmo), x => { est.cfg.ritmo = +x; guardar(); })),
              h('button', { type: 'button', class: 'mesa-b', onclick: async () => { if (vozElegida() === 'eleven') { elevenFallos = 0; elevenAviso = ''; vozSuelta = false; soltarVoz(); await hablar('Yo ya estaba aquí cuando estas tierras no tenían nombre.'); pinta(); } else hablar('Yo ya estaba aquí cuando estas tierras no tenían nombre. Y aquí sigo, que es lo raro.\nBrunilda: Pues aquí se paga antes de beber, abuelo.'); } }, 'Probar')),
          sinVoz() && !cap.mcp ? null : h('p', { class: 'nota' }, vozElegida() === 'eleven'
            ? `ElevenLabs va por su servidor local: solo suena con la mesa abierta en la app de escritorio de Claude, con el servidor «ElevenLabs» en marcha y un plan de pago. Cada carácter leído gasta crédito de tu cuenta («Probar» también). En esta partida se han pedido ${(est.uso.voz || 0).toLocaleString('es')} caracteres de voz.`
            : motor() === 'claude'
            ? 'La voz de Claude: se le pide castellano de España, pero el acento lo decide ella y no se le puede bajar el tono.' + (hayNatural() ? '' : /\bEdg\//.test(navigator.userAgent) ? ' Este Edge no enseña voces naturales en castellano: hacen falta conexión y que la organización no las tenga cortadas.' : ' En Microsoft Edge hay voces naturales en castellano (Álvaro, Elvira): abre ahí este artefacto y la mesa las coge sola.')
            : hayNatural() ? 'Voces naturales del navegador: castellano de España, necesitan conexión. El Anciano habla con la elegida y los demás personajes con las otras.'
              : vocesEquipo.some(v => /^es[-_]ES/i.test(v.lang)) ? 'La voz de este equipo es la que traiga el navegador: suena más a máquina, pero es castellana y se le puede poner grave.' : 'Este equipo no tiene ninguna voz de España instalada: estas son las españolas que hay.'),
          vozElegida() === 'eleven' && elevenAviso ? h('p', { class: 'nota falta' }, elevenAviso + (motorGratis() ? ' Mientras tanto se usa la voz gratuita.' : '')) : null,
          ...(conGrabacion().length ? [h('div', { class: 'mesa-fila' }, h('label', {}, h('input', { type: 'checkbox', checked: est.cfg.frases !== false, onchange: ev => { est.cfg.frases = ev.target.checked; if (!est.cfg.frases) callar(); guardar(); pinta(); } }), ' Frases grabadas del Anciano'),
              est.cfg.frases !== false ? h('button', { type: 'button', class: 'mesa-b', onclick: async () => { callar(); await decir(conGrabacion()[0]); pinta(); } }, 'Oír una') : null),
            est.cfg.frases !== false ? h('p', { class: 'nota' + (sinArchivo.size ? ' falta' : '') }, sinArchivo.size ? `No consigo cargar estas grabaciones: ${[...sinArchivo].join(', ')}. Esos momentos se quedan callados.`
              : `Hay frases con voz grabada, siempre la misma, ${conGrabacion().map(k => MOMENTOS[k]).join(', ').replace(/, ([^,]*)$/, ' y $1')}. No gastan nada. Lo demás lo lee la voz de arriba; para oír solo la grabada, quita «Leer en voz alta».`) : null] : []),
          h('div', { class: 'mesa-fila' }, h('label', {}, 'Modelo ', elegir(MODELOS, est.cfg.modelo, x => { est.cfg.modelo = x; guardar(); })), h('label', {}, 'Cuánto piensa ', elegir(ESFUERZOS, est.cfg.esfuerzo, x => { est.cfg.esfuerzo = x; guardar(); }))),
          h('p', { class: 'nota' }, `En esta partida: ${est.uso.turnos} respuestas del Anciano, ${est.uso.enviados.toLocaleString('es')} caracteres enviados y ${est.uso.recibidos.toLocaleString('es')} recibidos.`)),
        h('section', {}, h('h3', {}, 'La consola del director'), h('p', {}, cap.dueno ? 'Abre este mismo artefacto en el móvil, con tu cuenta, y añade #consola al final de la dirección. Desde ahí le hablas al Anciano sin que se vea en esta pantalla.' : 'La consola solo la puede abrir el dueño de esta página.'), docs ? null : h('p', { class: 'fallo' }, 'Esta vista no tiene dónde guardar la partida en la nube: la consola no podrá conectarse.')));
    }
    pinta();
  }

  pintar();
  // El panel tapa la parte baja de la pantalla. Para que el mapa, el lugar o la sala sigan cabiendo en lo que de verdad se ve,
  // la vista se centra en la franja libre y se aleja un poco (sin tocar la cámara: es un recorte de la proyección).
  // Plegado, en modo foto o con la portada, la vista vuelve a su sitio.
  { let clave = '';
    const encuadrar = () => { const W = innerWidth, H = innerHeight, caja = panel.getBoundingClientRect(), t = caja.height > 0 && !panel.classList.contains('plegada') ? Math.round(H * 0.42) + 10 : 0;   // lo que puede llegar a tapar, no lo que tapa ahora: así la vista no baila según crece el relato
      const k = `${W}x${H}:${t}`; if (k === clave) return; clave = k;
      if (!t) { mapa.camara.clearViewOffset(); return; }
      const s = 1 + 0.6 * (H / (H - t) - 1);   // 1 = sin alejar; H/(H−t) = todo el encuadre original dentro de la franja libre
      mapa.camara.setViewOffset(W, H, -W * (s - 1) / 2, H / 2 - s * (H - t) / 2, W * s, H * s); };
    try { new ResizeObserver(() => { encuadrar(); relato.scrollTop = relato.scrollHeight; }).observe(panel); } catch { /* sin observador: la vista se queda centrada en la pantalla */ }
    addEventListener('resize', () => setTimeout(() => { clave = ''; encuadrar(); }, 0)); new MutationObserver(encuadrar).observe(document.body, { attributes: true, attributeFilter: ['class'] }); encuadrar(); }
  // al recargar con el grupo dentro de un lugar se vuelve a entrar, pero después de la portada (el clic de «Entrar» es el que da permiso al sonido)
  const sinPortada = () => new Promise(r => { const mira = () => document.body.classList.contains('portada-activa') ? setTimeout(mira, 400) : r(); mira(); });
  if (est.empezada && est.dentro && grupoEn() === est.dentro) setTimeout(async () => { try { await sinPortada(); await mapa.entrar(est.dentro); if (est.salas[est.dentro]?.length && master) await verPlanta(est.dentro, est.salas[est.dentro].at(-1)); } catch { /* se queda en el mapa */ } }, 1500);
  if (est.empezada) Promise.all([sinPortada(), indiceListo]).then(() => setTimeout(() => { if (!ocupado) decir('reanudar'); }, 900));
  window.mesa = { get estado() { return est; }, turno, guardar, decir, retratoDe, alHabla: () => ({ ...alHabla }), frases: () => ({ hay: [...grabadas], sonando: frase, ultima: ultimaGrabada, faltan: [...sinArchivo], pausada: grabada.paused, dichas: dichas.map(d => ({ ...d })) }), get ocupado() { return ocupado; }, voz: () => ({ motor: motor(), enCurso: elevenEnCurso, aviso: elevenAviso, fallos: elevenFallos, pausado: altavoz.paused, listo: altavoz.readyState, error: altavoz.error?.code ?? null }) };   // para pruebas y para trastear desde la consola del navegador
}
