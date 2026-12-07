// Página que abre el celular al escanear el QR de la reunión.
const $app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const [, , rid, token] = location.pathname.split('/');
let pase = null;

async function api(method, url, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo salió mal');
  return data;
}

let momento = 'entrada';
const listo = (nombre, sinEntrada = false) => {
  $app.innerHTML = `<div class="card big-ok"><div class="icon">${momento === 'salida' ? '👋' : '✅'}</div><h2>¡Listo${nombre ? `, ${esc(nombre)}` : ''}!</h2>
    <p>${momento === 'salida' ? 'Quedó marcada tu salida. ¡Gracias por venir!' : 'Quedó marcada tu entrada. <b>Al final de la reunión vuelve a escanear el QR</b> para marcar la salida; si no, tu asistencia queda incompleta.'}</p>
    ${sinEntrada ? '<p class="error">No marcaste la entrada al llegar. Avísale al coordinador para que la revise.</p>' : ''}</div>`;
};
const error = (msg) => { $app.innerHTML = `<div class="card big-ok"><div class="icon">⏱️</div><h2>Ups</h2><p>${esc(msg)}</p></div>`; };

function formDocumento(nota = '') {
  $app.innerHTML = `<form class="card" id="f">
    ${nota ? `<p class="hint">${esc(nota)}</p>` : ''}
    <label class="field"><span>Tu número de documento</span><input class="input" name="documento" inputmode="numeric" autocomplete="off" required></label>
    <p class="hint">Solo la primera vez. Después este celular te recordará.</p>
    <p class="error" id="err"></p>
    <button class="btn btn-primary btn-xl">${momento === 'salida' ? 'Marcar mi salida' : 'Marcar mi entrada'}</button></form>`;
  document.getElementById('f').onsubmit = async (e) => {
    e.preventDefault();
    const documento = e.target.documento.value;
    try {
      const r = await api('POST', '/api/publico/marcar', { reunion: rid, pase, documento });
      if (r.encontrado) listo(r.nombre, r.sinEntrada); else formRegistro(documento);
    } catch (err) { document.getElementById('err').textContent = err.message; }
  };
}

function formRegistro(documento) {
  $app.innerHTML = `<form class="card" id="f">
    <h2>No te encontramos</h2>
    <p class="hint">Déjanos tus datos y un coordinador confirmará tu asistencia. Solo tienes que hacerlo una vez.</p>
    <label class="field"><span>Nombres</span><input class="input" name="nombres" required></label>
    <label class="field"><span>Apellidos</span><input class="input" name="apellidos" required></label>
    <label class="field"><span>Número de documento</span><input class="input" name="documento" value="${esc(documento)}" inputmode="numeric"></label>
    <label class="field"><span>Celular</span><input class="input" name="celular" inputmode="tel"></label>
    <label class="field"><span>Fecha de nacimiento</span><input class="input" name="fecha_nac" type="date"></label>
    <label class="field"><span>¿En qué retiro fuiste caminante?</span><input class="input" name="retiro_texto" placeholder="Ej. Retiro XII de Sincelejo"></label>
    <p class="error" id="err"></p>
    <button class="btn btn-primary btn-xl">Enviar</button></form>`;
  document.getElementById('f').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('POST', '/api/publico/registro', { reunion: rid, pase, ...Object.fromEntries(new FormData(e.target)) });
      $app.innerHTML = `<div class="card big-ok"><div class="icon">🙌</div><h2>¡Gracias!</h2>
        <p>Recibimos tus datos. Un coordinador confirmará tu asistencia en un momento.</p></div>`;
    } catch (err) { document.getElementById('err').textContent = err.message; }
  };
}

async function iniciar() {
  try {
    const r = await api('GET', `/api/publico/reunion/${encodeURIComponent(rid)}/${encodeURIComponent(token)}`);
    pase = r.pase;
    momento = r.reunion.momento || 'entrada';
    document.querySelector('.asistir-hero h1').textContent = momento === 'salida' ? 'Salida' : 'Asistencia';
    const f = new Date(`${r.reunion.fecha}T12:00:00`).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });
    document.getElementById('donde').textContent = `${r.reunion.parroquia} · ${f}`;
    if (r.persona?.yaMarco) return listo(r.persona.nombre);
    if (!r.persona) return formDocumento();
    $app.innerHTML = `<div class="card big-ok"><h2>Hola, ${esc(r.persona.nombre)} 👋</h2>
      <button class="btn btn-primary btn-xl" id="marcar">${momento === 'salida' ? 'Marcar mi salida' : 'Marcar mi entrada'}</button>
      <p><a href="#" id="otro">No soy ${esc(r.persona.nombre)}</a></p></div>`;
    document.getElementById('marcar').onclick = async () => {
      try { const x = await api('POST', '/api/publico/marcar', { reunion: rid, pase }); listo(x.nombre, x.sinEntrada); } catch (err) { error(err.message); }
    };
    document.getElementById('otro').onclick = (e) => { e.preventDefault(); formDocumento('Marca con tu propio documento.'); };
  } catch (err) { error(err.message); }
}
iniciar();
