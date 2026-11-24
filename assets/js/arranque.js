// arranque.js — decide qué se abre.
// En la web pública, el mapa y nada más. Abierta como artefacto de Claude, además la mesa de juego (mesa.js) o,
// con #consola al final de la dirección, la consola del director (consola.js), que no carga el mapa: va en el móvil.
const hayClaude = () => typeof window.claude?.use === 'function';
// En la web pública (o en local) no se espera a nadie. En cualquier otro sitio se le da un momento al visor por si pone window.claude con retraso.
const propio = /(^|\.)github\.io$|^localhost$|^127\.0\.0\.1$/.test(location.hostname);
if (!hayClaude() && !propio) for (let i = 0; i < 15 && !hayClaude(); i++) await new Promise(r => setTimeout(r, 100));
const enClaude = hayClaude();
if (enClaude) document.body.classList.add('en-claude');
const abrirMapa = async () => { await import('./main.js'); if (enClaude) import('./mesa.js').then(m => m.iniciarMesa()).catch(e => console.error(e)); };
const abrirConsola = async () => { document.body.classList.add('consola'); document.querySelector('#carga')?.remove(); (await import('./consola.js')).iniciarConsola(); };

if (enClaude && location.hash === '#consola') abrirConsola();
else if (enClaude && matchMedia('(max-width: 700px)').matches && !/(lugar|partida)=/.test(location.hash)) {
  // en un móvil, dentro de Claude, lo normal es querer la consola: se pregunta antes de levantar el mapa en 3D
  const caja = document.createElement('div'); caja.className = 'elegir-vista'; caja.setAttribute('role', 'dialog'); caja.setAttribute('aria-label', 'Qué abrir');
  const boton = (texto, hacer) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = texto; b.addEventListener('click', () => { caja.remove(); hacer(); }); return b; };
  const titulo = document.createElement('h2'); titulo.textContent = 'Tierras de Alden';
  caja.append(titulo, boton('Consola del director', abrirConsola), boton('El mapa y la mesa', abrirMapa)); document.body.append(caja);
} else abrirMapa();
if (enClaude) addEventListener('hashchange', () => { if (location.hash === '#consola' && !document.body.classList.contains('consola')) location.reload(); });
