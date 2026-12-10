// App de coordinadores PATAH (una sola página, rutas con #).
const $app = document.getElementById('app');
const $top = document.getElementById('top');
const $nav = document.getElementById('nav');
let yo = null;

// ---------- Utilidades ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, root = $app) => root.querySelector(sel);
const $$ = (sel, root = $app) => [...root.querySelectorAll(sel)];

async function api(method, url, body, { raw = false } = {}) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    if (raw) { opts.body = body; opts.headers['Content-Type'] = 'application/octet-stream'; }
    else { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.includes('/ingresar')) { yo = null; go('#/ingresar'); throw new Error(data.error || 'Sesión vencida'); }
  if (!res.ok) throw Object.assign(new Error(data.error || 'Algo salió mal'), { data });
  return data;
}

function toast(msg, err = false) {
  const t = document.createElement('div');
  t.className = `toast${err ? ' err' : ''}`;
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), err ? 5000 : 2600);
}

const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
const edad = (f) => {
  if (!f) return '';
  const [y, m, d] = f.split('-').map(Number);
  const n = new Date();
  let e = n.getFullYear() - y;
  if (n.getMonth() + 1 < m || (n.getMonth() + 1 === m && n.getDate() < d)) e--;
  return e >= 0 && e < 120 ? e : '';
};
const dinero = (v, moneda = 'COP') => {
  try { return new Intl.NumberFormat('es-CO', { style: 'currency', currency: moneda, maximumFractionDigits: 0 }).format(v || 0); } catch { return `${moneda} ${v}`; }
};
const fechaLarga = (f) => (f ? new Date(`${f}T12:00:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const romano = (n) => {
  const t = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let s = ''; for (const [v, r] of t) while (n >= v) { s += r; n -= v; } return s;
};
const nombreRetiro = (r) => `Retiro ${romano(r.numero)}${r.ciudad ? ` · ${r.ciudad}` : ''}`;
const formData = (form) => Object.fromEntries(new FormData(form).entries());
const ESTADOS = {
  caminante: { inscrito: 'Inscrito · debe', confirmado: 'Pagó todo · cuenta', retirado: 'No va' },
  servidor: { inscrito: 'Inscrito', confirmado: 'Confirmado', retirado: 'No va' },
};
const ROLES = { admin: 'Administrador general', ciudad: 'Coordinador de ciudad', parroquia: 'Coordinador de parroquia' };

function render(html) { $app.innerHTML = html; window.scrollTo(0, 0); }
function nav(activo) {
  $top.hidden = !yo;
  if (!yo) return;
  const items = [['#/', 'Inicio', '🏠'], ['#/personas', 'Personas', '👥']];
  if (yo.rol === 'admin') items.push(['#/coordinadores', 'Coordinadores', '🔑']);
  items.push(['#/cuenta', yo.nombre.split(' ')[0], '👤']);
  $nav.innerHTML = items.map(([h, t, i]) => `<a href="${h}" class="${activo === h ? 'on' : ''}" title="${esc(t)}">${i} <span>${esc(t)}</span></a>`).join('');
}
const cargando = () => render('<p class="empty">Cargando…</p>');

// ---------- Rutas ----------
const rutas = [
  [/^#\/ingresar$/, vistaIngreso],
  [/^#\/?$/, vistaInicio],
  [/^#\/ciudad\/(\d+)$/, vistaCiudad],
  [/^#\/parroquia\/(\d+)$/, vistaParroquia],
  [/^#\/retiro\/(\d+)$/, vistaRetiro],
  [/^#\/retiro\/(\d+)\/importar$/, vistaImportar],
  [/^#\/parroquia\/(\d+)\/ciclo$/, vistaCiclo],
  [/^#\/reunion\/(\d+)$/, vistaReunion],
  [/^#\/personas$/, vistaPersonas],
  [/^#\/persona\/nueva$/, () => vistaPersona(null)],
  [/^#\/persona\/(\d+)$/, vistaPersona],
  [/^#\/coordinadores$/, vistaCoordinadores],
  [/^#\/cuenta$/, vistaCuenta],
];

async function route() {
  const hash = location.hash.split('?')[0] || '#/';
  if (!yo && hash !== '#/ingresar') {
    const estado = await api('GET', '/api/estado');
    yo = estado.usuario;
    if (!yo) { nav(); return estado.necesitaConfiguracion ? vistaConfiguracion() : vistaIngreso(); }
  }
  for (const [re, fn] of rutas) {
    const m = hash.match(re);
    if (m) {
      nav(`#/${hash.split('/')[1] || ''}`.replace(/\/$/, '/'));
      try { await fn(...m.slice(1)); } catch (e) { if (!/Sesión/.test(e.message)) render(`<div class="card"><p class="error">${esc(e.message)}</p><a href="#/">Volver al inicio</a></div>`); }
      return;
    }
  }
  go('#/');
}
window.addEventListener('hashchange', route);
const query = () => new URLSearchParams(location.hash.split('?')[1] || '');

// ---------- Ingreso ----------
function pantallaLogin(titulo, cuerpo) {
  render(`<div class="login"><img src="/img/logo.png" alt="PATAH"><h1>${titulo}</h1><div class="card">${cuerpo}</div></div>`);
}

function vistaIngreso() {
  if (yo) return go('#/');
  nav();
  pantallaLogin('Coordinadores', `
    <form id="f">
      <label class="field"><span>Correo</span><input class="input" name="email" type="email" autocomplete="username" required></label>
      <label class="field"><span>Contraseña</span><input class="input" name="password" type="password" autocomplete="current-password" required></label>
      <p class="error" id="err"></p>
      <button class="btn btn-primary btn-block">Entrar</button>
    </form>`);
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/ingresar', formData(e.target)); yo = null; go('#/'); } catch (err) { $('#err').textContent = err.message; }
  };
}

function vistaConfiguracion() {
  pantallaLogin('Bienvenido a la app de PATAH', `
    <p class="hint">Crea la cuenta del administrador general. Con ella podrás crear a los coordinadores de cada ciudad y parroquia.</p>
    <form id="f">
      <label class="field"><span>Tu nombre</span><input class="input" name="nombre" required></label>
      <label class="field"><span>Correo</span><input class="input" name="email" type="email" required></label>
      <label class="field"><span>Contraseña (mínimo 8 caracteres)</span><input class="input" name="password" type="password" minlength="8" autocomplete="new-password" required></label>
      <p class="error" id="err"></p>
      <button class="btn btn-primary btn-block">Crear administrador</button>
    </form>`);
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/configuracion-inicial', formData(e.target)); yo = null; go('#/'); } catch (err) { $('#err').textContent = err.message; }
  };
}

// ---------- Inicio ----------
async function vistaInicio() {
  cargando();
  const ciudades = await api('GET', '/api/ciudades');
  render(`
    <div class="head"><h1>Hola, ${esc(yo.nombre.split(' ')[0])}</h1><span class="spacer"></span>
      ${yo.rol === 'admin' ? '<button class="btn btn-ghost btn-sm" id="nuevaCiudad">+ Ciudad</button>' : ''}</div>
    <p class="hint">${esc(ROLES[yo.rol])}</p>
    <div class="cards">${ciudades.map((c) => `
      <section class="card city">
        <h2>${esc(c.nombre)} <span class="money">${esc(c.moneda)}</span></h2>
        <ul class="plist">${c.parroquias.map((p) => `
          <li><a href="#/parroquia/${p.id}">${esc(p.nombre)} <small>${p.personas} personas · ${p.retiros} retiros</small></a></li>`).join('') || '<li class="hint">Sin parroquias</li>'}
        </ul>
        ${c.editable ? `<a class="btn btn-ghost btn-sm" href="#/ciudad/${c.id}">⚙️ Configurar ciudad</a>` : ''}
      </section>`).join('')}
    </div>`);
  const nc = $('#nuevaCiudad');
  if (nc) nc.onclick = async () => {
    const nombre = prompt('Nombre de la nueva ciudad');
    if (!nombre) return;
    const moneda = prompt('Moneda (código de 3 letras, ej. COP, GTQ, USD)', 'COP') || 'COP';
    try { const { id } = await api('POST', '/api/ciudades', { nombre, moneda }); go(`#/ciudad/${id}`); } catch (e) { toast(e.message, true); }
  };
}

// ---------- Ciudad: configuración ----------
async function vistaCiudad(id) {
  cargando();
  const c = (await api('GET', '/api/ciudades')).find((x) => x.id === Number(id));
  if (!c) throw new Error('Ciudad no encontrada');
  const cfg = c.config;
  const prendaHtml = (p = {}) => `
    <div class="prenda">
      <label><span class="hint">Prenda</span><input class="input" data-k="nombre" value="${esc(p.nombre)}" placeholder="Camiseta"></label>
      <label><span class="hint">Colores (separados por coma)</span><input class="input" data-k="colores" value="${esc((p.colores || []).join(', '))}" placeholder="Azul, Verde"></label>
      <label><span class="hint">Tallas</span><input class="input" data-k="tallas" value="${esc((p.tallas || []).join(', '))}" placeholder="S, M, L, XL"></label>
      <label><span class="hint">Precio</span><input class="input" data-k="precio" type="number" min="0" step="1000" value="${esc(p.precio ?? '')}"></label>
      <button type="button" class="btn btn-danger btn-sm quitar">Quitar</button>
    </div>`;
  render(`
    <div class="crumbs"><a href="#/">Inicio</a> › ${esc(c.nombre)}</div>
    <div class="head"><h1>${esc(c.nombre)}</h1></div>
    <form id="f" class="card">
      <h2>Configuración de la ciudad</h2>
      <p class="hint">Cada retiro nuevo copia esta configuración. Luego puedes cambiarla solo para ese retiro.</p>
      <div class="form-grid">
        ${yo.rol === 'admin' ? `<label class="field"><span>Nombre</span><input class="input" name="nombre" value="${esc(c.nombre)}"></label>` : ''}
        <label class="field"><span>Moneda</span><input class="input" name="moneda" value="${esc(c.moneda)}" maxlength="3" placeholder="COP"></label>
        <label class="field"><span>Valor del retiro</span><input class="input" name="valorRetiro" type="number" min="0" step="1000" value="${cfg.valorRetiro}"></label>
        <label class="field"><span>Edad caminantes (mín.)</span><input class="input" name="edadCaminanteMin" type="number" value="${cfg.edadCaminanteMin}"></label>
        <label class="field"><span>Edad caminantes (máx.)</span><input class="input" name="edadCaminanteMax" type="number" value="${cfg.edadCaminanteMax}"></label>
        <label class="field"><span>Edad servidores (mín.)</span><input class="input" name="edadServidorMin" type="number" value="${cfg.edadServidorMin}"></label>
        <label class="field"><span>Edad servidores (máx.)</span><input class="input" name="edadServidorMax" type="number" value="${cfg.edadServidorMax}"></label>
        <label class="field"><span>Cupo de caminantes</span><input class="input" name="cupoCaminantes" type="number" value="${cfg.cupoCaminantes}"></label>
        <label class="field"><span>Cupo de servidores</span><input class="input" name="cupoServidores" type="number" value="${cfg.cupoServidores}"></label>
      </div>
      <h2>Prendas</h2>
      <div id="prendas">${cfg.prendas.map(prendaHtml).join('')}</div>
      <button type="button" class="btn btn-ghost btn-sm" id="addPrenda">+ Agregar prenda</button>
      <p class="error" id="err"></p>
      <button class="btn btn-primary">Guardar configuración</button>
    </form>
    <section class="card">
      <h2>Parroquias</h2>
      <ul class="plist">${c.parroquias.map((p) => `<li class="row"><a href="#/parroquia/${p.id}" style="flex:1">${esc(p.nombre)}</a>
        <button class="btn btn-ghost btn-sm renombrar" data-id="${p.id}" data-n="${esc(p.nombre)}">Renombrar</button></li>`).join('')}</ul>
      <form id="fp" class="row"><input class="input" name="nombre" placeholder="Nueva parroquia" required style="flex:1"><button class="btn btn-green">Agregar</button></form>
    </section>`);
  const bindQuitar = () => $$('.quitar').forEach((b) => { b.onclick = () => b.closest('.prenda').remove(); });
  bindQuitar();
  $('#addPrenda').onclick = () => { $('#prendas').insertAdjacentHTML('beforeend', prendaHtml()); bindQuitar(); };
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(e.target);
    const prendas = $$('.prenda').map((row) => Object.fromEntries($$('[data-k]', row).map((i) => [i.dataset.k, i.value])));
    const config = { ...d, prendas };
    try {
      await api('PUT', `/api/ciudades/${c.id}`, { nombre: d.nombre, moneda: d.moneda, config });
      toast('Configuración guardada');
      vistaCiudad(id);
    } catch (err) { $('#err').textContent = err.message; }
  };
  $('#fp').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('POST', `/api/ciudades/${c.id}/parroquias`, formData(e.target)); vistaCiudad(id); } catch (err) { toast(err.message, true); }
  };
  $$('.renombrar').forEach((b) => { b.onclick = async () => {
    const nombre = prompt('Nuevo nombre de la parroquia', b.dataset.n);
    if (!nombre) return;
    try { await api('PUT', `/api/parroquias/${b.dataset.id}`, { nombre }); vistaCiudad(id); } catch (err) { toast(err.message, true); }
  }; });
}

// ---------- Parroquia ----------
async function vistaParroquia(id) {
  cargando();
  const p = await api('GET', `/api/parroquias/${id}`);
  render(`
    <div class="crumbs"><a href="#/">Inicio</a> › ${esc(p.ciudad)} › ${esc(p.nombre)}</div>
    <div class="head"><h1>${esc(p.nombre)}</h1><span class="spacer"></span>
      <a class="btn btn-ghost btn-sm" href="#/personas?parroquia=${p.id}">👥 ${p.personas} personas</a></div>
    <section class="card">
      <div class="head"><h2 style="margin:0">Retiros</h2><span class="spacer"></span><button class="btn btn-primary btn-sm" id="nuevo">+ Nuevo retiro</button></div>
      <form id="fn" class="card" hidden style="box-shadow:none;border:2px solid var(--line)">
        <div class="form-grid">
          <label class="field"><span>Número</span><input class="input" name="numero" type="number" min="1" placeholder="Siguiente de ${esc(p.ciudad)}"></label>
          <label class="field"><span>Desde</span><input class="input" name="fecha_inicio" type="date"></label>
          <label class="field"><span>Hasta</span><input class="input" name="fecha_fin" type="date"></label>
          <label class="field"><span>Casa de retiro</span><input class="input" name="lugar"></label>
          <label class="field"><span>Estado</span><select class="input" name="estado"><option value="preparacion">En preparación</option><option value="realizado">Ya se realizó</option></select></label>
        </div>
        <p class="error" id="err"></p>
        <button class="btn btn-green">Crear retiro</button>
      </form>
      ${p.retiros.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>Retiro</th><th>Fechas</th><th>Caminantes</th><th>Servidores</th><th>Estado</th></tr></thead><tbody>
        ${p.retiros.map((r) => `<tr class="click" data-href="#/retiro/${r.id}"><td><b>${romano(r.numero)}</b> <span class="hint">(${r.numero})</span></td>
          <td>${fechaLarga(r.fecha_inicio)}${r.fecha_fin ? ` – ${fechaLarga(r.fecha_fin)}` : ''}</td><td>${r.caminantes}</td><td>${r.servidores}</td>
          <td>${r.estado === 'realizado' ? '<span class="tag tag-green">Realizado</span>' : '<span class="tag tag-orange">En preparación</span>'}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="empty">Aún no hay retiros. Crea uno o importa los Excel del último retiro.</p>'}
    </section>
    <section class="card">
      <div class="head"><h2 style="margin:0">Reuniones</h2><span class="spacer"></span>
        <a class="btn btn-ghost btn-sm" href="#/parroquia/${p.id}/ciclo">📊 Asistencia del ciclo</a>
        <button class="btn btn-primary btn-sm" id="nuevaReunion">+ Reunión de hoy</button></div>
      <p class="hint" id="cicloTxt"></p>
      <div id="reuniones"><p class="empty">Cargando…</p></div>
    </section>`);
  const rs = await api('GET', `/api/parroquias/${p.id}/reuniones`);
  $('#cicloTxt').textContent = rs.ciclo.desde
    ? `Ciclo actual: desde el Retiro ${romano(rs.ciclo.numero)} (${fechaLarga(rs.ciclo.desde)}).`
    : 'Todavía no hay un retiro con fecha: el ciclo cuenta todas las reuniones.';
  $('#reuniones').innerHTML = rs.reuniones.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>Fecha</th><th>Tema</th><th>Asistentes</th><th></th></tr></thead><tbody>
    ${rs.reuniones.map((x) => `<tr class="click" data-href="#/reunion/${x.id}"><td>${fechaLarga(x.fecha)}${x.hora ? ` <span class="hint">${esc(x.hora)}</span>` : ''}</td>
      <td>${esc(x.tema)}</td><td><b>${x.asistentes}</b>${x.incompletas ? ` <span class="hint" title="Marcaron solo la entrada o solo la salida">+${x.incompletas} incompletas</span>` : ''}${x.pendientes ? ` <span class="tag tag-orange">${x.pendientes} por aprobar</span>` : ''}</td>
      <td>${x.abierta ? '<span class="tag tag-green">Abierta</span>' : '<span class="tag">Cerrada</span>'}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="empty">Aún no hay reuniones. Crea la de hoy y muestra el QR.</p>';
  $$('#reuniones tr[data-href]').forEach((tr) => { tr.onclick = () => go(tr.dataset.href); });
  $('#nuevaReunion').onclick = async () => {
    const tema = prompt('Tema de la reunión (opcional)', '') ?? null;
    if (tema === null) return;
    const hoy = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    try { const { id: rid } = await api('POST', `/api/parroquias/${p.id}/reuniones`, { tema, fecha: hoy }); go(`#/reunion/${rid}`); } catch (err) { toast(err.message, true); }
  };
  $('#nuevo').onclick = () => { $('#fn').hidden = !$('#fn').hidden; };
  $('#fn').onsubmit = async (e) => {
    e.preventDefault();
    try { const { id: rid } = await api('POST', '/api/retiros', { ...formData(e.target), parroquia_id: p.id }); go(`#/retiro/${rid}`); } catch (err) { $('#err').textContent = err.message; }
  };
  $$('tr[data-href]').forEach((tr) => { tr.onclick = () => go(tr.dataset.href); });
}

// ---------- Retiro ----------
async function vistaRetiro(id, tabInicial) {
  cargando();
  const r = await api('GET', `/api/retiros/${id}`);
  const cam = r.participantes.filter((x) => x.rol === 'caminante');
  const ser = r.participantes.filter((x) => x.rol === 'servidor');
  const cuentan = (l) => l.filter((x) => x.estado === 'confirmado').length;
  const pendientes = (l) => l.filter((x) => x.estado === 'inscrito').length;
  const orden = { confirmado: 0, inscrito: 1, retirado: 2 };
  const ordenar = (l) => [...l].sort((a, b) => orden[a.estado] - orden[b.estado]);
  const tab = tabInicial || 'caminante';
  const fila = (x) => `<tr class="click ${x.estado === 'retirado' ? 'muted' : ''}" data-persona="${x.persona_id}">
      <td><b>${esc(x.nombres)} ${esc(x.apellidos)}</b>${x.apodo ? `<br><span class="hint">${esc(x.apodo)}</span>` : ''}
        ${x.enLinea ? ' <span class="tag" title="Se inscribió con el enlace">En línea</span>' : ''}${x.datosNuevos ? ' <span class="tag tag-orange" title="Ya estaba registrado y envió datos que no reemplazamos. Revisa la ficha.">Revisar datos</span>' : ''}</td>
      <td>${edad(x.fecha_nac)}</td><td>${esc(x.sexo)}</td><td>${esc(x.talla)}</td><td>${esc(x.parroquia || '')}</td>
      ${x.rol === 'caminante' ? `<td>${dinero(x.abonado, r.config.moneda || r.moneda)}${x.abonado < r.config.valorRetiro && x.estado !== 'retirado' ? `<br><span class="hint">debe ${dinero(r.config.valorRetiro - x.abonado, r.config.moneda || r.moneda)}</span>` : ''}</td>` : ''}
      <td>${x.sorpresa ? '<span class="tag tag-orange" title="No contactar al caminante">Sorpresa</span> ' : ''}
        <select class="input estado" data-id="${x.id}" style="width:auto;padding:.2em .5em" onclick="event.stopPropagation()">
          ${['inscrito', 'confirmado', 'retirado'].map((s) => `<option ${s === x.estado ? 'selected' : ''} ${x.rol === 'caminante' && s === 'confirmado' && x.estado !== 'confirmado' ? 'disabled' : ''} value="${s}">${ESTADOS[x.rol][s]}</option>`).join('')}
        </select></td></tr>`;
  render(`
    <div class="crumbs"><a href="#/">Inicio</a> › ${esc(r.ciudad)} › <a href="#/parroquia/${r.parroquia_id}">${esc(r.parroquia)}</a> › Retiro ${romano(r.numero)}</div>
    <div class="head"><h1>${esc(nombreRetiro(r))}</h1>
      ${r.estado === 'realizado' ? '<span class="tag tag-green">Realizado</span>' : '<span class="tag tag-orange">En preparación</span>'}
      <span class="spacer"></span>
      <a class="btn btn-green btn-sm" href="#/retiro/${r.id}/importar">⬆️ Cargar Excel</a>
      <button class="btn btn-ghost btn-sm" id="editar">Editar datos</button></div>
    <p class="hint">${esc(r.parroquia)}${r.lugar ? ` · ${esc(r.lugar)}` : ''}${r.fecha_inicio ? ` · ${fechaLarga(r.fecha_inicio)}${r.fecha_fin ? ` – ${fechaLarga(r.fecha_fin)}` : ''}` : ''}</p>
    <form id="fe" class="card" hidden>
      <div class="form-grid">
        <label class="field"><span>Número</span><input class="input" name="numero" type="number" value="${r.numero}"></label>
        <label class="field"><span>Desde</span><input class="input" name="fecha_inicio" type="date" value="${esc(r.fecha_inicio)}"></label>
        <label class="field"><span>Hasta</span><input class="input" name="fecha_fin" type="date" value="${esc(r.fecha_fin)}"></label>
        <label class="field"><span>Casa de retiro</span><input class="input" name="lugar" value="${esc(r.lugar)}"></label>
        <label class="field"><span>Estado</span><select class="input" name="estado"><option value="preparacion">En preparación</option><option value="realizado" ${r.estado === 'realizado' ? 'selected' : ''}>Ya se realizó</option></select></label>
        <label class="field"><span>Valor del retiro (${esc(r.config.moneda || r.moneda)})</span><input class="input" name="valorRetiro" type="number" min="0" step="1000" value="${r.config.valorRetiro}"></label>
        <label class="field"><span>Cupo de caminantes</span><input class="input" name="cupoCaminantes" type="number" min="0" value="${r.config.cupoCaminantes}"></label>
        <label class="field"><span>Cupo de servidores</span><input class="input" name="cupoServidores" type="number" min="0" value="${r.config.cupoServidores}"></label>
      </div>
      <p class="hint">Cuando marques el retiro como realizado, sus caminantes pasan a ser miembros y pueden asistir a reuniones.</p>
      <button class="btn btn-primary">Guardar</button>
    </form>
    <div class="stats">
      <div class="stat"><b>${cuentan(cam)} / ${r.config.cupoCaminantes}</b><span>Caminantes que pagaron todo</span></div>
      <div class="stat"><b>${pendientes(cam)}</b><span>Inscritos que aún deben</span></div>
      <div class="stat"><b>${cuentan(ser)} / ${r.config.cupoServidores}</b><span>Servidores confirmados</span></div>
      <div class="stat"><b>${dinero(r.config.valorRetiro, r.config.moneda || r.moneda)}</b><span>Valor del retiro</span></div>
      <div class="stat"><b>${cam.filter((x) => x.sorpresa).length}</b><span>Sorpresas</span></div>
    </div>
    <p class="hint">Un caminante solo cuenta (cupo, mesas, habitaciones y la regla de un solo retiro) cuando pagó el valor completo y queda en "Pagó todo · cuenta". Con abonos parciales sigue inscrito y se le sigue cobrando.</p>
    <section class="card"><div class="row"><h2 style="flex:1;margin:0">Inscripción en línea</h2>
      <label class="check" style="margin:0"><input type="checkbox" id="abiertas" ${r.inscripciones ? 'checked' : ''}> Recibiendo inscripciones</label></div>
      ${r.inscripciones ? `<p class="hint">Comparte estos enlaces por WhatsApp. Reemplazan los Google Forms: lo que llenen llega directo aquí.</p>
      ${[['c', 'Caminantes'], ['s', 'Servidores']].map(([k, t]) => `<div class="linkbox"><b style="width:6.5rem">${t}</b>
        <input class="input" readonly value="${esc(`${location.origin}/inscripcion/${r.codigo}/${k}`)}">
        <button type="button" class="btn btn-ghost btn-sm copiar">Copiar</button></div>`).join('')}`
        : '<p class="hint">Las inscripciones están cerradas. Quien abra el enlace verá un aviso.</p>'}
    </section>
    <section class="card">
      <div class="tabs"><button data-tab="caminante" class="${tab === 'caminante' ? 'on' : ''}">Caminantes (${cam.length})</button>
        <button data-tab="servidor" class="${tab === 'servidor' ? 'on' : ''}">Servidores (${ser.length})</button>
        <button data-tab="cobros" class="${tab === 'cobros' ? 'on' : ''}">Pagos y cobros</button>
        <button data-tab="prendas" class="${tab === 'prendas' ? 'on' : ''}">Prendas</button>
        <button data-tab="mesas" class="${tab === 'mesas' ? 'on' : ''}">Mesas</button>
        <button data-tab="habitaciones" class="${tab === 'habitaciones' ? 'on' : ''}">Habitaciones</button>
        <button data-tab="funciones" class="${tab === 'funciones' ? 'on' : ''}">Funciones</button>
        <button data-tab="programa" class="${tab === 'programa' ? 'on' : ''}">Minuto a minuto</button></div>
      ${['cobros', 'prendas', 'mesas', 'habitaciones', 'funciones', 'programa'].includes(tab) ? '<div id="panel"><p class="empty">Cargando…</p></div>' : `<div class="toolbar"><input class="input" id="buscar" placeholder="Agregar persona: busca por nombre o documento…">
        <a class="btn btn-ghost btn-sm" href="#/persona/nueva">+ Persona nueva</a></div>
      <div id="resultados"></div>
      <div class="table-wrap"><table class="list"><thead><tr><th>Nombre</th><th>Edad</th><th>Sexo</th><th>Talla</th><th>Parroquia</th>${tab === 'caminante' ? '<th>Abonado</th>' : ''}<th>Estado</th></tr></thead>
        <tbody>${ordenar(tab === 'caminante' ? cam : ser).map(fila).join('') || '<tr><td colspan="7" class="empty">Nadie todavía. Comparte el enlace de inscripción, importa el Excel o agrega personas.</td></tr>'}</tbody></table></div>`}
    </section>
    <section class="card"><h2>Próximos módulos</h2><div class="soon">Buses, palancas, autorizaciones, inventarios y escarapelas llegan en las próximas etapas.</div></section>`);
  $('#editar').onclick = () => { $('#fe').hidden = !$('#fe').hidden; };
  $('#fe').onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(e.target);
    const config = { ...r.config, valorRetiro: d.valorRetiro, cupoCaminantes: d.cupoCaminantes, cupoServidores: d.cupoServidores };
    try { await api('PUT', `/api/retiros/${r.id}`, { ...d, config }); toast('Retiro guardado'); vistaRetiro(id, tab); } catch (err) { toast(err.message, true); }
  };
  $$('.tabs button').forEach((b) => { b.onclick = () => vistaRetiro(id, b.dataset.tab); });
  $('#abiertas').onchange = async (e) => {
    try { await api('PUT', `/api/retiros/${r.id}`, { inscripciones: e.target.checked }); vistaRetiro(id, tab); } catch (err) { toast(err.message, true); }
  };
  $$('.copiar').forEach((b) => { b.onclick = async () => {
    const i = b.previousElementSibling; i.select();
    try { await navigator.clipboard.writeText(i.value); } catch { document.execCommand('copy'); }
    toast('Enlace copiado');
  }; });
  if (tab === 'cobros') return panelCobros(r, () => vistaRetiro(id, tab));
  if (tab === 'prendas') return panelPrendas(r, () => vistaRetiro(id, tab));
  if (tab === 'mesas') return panelMesas(r);
  if (tab === 'habitaciones') return panelHabitaciones(r);
  if (tab === 'funciones') return panelFunciones(r);
  if (tab === 'programa') return panelPrograma(r);
  $$('tr[data-persona]').forEach((tr) => { tr.onclick = () => go(`#/persona/${tr.dataset.persona}`); });
  $$('.estado').forEach((s) => { s.onchange = async () => {
    try { await api('PUT', `/api/participaciones/${s.dataset.id}`, { estado: s.value }); toast('Estado actualizado'); } catch (err) { toast(err.message, true); }
  }; });
  let timer;
  $('#buscar').oninput = (e) => {
    clearTimeout(timer);
    const q = e.target.value.trim();
    if (q.length < 2) { $('#resultados').innerHTML = ''; return; }
    timer = setTimeout(async () => {
      const ya = new Set(r.participantes.map((x) => x.persona_id));
      const lista = (await api('GET', `/api/personas?q=${encodeURIComponent(q)}&limit=8`)).filter((x) => !ya.has(x.id));
      $('#resultados').innerHTML = lista.map((x) => `<div class="row" style="padding:.3rem 0">
        <span style="flex:1">${esc(x.nombres)} ${esc(x.apellidos)} <span class="hint">${esc(x.parroquia || '')}${x.retiro_caminante ? ` · fue caminante (${esc(x.retiro_caminante)})` : ''}</span></span>
        <button class="btn btn-green btn-sm add" data-id="${x.id}">Agregar como ${tab}</button></div>`).join('') || '<p class="hint">Sin resultados.</p>';
      $$('.add').forEach((b) => { b.onclick = async () => {
        try { await api('POST', `/api/retiros/${r.id}/participantes`, { persona_id: Number(b.dataset.id), rol: tab }); vistaRetiro(id, tab); } catch (err) { toast(err.message, true); }
      }; });
    }, 250);
  };
}

// ---------- Pagos y cobros ----------
const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// Enlace de WhatsApp: celulares de Colombia (10 dígitos) o Guatemala (8 dígitos).
const whatsapp = (cel, texto) => {
  const d = String(cel || '').replace(/\D/g, '');
  if (!d) return '';
  const n = d.length === 10 ? `57${d}` : d.length === 8 ? `502${d}` : d;
  return `https://wa.me/${n}?text=${encodeURIComponent(texto)}`;
};

async function panelCobros(r, recargar) {
  const c = await api('GET', `/api/retiros/${r.id}/cuentas`);
  const m = c.moneda;
  const s = c.resumen;
  let soloDeben = true;
  const pintar = () => {
    const lista = c.personas.filter((x) => !soloDeben || x.debe_retiro > 0 || x.debe_prendas > 0);
    $('#panel').innerHTML = `
      <div class="stats">
        <div class="stat"><b>${dinero(s.recaudadoRetiro, m)}</b><span>Recaudado del retiro</span></div>
        <div class="stat"><b>${dinero(s.porCobrarRetiro, m)}</b><span>Por cobrar del retiro</span></div>
        <div class="stat"><b>${dinero(s.recaudadoPrendas, m)}</b><span>Recaudado de prendas</span></div>
        <div class="stat"><b>${dinero(s.porCobrarPrendas, m)}</b><span>Por cobrar de prendas</span></div>
      </div>
      <label class="check"><input type="checkbox" id="soloDeben" ${soloDeben ? 'checked' : ''}> Mostrar solo quienes deben (${c.personas.filter((x) => x.debe_retiro > 0 || x.debe_prendas > 0).length})</label>
      <div class="table-wrap"><table class="list"><thead><tr><th>Nombre</th><th>Retiro</th><th>Prendas</th><th>Cobrar a</th><th></th></tr></thead><tbody>
      ${lista.map((x) => {
        const quien = x.sorpresa || !x.celular ? x.acudiente : { nombre: x.nombres.split(' ')[0], celular: x.celular };
        const deuda = [x.debe_retiro ? `${dinero(x.debe_retiro, m)} del retiro` : '', x.debe_prendas ? `${dinero(x.debe_prendas, m)} de prendas` : ''].filter(Boolean).join(' y ');
        const msg = `Hola ${quien?.nombre?.split(' ')[0] || ''}, te escribimos de PATAH. ${x.sorpresa || !x.celular ? `Para el retiro de ${x.nombres.split(' ')[0]} queda` : 'Para tu retiro queda'} pendiente ${deuda}. ¡Gracias!`;
        const wa = deuda && quien?.celular ? whatsapp(quien.celular, msg) : '';
        return `<tr data-p="${x.id}">
          <td><a href="#/persona/${x.id}"><b>${esc(x.nombres)} ${esc(x.apellidos)}</b></a><br><span class="hint">${x.rol === 'caminante' ? 'Caminante' : 'Servidor'}${x.sorpresa ? ' · <span class="tag tag-orange">Sorpresa: no llamar al caminante</span>' : ''}</span></td>
          <td>${x.rol === 'caminante' ? `${dinero(x.pagado_retiro, m)}${x.debe_retiro ? `<br><span class="tag tag-red">debe ${dinero(x.debe_retiro, m)}</span>` : '<br><span class="tag tag-green">al día</span>'}` : '<span class="hint">—</span>'}</td>
          <td>${x.total_prendas ? `${dinero(x.pagado_prendas, m)} de ${dinero(x.total_prendas, m)}${x.debe_prendas ? `<br><span class="tag tag-red">debe ${dinero(x.debe_prendas, m)}</span>` : ''}` : '<span class="hint">—</span>'}</td>
          <td>${quien?.celular ? `${esc(quien.nombre || '')}${quien.parentesco ? ` <span class="hint">(${esc(quien.parentesco)})</span>` : ''}<br><span class="hint">${esc(quien.celular)}</span>` : '<span class="hint">Sin celular</span>'}</td>
          <td style="white-space:nowrap"><button class="btn btn-green btn-sm abonar">+ Pago</button> <button class="btn btn-ghost btn-sm historial">Ver</button>
            ${wa ? ` <a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="${esc(wa)}">WhatsApp</a>` : ''}</td></tr>
          <tr class="detalle" data-for="${x.id}" hidden><td colspan="5"></td></tr>`;
      }).join('') || '<tr><td colspan="5" class="empty">Nadie debe nada. 🎉</td></tr>'}
      </tbody></table></div>`;
    $('#soloDeben').onchange = (e) => { soloDeben = e.target.checked; pintar(); };
    $$('#panel .abonar').forEach((b) => { b.onclick = () => {
      const pid = Number(b.closest('tr').dataset.p);
      const x = c.personas.find((y) => y.id === pid);
      const det = $(`tr.detalle[data-for="${pid}"]`);
      det.hidden = false;
      det.firstElementChild.innerHTML = `<form class="form-grid pago">
        <label class="field"><span>Valor</span><input class="input" name="valor" type="number" min="1" step="1" required value="${x.debe_retiro || x.debe_prendas || ''}"></label>
        <label class="field"><span>Concepto</span><select class="input" name="concepto">
          ${x.rol === 'caminante' ? `<option value="retiro" ${x.debe_retiro || !x.debe_prendas ? 'selected' : ''}>Retiro</option>` : ''}<option value="prendas" ${x.rol !== 'caminante' || (!x.debe_retiro && x.debe_prendas) ? 'selected' : ''}>Prendas</option></select></label>
        <label class="field"><span>Fecha</span><input class="input" name="fecha" type="date" value="${hoy()}"></label>
        <label class="field"><span>Medio</span><select class="input" name="medio"><option>Efectivo</option><option>Nequi</option><option>Daviplata</option><option>Transferencia</option><option>Otro</option></select></label>
        <label class="field"><span>Nota</span><input class="input" name="nota"></label>
        <div class="field"><span>&nbsp;</span><button class="btn btn-primary">Guardar pago</button></div></form>`;
      det.querySelector('form').onsubmit = async (e) => {
        e.preventDefault();
        try {
          const out = await api('POST', `/api/retiros/${r.id}/pagos`, { ...formData(e.target), persona_id: pid });
          toast(out.aviso || 'Pago registrado', !!out.aviso);
          recargar();
        } catch (err) { toast(err.message, true); }
      };
    }; });
    $$('#panel .historial').forEach((b) => { b.onclick = async () => {
      const pid = Number(b.closest('tr').dataset.p);
      const det = $(`tr.detalle[data-for="${pid}"]`);
      det.hidden = false;
      const pagos = await api('GET', `/api/retiros/${r.id}/pagos?persona=${pid}`);
      det.firstElementChild.innerHTML = pagos.length ? `<table class="list"><tbody>${pagos.map((g) => `<tr>
          <td>${fechaLarga(g.fecha)}</td><td>${g.concepto === 'retiro' ? 'Retiro' : 'Prendas'}</td><td><b>${dinero(g.valor, m)}</b></td>
          <td class="hint">${esc(g.medio)}${g.nota ? ` · ${esc(g.nota)}` : ''}${g.registro ? ` · registró ${esc(g.registro)}` : ''}</td>
          <td><button class="btn btn-danger btn-sm borrar" data-id="${g.id}">Borrar</button></td></tr>`).join('')}</tbody></table>`
        : '<p class="hint">Sin pagos registrados.</p>';
      $$('.borrar', det).forEach((x) => { x.onclick = async () => {
        if (!confirm('¿Borrar este pago?')) return;
        try { await api('DELETE', `/api/pagos/${x.dataset.id}`); toast('Pago borrado'); recargar(); } catch (err) { toast(err.message, true); }
      }; });
    }; });
  };
  pintar();
}

async function panelPrendas(r, recargar) {
  const [d, cuentas] = await Promise.all([api('GET', `/api/retiros/${r.id}/pedidos`), api('GET', `/api/retiros/${r.id}/cuentas`)]);
  const m = d.moneda;
  const total = d.totales.reduce((a, x) => a + x.valor, 0);
  const personas = cuentas.personas;
  $('#panel').innerHTML = `
    <div class="card" style="margin-bottom:1rem"><div class="row"><h3 style="flex:1;margin:0">Enlace para pedir prendas</h3>
      <label class="check" style="margin:0"><input type="checkbox" id="pedAbiertos" ${r.pedidos_abiertos ? 'checked' : ''}> Recibiendo pedidos</label></div>
      ${r.pedidos_abiertos ? `<p class="hint">Cualquier inscrito en el retiro (caminante o servidor) pide con su documento y fecha de nacimiento, y puede volver a cambiar su pedido.</p>
      <div class="linkbox"><input class="input" readonly value="${esc(`${location.origin}/prendas/${r.codigo}`)}"><button type="button" class="btn btn-ghost btn-sm copiar">Copiar</button></div>`
        : '<p class="hint">Los pedidos en línea están cerrados.</p>'}</div>
    ${d.prendas.length ? '' : `<p class="notice">Este retiro no tiene prendas en el catálogo. Agrégalas en la configuración de la ciudad (⚙️ Configurar ciudad).</p>`}
    <h3>Para mandar a hacer</h3>
    ${d.totales.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>Prenda</th><th>Color</th><th>Talla</th><th>Cantidad</th><th>Valor</th></tr></thead><tbody>
      ${d.totales.map((x) => `<tr><td>${esc(x.prenda)}</td><td>${esc(x.color)}</td><td>${esc(x.talla)}</td><td><b>${x.cantidad}</b></td><td>${dinero(x.valor, m)}</td></tr>`).join('')}
      <tr><td colspan="3"><b>Total</b></td><td><b>${d.totales.reduce((a, x) => a + x.cantidad, 0)}</b></td><td><b>${dinero(total, m)}</b></td></tr></tbody></table></div>`
      : '<p class="hint">Nadie ha pedido prendas todavía. Abre el enlace para pedir prendas, o agrégalas aquí.</p>'}
    ${d.prendas.length ? `<h3>Agregar pedido</h3><form id="fp" class="form-grid">
      <label class="field"><span>Persona</span><select class="input" name="persona_id" required><option value="">—</option>
        ${personas.map((x) => `<option value="${x.id}">${esc(x.nombres)} ${esc(x.apellidos)}</option>`).join('')}</select></label>
      <label class="field"><span>Prenda</span><select class="input" name="prenda">${d.prendas.map((p) => `<option>${esc(p.nombre)}</option>`).join('')}</select></label>
      <label class="field"><span>Color</span><select class="input" name="color"></select></label>
      <label class="field"><span>Talla</span><select class="input" name="talla"></select></label>
      <label class="field"><span>Cantidad</span><input class="input" name="cantidad" type="number" min="1" max="20" value="1"></label>
      <div class="field"><span>&nbsp;</span><button class="btn btn-primary">Agregar</button></div></form>` : ''}
    <h3>Pedidos por persona</h3>
    ${d.pedidos.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>Persona</th><th>Prenda</th><th>Color</th><th>Talla</th><th>Cant.</th><th>Valor</th><th></th></tr></thead><tbody>
      ${d.pedidos.map((x) => `<tr><td><a href="#/persona/${x.persona_id}">${esc(x.nombres)} ${esc(x.apellidos)}</a></td><td>${esc(x.prenda)}</td><td>${esc(x.color)}</td><td>${esc(x.talla)}</td>
        <td>${x.cantidad}</td><td>${dinero(x.cantidad * x.precio, m)}</td><td><button class="btn btn-danger btn-sm quitarPedido" data-id="${x.id}">Quitar</button></td></tr>`).join('')}
      </tbody></table></div><p class="hint">Los pagos de prendas se registran en la pestaña Pagos y cobros.</p>` : '<p class="hint">Sin pedidos.</p>'}`;
  $('#pedAbiertos').onchange = async (e) => {
    try { await api('PUT', `/api/retiros/${r.id}`, { pedidos_abiertos: e.target.checked }); recargar(); } catch (err) { toast(err.message, true); }
  };
  $$('#panel .copiar').forEach((b) => { b.onclick = async () => {
    const i = b.previousElementSibling; i.select();
    try { await navigator.clipboard.writeText(i.value); } catch { document.execCommand('copy'); }
    toast('Enlace copiado');
  }; });
  const fp = $('#fp');
  if (fp) {
    const opciones = () => {
      const p = d.prendas.find((x) => x.nombre === fp.prenda.value) || {};
      fp.color.innerHTML = (p.colores?.length ? p.colores : ['']).map((c) => `<option>${esc(c)}</option>`).join('');
      fp.talla.innerHTML = (p.tallas?.length ? p.tallas : ['']).map((t) => `<option>${esc(t)}</option>`).join('');
    };
    fp.prenda.onchange = opciones; opciones();
    fp.onsubmit = async (e) => {
      e.preventDefault();
      try { await api('POST', `/api/retiros/${r.id}/pedidos`, formData(fp)); toast('Pedido agregado'); recargar(); } catch (err) { toast(err.message, true); }
    };
  }
  $$('#panel .quitarPedido').forEach((b) => { b.onclick = async () => {
    if (!confirm('¿Quitar este pedido?')) return;
    try { await api('DELETE', `/api/pedidos/${b.dataset.id}`); toast('Pedido quitado'); recargar(); } catch (err) { toast(err.message, true); }
  }; });
}

// ---------- Mesas y habitaciones ----------
const SEXO = { F: 'Mujer', M: 'Hombre' };
const sexoTag = (x) => (x.sexo ? `<span class="sx sx-${x.sexo}" title="${SEXO[x.sexo]}">${x.sexo === 'F' ? 'M' : 'H'}</span>` : '<span class="sx" title="Falta el sexo">?</span>');
const nombreCorto = (x) => `${esc(x.nombres)} ${esc(x.apellidos)}${x.apodo ? ` <span class="hint">(${esc(x.apodo)})</span>` : ''}`;
let incluirInscritosLog = false;

// Bloque para completar el sexo que no traían los formularios viejos.
function bloqueSexo(lista, recargar) {
  if (!lista.length) return '';
  setTimeout(() => {
    $('#sugerirSexo').onclick = () => { $$('.selSexo').forEach((s) => { if (!s.value && s.dataset.sug) s.value = s.dataset.sug; }); };
    $('#guardarSexo').onclick = async () => {
      const cambios = $$('.selSexo').filter((s) => s.value).map((s) => ({ id: Number(s.dataset.id), sexo: s.value }));
      if (!cambios.length) return toast('Escoge el sexo de al menos una persona', true);
      try { const o = await api('PUT', '/api/personas-sexo', { lista: cambios }); toast(`${o.actualizadas} personas actualizadas`); recargar(); } catch (err) { toast(err.message, true); }
    };
  });
  return `<div class="notice no-print"><b>A ${lista.length} personas les falta el sexo.</b> Lo necesito para no mezclar hombres y mujeres en los cuartos y balancear las mesas.
    <p class="hint">"Sugerir por el nombre" llena lo que falta según el primer nombre. Revísalo antes de guardar.</p>
    <div class="sexo-grid scroll">${lista.map((x) => `<label>${esc(x.nombres)} ${esc(x.apellidos)} <span class="hint">${x.rol === 'caminante' ? 'C' : 'S'}</span>
      <select class="input selSexo" data-id="${x.persona_id}" data-sug="${x.sexoSugerido || ''}"><option value="">—</option><option value="F">Mujer</option><option value="M">Hombre</option></select></label>`).join('')}</div>
    <div class="row" style="margin-top:.6rem"><button type="button" class="btn btn-ghost btn-sm" id="sugerirSexo">Sugerir por el nombre</button>
      <button type="button" class="btn btn-primary btn-sm" id="guardarSexo">Guardar</button></div></div>`;
}

async function panelMesas(r) {
  const cargar = async () => {
    const d = await api('GET', `/api/retiros/${r.id}/logistica`);
    const visibles = d.personas.filter((x) => x.rol === 'servidor' || x.estado === 'confirmado' || incluirInscritosLog || x.mesa);
    const cam = visibles.filter((x) => x.rol === 'caminante');
    const sop = d.personas.filter((x) => x.rol === 'servidor' && x.soporte);
    const N = d.numMesas;
    const opciones = (x) => `<select class="mover" data-id="${x.id}"><option value="">Sin mesa</option>${Array.from({ length: N }, (_, i) => `<option value="${i + 1}" ${x.mesa === i + 1 ? 'selected' : ''}>Mesa ${i + 1}</option>`).join('')}</select>`;
    const fila = (x) => `<li>${sexoTag(x)} <span class="nm">${nombreCorto(x)}</span><span class="hint">${x.edad ?? ''}</span>${x.rol === 'caminante' && x.estado !== 'confirmado' ? ' <span class="tag tag-red" title="Aún no ha pagado todo">debe</span>' : ''}${opciones(x)}</li>`;
    const exper = (x) => `<span class="hint" title="Retiros servidos · veces soporte de mesa">${x.servicios || 0}R·${x.mesas || 0}M</span>`;
    const filaSop = (x) => `<li><button class="marca ${x.soporte_principal ? 'on' : ''} principal no-print" data-id="${x.id}" title="${x.soporte_principal ? 'Soporte 1 de la mesa' : 'Hacer soporte 1'}">1</button>${x.soporte_principal ? '<b class="print-only">1.</b>' : ''}
      ${sexoTag(x)} <span class="nm">${nombreCorto(x)}</span>${exper(x)}${opciones(x)}</li>`;
    const mesas = Array.from({ length: N }, (_, i) => {
      const n = i + 1;
      const c = cam.filter((x) => x.mesa === n).sort((a, b) => (b.edad ?? 0) - (a.edad ?? 0));
      const s = visibles.filter((x) => x.rol === 'servidor' && x.mesa === n).sort((a, b) => b.soporte_principal - a.soporte_principal);
      const edades = c.map((x) => x.edad).filter((e) => e !== null);
      const hH = c.filter((x) => x.sexo === 'M').length; const hF = c.filter((x) => x.sexo === 'F').length;
      const solo = hH === 1 ? 'un solo hombre' : hF === 1 ? 'una sola mujer' : '';
      return `<div class="mesa card"><h3>Mesa ${n} <span class="hint">${c.length} caminantes${edades.length ? ` · ${Math.min(...edades)}–${Math.max(...edades)} años` : ''} · ${c.filter((x) => x.sexo === 'F').length}M ${c.filter((x) => x.sexo === 'M').length}H</span></h3>
        ${solo ? `<p class="no-print"><span class="tag tag-red">Ojo: ${solo}</span></p>` : ''}
        <p class="sub">Soportes${s.length < d.soportesPorMesa ? ` <span class="tag tag-orange">faltan ${d.soportesPorMesa - s.length}</span>` : ''}</p><ul>${s.map(filaSop).join('')}</ul>
        <input class="input addSoporte no-print" data-mesa="${n}" list="listaServidores" placeholder="+ Añadir soporte: escribe el nombre…" autocomplete="off">
        <p class="sub">Caminantes</p><ul>${c.map(fila).join('') || '<li class="hint">—</li>'}</ul></div>`;
    }).join('');
    const sinMesa = visibles.filter((x) => !x.mesa && (x.rol === 'caminante' || x.soporte));
    const servidores = d.personas.filter((x) => x.rol === 'servidor');
    $('#panel').innerHTML = `
      ${bloqueSexo(visibles.filter((x) => !x.sexo), cargar)}
      <div class="toolbar no-print">
        <label class="field" style="width:7rem"><span>Mesas</span><input class="input" id="numMesas" type="number" min="1" max="40" value="${N}"></label>
        <label class="field" style="width:9rem"><span>Soportes por mesa</span><input class="input" id="sopMesa" type="number" min="0" max="10" value="${d.soportesPorMesa}"></label>
        <button class="btn btn-primary btn-sm" id="proponer">Proponer mesas</button>
        <button class="btn btn-ghost btn-sm" id="completar" title="Deja quietos a quienes ya tienen mesa">Ubicar solo a los que faltan</button>
        <button class="btn btn-ghost btn-sm" data-imprimir="1">Imprimir</button></div>
      <label class="check no-print"><input type="checkbox" id="inclInscritos" ${incluirInscritosLog ? 'checked' : ''}> Incluir caminantes que aún no han pagado todo</label>
      <p class="hint no-print">El soporte 1 de cada mesa (botón "1") lo propone la app: quien más retiros ha servido y más veces ha sido soporte de mesa (R = retiros servidos, M = veces de mesa). La propuesta reparte a los caminantes por edad (la mesa 1 los mayores). Manda la edad, pero ninguna mesa queda con un solo hombre o una sola mujer (mejor ninguno que uno solo), y los hermanos quedan separados. Después mueve a quien quieras con el selector.</p>
      <details class="card no-print"><summary><b>Soportes: ${sop.length} de ${servidores.length} servidores</b> <span class="hint">(se necesitan ${N * d.soportesPorMesa})</span></summary>
        <p class="hint">Marca qué servidores acompañan una mesa. Los demás quedan para logística, cocina, etc.</p>
        <input class="input" id="filtroSop" placeholder="Escribe un nombre para buscar…" style="margin-bottom:.6rem" autocomplete="off">
        <div class="sexo-grid" id="gridSop">${servidores.map((x) => `<label class="check" data-q="${esc(`${x.nombres} ${x.apellidos} ${x.apodo || ''}`)}"><input type="checkbox" class="esSoporte" data-id="${x.id}" ${x.soporte ? 'checked' : ''}> ${sexoTag(x)} ${esc(x.nombres)} ${esc(x.apellidos)} <span class="hint">${x.edad ?? ''}</span></label>`).join('')}</div></details>
      <datalist id="listaServidores">${servidores.map((x) => `<option value="${esc(`${x.nombres} ${x.apellidos}`)}">${x.mesa ? `Mesa ${x.mesa}` : x.soporte ? 'Soporte sin mesa' : ''}</option>`).join('')}</datalist>
      ${sinMesa.length ? `<div class="card no-print"><h3>Sin mesa (${sinMesa.length})</h3><ul class="plana">${sinMesa.map(fila).join('')}</ul></div>` : ''}
      <h2 class="print-only">${esc(nombreRetiro(r))} · Mesas</h2>
      <div class="mesas">${mesas}</div>`;
    $('#inclInscritos').onchange = (e) => { incluirInscritosLog = e.target.checked; cargar(); };
    const guardarConfig = async () => api('PUT', `/api/retiros/${r.id}/mesas`, { numMesas: $('#numMesas').value, soportesPorMesa: $('#sopMesa').value });
    $('#numMesas').onchange = async () => { await guardarConfig(); cargar(); };
    $('#sopMesa').onchange = async () => { await guardarConfig(); cargar(); };
    const proponer = (rehacer) => async () => {
      if (rehacer && cam.some((x) => x.mesa) && !confirm('Esto rehace todas las mesas y borra los cambios hechos a mano. ¿Seguir?')) return;
      try {
        await guardarConfig();
        const o = await api('POST', `/api/retiros/${r.id}/mesas/proponer`, { rehacer, incluirInscritos: incluirInscritosLog });
        toast(`Mesas listas: ${o.caminantes} caminantes y ${o.soportes} soportes${o.sinSexo ? ` (${o.sinSexo} sin sexo)` : ''}`);
        cargar();
      } catch (err) { toast(err.message, true); }
    };
    $('#proponer').onclick = proponer(true);
    $('#completar').onclick = proponer(false);
    $$('#panel .mover').forEach((s) => { s.onchange = async () => {
      try { await api('PUT', `/api/participaciones/${s.dataset.id}/logistica`, { mesa: s.value || null }); cargar(); } catch (err) { toast(err.message, true); }
    }; });
    // Buscar servidores por nombre en la lista de soportes.
    const sinTilde = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    $('#filtroSop').oninput = (e) => {
      const q = sinTilde(e.target.value.trim());
      $$('#gridSop label').forEach((l) => { l.hidden = !!q && !sinTilde(l.dataset.q).includes(q); });
    };
    // Añadir soporte desde la mesa escribiendo el nombre.
    $$('#panel .addSoporte').forEach((inp) => {
      const elegir = async () => {
        const v = sinTilde(inp.value.trim());
        if (!v) return;
        const nombre = (y) => sinTilde(`${y.nombres} ${y.apellidos}`);
        const parecidos = servidores.filter((y) => nombre(y).includes(v));
        const x = servidores.find((y) => nombre(y) === v) || (parecidos.length === 1 ? parecidos[0] : null);
        if (!x) return;
        const mesa = Number(inp.dataset.mesa);
        try {
          await api('PUT', `/api/participaciones/${x.id}/logistica`, { soporte: true, mesa });
          toast(x.mesa && x.mesa !== mesa ? `${x.nombres} pasó de la mesa ${x.mesa} a la ${mesa}` : `${x.nombres} es soporte de la mesa ${mesa}`);
          await cargar();
          $(`#panel .addSoporte[data-mesa="${mesa}"]`)?.focus();
        } catch (err) { toast(err.message, true); }
      };
      inp.addEventListener('change', elegir);
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); elegir(); } });
    });
    $$('#panel .principal').forEach((b) => { b.onclick = async () => {
      try { await api('PUT', `/api/participaciones/${b.dataset.id}/logistica`, { soporte_principal: !b.classList.contains('on') }); cargar(); } catch (err) { toast(err.message, true); }
    }; });
    $$('#panel .esSoporte').forEach((c) => { c.onchange = async () => {
      try { await api('PUT', `/api/participaciones/${c.dataset.id}/logistica`, { soporte: c.checked }); } catch (err) { toast(err.message, true); }
    }; });
    $('#panel details.card')?.addEventListener('toggle', (e) => { if (!e.target.open) cargar(); });
  };
  await cargar();
}

// Imprime solo el panel de mesas o habitaciones.
document.addEventListener('click', (e) => {
  if (!e.target.closest('[data-imprimir]')) return;
  document.body.classList.add('print-panel');
  window.print();
  document.body.classList.remove('print-panel');
});

const PARA = [['', 'Cualquiera'], ['caminante|F', 'Caminantes mujeres'], ['caminante|M', 'Caminantes hombres'], ['servidor|F', 'Servidores mujeres'], ['servidor|M', 'Servidores hombres'],
  ['caminante|', 'Caminantes'], ['servidor|', 'Servidores'], ['|F', 'Mujeres'], ['|M', 'Hombres']];
const paraDe = (h) => (h.rol || h.sexo ? `${h.rol}|${h.sexo}` : '');
const textoPara = (h) => (PARA.find(([v]) => v === paraDe(h)) || PARA[0])[1];

async function panelHabitaciones(r) {
  const cargar = async () => {
    const d = await api('GET', `/api/retiros/${r.id}/logistica`);
    const visibles = d.personas.filter((x) => x.rol === 'servidor' || x.estado === 'confirmado' || incluirInscritosLog || x.habitacion_id);
    const habs = d.habitaciones;
    const opciones = (x) => `<select class="mover" data-id="${x.id}"><option value="">Sin cuarto</option>${habs.map((h) => {
      const n = visibles.filter((y) => y.habitacion_id === h.id).length;
      return `<option value="${h.id}" ${x.habitacion_id === h.id ? 'selected' : ''}>${esc(h.nombre)} (${n}/${h.capacidad})</option>`;
    }).join('')}</select>`;
    const fila = (x) => `<li>${sexoTag(x)} <span class="nm">${nombreCorto(x)}</span><span class="hint">${x.rol === 'caminante' ? `C${x.mesa ? ` · M${x.mesa}` : ''}` : `S${x.mesa ? ` · M${x.mesa}` : ''}`}</span>${opciones(x)}</li>`;
    const alas = [...new Set(habs.map((h) => h.ala))];
    const tarjeta = (h) => {
      const o = visibles.filter((x) => x.habitacion_id === h.id);
      const avisos = [];
      if (o.length > h.capacidad) avisos.push(`sobran ${o.length - h.capacidad}`);
      if (new Set(o.map((x) => x.sexo)).size > 1) avisos.push('hombres y mujeres');
      if (new Set(o.map((x) => x.rol)).size > 1) avisos.push('caminantes y servidores juntos');
      const mesasCam = o.filter((x) => x.rol === 'caminante' && x.mesa).map((x) => x.mesa);
      if (new Set(mesasCam).size < mesasCam.length) avisos.push('caminantes de la misma mesa');
      return `<div class="hab card ${o.length >= h.capacidad ? 'llena' : ''}"><h3>${esc(h.nombre)} <span class="hint">${o.length}/${h.capacidad}${h.rol || h.sexo ? ` · ${textoPara(h)}` : ''}</span>
          <button class="btn-link editarHab no-print" data-id="${h.id}" title="Editar">✏️</button></h3>
        ${avisos.length ? `<p><span class="tag tag-red">Ojo: ${avisos.join(', ')}</span></p>` : ''}
        <ul>${o.map(fila).join('') || '<li class="hint">Vacía</li>'}</ul>
        <form class="editHab no-print" data-id="${h.id}" hidden><div class="form-grid">
          <label class="field"><span>Nombre</span><input class="input" name="nombre" value="${esc(h.nombre)}"></label>
          <label class="field"><span>Ala o piso</span><input class="input" name="ala" value="${esc(h.ala)}"></label>
          <label class="field"><span>Camas</span><input class="input" name="capacidad" type="number" min="1" max="30" value="${h.capacidad}"></label>
          <label class="field"><span>Para</span><select class="input" name="para">${PARA.map(([v, t]) => `<option value="${v}" ${v === paraDe(h) ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
          <div class="row"><button class="btn btn-primary btn-sm">Guardar</button><button type="button" class="btn btn-danger btn-sm borrarHab" data-id="${h.id}">Borrar habitación</button></div></form></div>`;
    };
    const sinCuarto = visibles.filter((x) => !x.habitacion_id);
    const camas = habs.reduce((a, h) => a + h.capacidad, 0);
    $('#panel').innerHTML = `
      ${bloqueSexo(visibles.filter((x) => !x.sexo), cargar)}
      <div class="stats no-print">
        <div class="stat"><b>${habs.length}</b><span>Habitaciones</span></div>
        <div class="stat"><b>${camas}</b><span>Camas</span></div>
        <div class="stat"><b>${visibles.length}</b><span>Personas</span></div>
        <div class="stat"><b>${sinCuarto.length}</b><span>Sin cuarto</span></div></div>
      <details class="card no-print" ${habs.length ? '' : 'open'}><summary><b>Agregar habitaciones</b></summary>
        <form id="fh" class="form-grid">
          <label class="field"><span>Números o nombres</span><input class="input" name="nombres" placeholder="202-221, 233, Obispo" required></label>
          <label class="field"><span>Ala o piso</span><input class="input" name="ala" placeholder="Ala derecha"></label>
          <label class="field"><span>Camas por cuarto</span><input class="input" name="capacidad" type="number" min="1" max="30" value="3"></label>
          <label class="field"><span>Para</span><select class="input" name="para">${PARA.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>
          <div class="field"><span>&nbsp;</span><button class="btn btn-primary">Agregar</button></div></form>
        ${d.copiarDe.length ? `<div class="row"><span class="hint">O copia las de otro retiro en la misma casa:</span>
          <select class="input" id="copiarDe" style="width:auto">${d.copiarDe.map((x) => `<option value="${x.id}">Retiro ${romano(x.numero)} · ${esc(x.parroquia)}${x.lugar ? ` · ${esc(x.lugar)}` : ''} (${x.n})</option>`).join('')}</select>
          <button type="button" class="btn btn-ghost btn-sm" id="copiar">Copiar</button></div>` : ''}
        <p class="hint">Si marcas para quién es cada cuarto (por ejemplo el ala derecha para mujeres), la propuesta lo respeta. Si no, igual la propuesta nunca mezcla hombres con mujeres ni caminantes con servidores.</p>
      </details>
      ${habs.length ? `<div class="toolbar no-print">
        <button class="btn btn-primary btn-sm" id="proponer">Proponer habitaciones</button>
        <button class="btn btn-ghost btn-sm" id="completar" title="Deja quietos a quienes ya tienen cuarto">Ubicar solo a los que faltan</button>
        <button class="btn btn-ghost btn-sm" data-imprimir="1">Imprimir</button></div>
        <label class="check no-print"><input type="checkbox" id="inclInscritos" ${incluirInscritosLog ? 'checked' : ''}> Incluir caminantes que aún no han pagado todo</label>
        <p class="hint no-print">La propuesta junta a caminantes de edades parecidas y, si no aleja las edades, evita que compartan cuarto quienes comparten mesa. Puedes mover a quien quieras; si algo no cuadra, el cuarto muestra un aviso.</p>` : ''}
      ${sinCuarto.length && habs.length ? `<div class="card no-print"><h3>Sin cuarto (${sinCuarto.length})</h3><ul class="plana">${sinCuarto.map(fila).join('')}</ul></div>` : ''}
      <h2 class="print-only">${esc(nombreRetiro(r))} · Habitaciones</h2>
      ${alas.map((a) => `${a ? `<h3 class="ala">${esc(a)}</h3>` : ''}<div class="mesas">${habs.filter((h) => h.ala === a).map(tarjeta).join('')}</div>`).join('')}`;
    const para = (v) => { const [rol = '', sexo = ''] = (v || '').split('|'); return { rol, sexo }; };
    $('#fh').onsubmit = async (e) => {
      e.preventDefault();
      const f = formData(e.target);
      try { const o = await api('POST', `/api/retiros/${r.id}/habitaciones`, { ...f, ...para(f.para) }); toast(`${o.creadas} habitaciones agregadas${o.repetidas ? ` (${o.repetidas} ya existían)` : ''}`); cargar(); } catch (err) { toast(err.message, true); }
    };
    if ($('#copiar')) $('#copiar').onclick = async () => {
      try { const o = await api('POST', `/api/retiros/${r.id}/habitaciones/copiar`, { desde: Number($('#copiarDe').value) }); toast(`${o.creadas} habitaciones copiadas`); cargar(); } catch (err) { toast(err.message, true); }
    };
    const proponer = (rehacer) => async () => {
      if (rehacer && visibles.some((x) => x.habitacion_id) && !confirm('Esto rehace todos los cuartos y borra los cambios hechos a mano. ¿Seguir?')) return;
      try {
        const o = await api('POST', `/api/retiros/${r.id}/habitaciones/proponer`, { rehacer, incluirInscritos: incluirInscritosLog });
        toast(o.sinCupo.length ? `Faltan camas para ${o.sinCupo.length} personas. Agrega habitaciones o cambia para quién es cada una.` : `Listo: ${o.asignados} personas con cuarto${o.sinSexo ? ` (${o.sinSexo} sin sexo quedaron sin cuarto)` : ''}`, o.sinCupo.length > 0);
        cargar();
      } catch (err) { toast(err.message, true); }
    };
    if ($('#proponer')) { $('#proponer').onclick = proponer(true); $('#completar').onclick = proponer(false); }
    if ($('#inclInscritos')) $('#inclInscritos').onchange = (e) => { incluirInscritosLog = e.target.checked; cargar(); };
    $$('#panel .mover').forEach((s) => { s.onchange = async () => {
      // No se bloquea: solo se avisa, porque a veces hay casos especiales.
      const x = visibles.find((y) => y.id === Number(s.dataset.id));
      const otros = visibles.filter((y) => y.habitacion_id === Number(s.value) && y.id !== x.id);
      const aviso = [];
      if (s.value) {
        if (otros.some((y) => y.rol !== x.rol)) aviso.push('queda un caminante con un servidor');
        if (otros.some((y) => y.sexo && x.sexo && y.sexo !== x.sexo)) aviso.push('quedan hombres y mujeres juntos');
        if (x.rol === 'caminante' && x.mesa && otros.some((y) => y.rol === 'caminante' && y.mesa === x.mesa)) aviso.push(`ya hay alguien de la mesa ${x.mesa}`);
        const h = habs.find((y) => y.id === Number(s.value));
        if (h && otros.length >= h.capacidad) aviso.push('el cuarto ya estaba lleno');
      }
      try {
        await api('PUT', `/api/participaciones/${s.dataset.id}/logistica`, { habitacion_id: s.value || null });
        if (aviso.length) toast(`Ojo: ${aviso.join(', ')}.`, true);
        cargar();
      } catch (err) { toast(err.message, true); }
    }; });
    $$('#panel .editarHab').forEach((b) => { b.onclick = () => { const f = $(`form.editHab[data-id="${b.dataset.id}"]`); f.hidden = !f.hidden; }; });
    $$('#panel form.editHab').forEach((f) => { f.onsubmit = async (e) => {
      e.preventDefault();
      const v = formData(f);
      try { await api('PUT', `/api/habitaciones/${f.dataset.id}`, { ...v, ...para(v.para) }); cargar(); } catch (err) { toast(err.message, true); }
    }; });
    $$('#panel .borrarHab').forEach((b) => { b.onclick = async () => {
      if (!confirm('¿Borrar esta habitación? Quienes estaban en ella quedan sin cuarto.')) return;
      try { await api('DELETE', `/api/habitaciones/${b.dataset.id}`); cargar(); } catch (err) { toast(err.message, true); }
    }; });
  };
  await cargar();
}

// ---------- Importar ----------
// ---------- Funciones y minuto a minuto ----------
const DIAS_SEM = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const tituloDia = (d) => (d.fecha ? `${DIAS_SEM[new Date(`${d.fecha}T12:00:00`).getDay()]} ${fechaLarga(d.fecha).replace(/ de \d{4}$|\s\d{4}$/, '')}` : `Día ${d.dia}`);
const sinTildes = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
// Busca un servidor por lo escrito en un campo con datalist.
function servidorEscrito(texto, servidores) {
  const v = sinTildes(texto);
  if (!v) return null;
  const nombre = (y) => sinTildes(`${y.nombres} ${y.apellidos}`);
  const parecidos = servidores.filter((y) => nombre(y).includes(v) || sinTildes(y.apodo) === v);
  return servidores.find((y) => nombre(y) === v) || (parecidos.length === 1 ? parecidos[0] : null);
}
const datalistServidores = (id, servidores) => `<datalist id="${id}">${servidores.map((x) => `<option value="${esc(`${x.nombres} ${x.apellidos}`)}">${x.apodo ? esc(x.apodo) : ''}</option>`).join('')}</datalist>`;

// Importar un Excel y copiar de otro retiro: lo comparten funciones y minuto a minuto.
function herramientasPrograma(r, d, que, recargar) {
  const hay = que === 'funciones' ? d.funciones.length : d.items.length;
  const fuentes = d.copiarDe.filter((x) => (que === 'funciones' ? x.funciones : x.actividades));
  const url = que === 'funciones' ? `/api/retiros/${r.id}/funciones/importar` : `/api/retiros/${r.id}/programa/importar`;
  const enlazar = () => {
  $('#impProg').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    let reemplazar = false;
    if (hay) reemplazar = confirm(`Ya hay ${que === 'funciones' ? 'funciones' : 'actividades'} en este retiro.\n\nAceptar: borrar lo que hay y dejar solo lo del Excel.\nCancelar: agregar lo del Excel a lo que ya hay.`);
    try {
      const o = await api('POST', `${url}${reemplazar ? '?reemplazar=1' : ''}`, await f.arrayBuffer(), { raw: true });
      const sin = o.sinFicha?.length ? ` No encontré ficha de servidor para: ${o.sinFicha.join(', ')}.` : '';
      toast(que === 'funciones' ? `Listo: ${o.asignados} asignaciones${o.creadas ? ` y ${o.creadas} funciones nuevas` : ''}${o.soportes ? `. ${o.soportes} servidores quedaron como soportes de mesa` : ''}.${sin}` : `Listo: ${o.actividades} actividades en ${o.dias} días.${sin}`, !!sin);
      recargar();
    } catch (err) { toast(err.message, true); }
  };
  if ($('#copiarProg')) $('#copiarProg').onchange = async (e) => {
    const desde = e.target.value;
    if (!desde) return;
    try { const o = await api('POST', `/api/retiros/${r.id}/programa/copiar`, { desde, que }); toast(`Copiadas ${o.copiadas}. Ahora asigna a las personas.`); recargar(); } catch (err) { toast(err.message, true); }
  };
  };
  return { enlazar, html: `<label class="btn btn-ghost btn-sm">⬆️ Importar Excel<input type="file" id="impProg" accept=".xlsx" hidden></label>
    ${fuentes.length ? `<select class="input" id="copiarProg" style="width:auto"><option value="">Copiar de otro retiro…</option>${fuentes.map((x) => `<option value="${x.id}">Retiro ${romano(x.numero)} · ${esc(x.parroquia)} (${que === 'funciones' ? x.funciones : x.actividades})</option>`).join('')}</select>` : ''}
    <button class="btn btn-ghost btn-sm" data-imprimir="1">Imprimir</button>` };
}

async function panelFunciones(r) {
  const cargar = async () => {
    const d = await api('GET', `/api/retiros/${r.id}/programa`);
    const grupos = [{ dia: 0, titulo: 'Todo el retiro' }, ...d.dias.map((x) => ({ dia: x.dia, titulo: tituloDia(x) }))];
    const tarjeta = (f) => `<div class="mesa card funcion" data-id="${f.id}">
      <h3><span style="flex:1">${esc(f.nombre)}</span> <span class="${f.cupo && f.personas.length < f.cupo ? 'tag tag-orange' : 'hint'}" title="Asignados / cupo">${f.personas.length}/${f.cupo || '–'}</span>
        <button class="btn-link no-print renombrar" title="Cambiar nombre o día">✎</button><button class="btn-link no-print borrarF" title="Borrar función" style="margin-left:0">✕</button></h3>
      ${f.notas ? `<p class="hint" style="margin:.1rem 0 .3rem">${esc(f.notas)}</p>` : ''}
      <ul>${f.personas.map((p) => `<li data-pid="${p.id}"><button class="marca ${p.lider ? 'on' : ''} lider" title="${p.lider ? 'Líder' : 'Marcar como líder'}">★</button>
        <span class="nm">${esc(p.nombre)}${p.exp ? ` <span class="hint" title="Veces que ya ha hecho esta función">×${p.exp}</span>` : ''}${p.nota ? ` <span class="hint">· ${esc(p.nota)}</span>` : ''}</span>
        <button class="btn-link no-print nota" title="Nota (ej. mesa 1, lecturas)">✎</button><button class="btn-link no-print quitar" title="Quitar" style="margin-left:0">✕</button></li>`).join('') || '<li class="hint">Nadie todavía</li>'}</ul>
      <input class="input addSoporte addPersona no-print" list="listaServF" placeholder="+ Añadir: escribe el nombre…" autocomplete="off"></div>`;
    const media = d.carga.length ? d.carga.reduce((s, c) => s + c.funciones.length, 0) / d.carga.length : 0;
    const carga = [...d.carga].sort((a, b) => (b.funciones.length + b.actividades) - (a.funciones.length + a.actividades));
    const sinNada = carga.filter((c) => !c.funciones.length && !c.actividades);
    const herr = herramientasPrograma(r, d, 'funciones', cargar);
    const muchas = (c) => c.funciones.length >= Math.max(4, Math.ceil(media * 1.8));
    $('#panel').innerHTML = `
      <div class="toolbar no-print">
        <input class="input" id="nuevaF" placeholder="Nueva función (ej. Comedor, Música, Campanero)" style="flex:1;min-width:12rem">
        <select class="input" id="diaF" style="width:auto">${grupos.map((g) => `<option value="${g.dia}">${esc(g.titulo)}</option>`).join('')}</select>
        <button class="btn btn-primary btn-sm" id="crearF">Agregar</button>
        ${herr.html}</div>
      <div class="toolbar no-print">
        <button class="btn btn-green btn-sm" id="autoF">✨ Completar automáticamente</button>
        <button class="btn btn-ghost btn-sm" id="rehacerF">Rehacer todo</button>
        <span class="hint">Llena los cupos que faltan sin mover lo que ya está. Líder: quien más ha liderado y hecho esa función y más retiros ha servido. Apoyos: carga pareja, con preferencia por quien ya tiene experiencia.</span></div>
      <p class="hint no-print">Cada retiro arranca con las funciones de siempre; solo falta asignar a los servidores (★ = líder). Puedes importar el Excel de FUNCIONES (una columna por función; la columna "Mesa" marca los soportes) o el de EQUIPOS (día, actividad, líder y apoyos): los nombres se buscan entre los servidores inscritos y se suman a las funciones que ya están.
        <button class="btn-link" id="cargarBase" style="margin:0">Volver a cargar las que falten</button></p>
      ${sinNada.length ? `<p class="notice no-print">Sin ninguna tarea todavía (${sinNada.length}): ${sinNada.map((c) => esc(c.nombre)).join(', ')}</p>` : ''}
      <h2 class="print-only">${esc(nombreRetiro(r))} · Funciones</h2>
      ${grupos.map((g) => {
        const fs = d.funciones.filter((f) => f.dia === g.dia);
        return fs.length ? `<h3 class="ala">${esc(g.titulo)}</h3><div class="mesas">${fs.map(tarjeta).join('')}</div>` : '';
      }).join('') || '<p class="empty">Aún no hay funciones. Usa "Volver a cargar las que falten" para traer las de siempre.</p>'}
      <details class="card" ${d.funciones.length ? 'open' : ''}><summary><b>Carga de cada servidor</b> <span class="hint">(${d.carga.length} servidores)</span></summary>
        <div class="table-wrap"><table class="list"><thead><tr><th>Servidor</th><th>Retiros servidos</th><th>Funciones</th><th>Líder de</th><th>Actividades del minuto a minuto</th></tr></thead><tbody>
        ${carga.map((c) => `<tr><td><b>${esc(c.nombre)}</b>${!c.funciones.length && !c.actividades ? ' <span class="tag tag-orange">sin tareas</span>' : muchas(c) ? ' <span class="tag tag-red">muy cargado</span>' : ''}</td>
          <td>${c.servicios}${c.mesas ? ` <span class="hint">· ${c.mesas} de mesa</span>` : ''}</td>
          <td>${c.funciones.length}${c.soporte ? ' <span class="tag">+ mesa</span>' : ''} <span class="hint">${esc(c.funciones.join(', '))}</span></td><td>${c.lider || ''}</td><td>${c.actividades || ''}</td></tr>`).join('')}
        </tbody></table></div></details>
      <details class="card no-print" id="histCard"><summary><b>Historial de los servidores</b> <span class="hint">(retiros servidos, veces de mesa y funciones que ya han hecho)</span></summary>
        <p class="hint">Lo de los retiros que están en la app se cuenta solo. Lo mejor es cargar cada retiro anterior completo (créalo como "Ya se realizó" y usa "Cargar Excel"). Si solo tienes el Excel de FUNCIONES de un retiro viejo, impórtalo aquí, un archivo por retiro; no lo hagas con un retiro que ya cargaste completo, porque contaría doble. También puedes escribir los números a mano.</p>
        <label class="btn btn-ghost btn-sm">⬆️ Importar Excel de un retiro anterior<input type="file" id="impHist" accept=".xlsx" hidden></label>
        <div id="histTabla"><p class="empty">Cargando…</p></div></details>
      ${datalistServidores('listaServF', d.servidores)}`;
    const crear = async () => {
      const nombre = $('#nuevaF').value.trim();
      if (!nombre) return;
      try { await api('POST', `/api/retiros/${r.id}/funciones`, { nombre, dia: $('#diaF').value }); diaFElegido = $('#diaF').value; await cargar(); $('#nuevaF').focus(); } catch (err) { toast(err.message, true); }
    };
    herr.enlazar();
    const auto = (rehacer) => async () => {
      if (rehacer && !confirm('Esto borra todas las asignaciones de funciones (también las hechas a mano) y las vuelve a proponer. ¿Seguir?')) return;
      try {
        const o = await api('POST', `/api/retiros/${r.id}/funciones/auto`, { rehacer });
        toast(`Listo: ${o.asignados} asignaciones y ${o.lideres} líderes nuevos${o.faltan ? `. Faltan ${o.faltan} lugares: no alcanzan los servidores sin pasar de ${o.maxCarga} funciones por persona` : ''}.`);
        cargar();
      } catch (err) { toast(err.message, true); }
    };
    $('#autoF').onclick = auto(false);
    $('#rehacerF').onclick = auto(true);
    const pintarHist = async () => {
      const lista = await api('GET', `/api/retiros/${r.id}/historial`);
      $('#histTabla').innerHTML = `<div class="table-wrap"><table class="list"><thead><tr><th>Servidor</th><th title="Total, contando la app y lo de antes">Retiros servidos</th><th>Antes de la app</th><th>Veces de mesa</th><th>Antes de la app</th><th>Funciones que ha hecho</th></tr></thead><tbody>
        ${lista.map((x) => `<tr data-persona="${x.persona_id}"><td><b>${esc(x.nombre)}</b></td>
          <td>${x.servicios}</td><td><input class="input hprev" data-k="servicios_previos" type="number" min="0" max="99" value="${x.serviciosPrevios}" style="width:4.5rem"></td>
          <td>${x.mesas}${x.principal ? ` <span class="hint">(${x.principal} como soporte 1)</span>` : ''}</td><td><input class="input hprev" data-k="mesas_previas" type="number" min="0" max="99" value="${x.mesasPrevias}" style="width:4.5rem"></td>
          <td class="hint">${x.funciones.map((f) => `${esc(f.nombre)}${f.veces > 1 ? ` ×${f.veces}` : ''}${f.lider ? ' ★' : ''}`).join(', ') || '—'}</td></tr>`).join('')}</tbody></table></div>`;
      $$('#histTabla .hprev').forEach((inp) => { inp.onchange = async () => {
        try { await api('PUT', `/api/retiros/${r.id}/historial/${inp.closest('tr').dataset.persona}`, { [inp.dataset.k]: inp.value }); toast('Historial guardado'); pintarHist(); } catch (err) { toast(err.message, true); }
      }; });
    };
    $('#histCard').addEventListener('toggle', (e) => { if (e.target.open) pintarHist(); });
    $('#impHist').onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const o = await api('POST', `/api/retiros/${r.id}/historial/importar?nombre=${encodeURIComponent(f.name)}`, await f.arrayBuffer(), { raw: true });
        toast(`Historial: ${o.personas} servidores con un retiro más${o.mesas ? `, ${o.mesas} con mesa` : ''}.${o.sinFicha.length ? ` Sin ficha en este retiro: ${o.sinFicha.length}` : ''}`);
        $('#histCard').open = true; pintarHist();
      } catch (err) { toast(err.message, true); }
      e.target.value = '';
    };
    $('#cargarBase').onclick = async () => {
      try { const o = await api('POST', `/api/retiros/${r.id}/funciones/base`); toast(o.agregadas ? `Agregadas ${o.agregadas} funciones de siempre` : 'Ya están todas las funciones de siempre'); cargar(); } catch (err) { toast(err.message, true); }
    };
    if (diaFElegido !== null) $('#diaF').value = diaFElegido;
    $('#crearF').onclick = crear;
    $('#nuevaF').onkeydown = (e) => { if (e.key === 'Enter') crear(); };
    $$('#panel .funcion').forEach((card) => {
      const fid = card.dataset.id;
      const f = d.funciones.find((x) => String(x.id) === fid);
      card.querySelector('.renombrar').onclick = async () => {
        const nombre = prompt('Nombre de la función', f.nombre);
        if (nombre === null) return;
        const opciones = grupos.map((g) => `${g.dia} = ${g.titulo}`).join('\n');
        const dia = prompt(`¿Qué día? Escribe el número:\n${opciones}`, String(f.dia));
        if (dia === null) return;
        const cupo = prompt('¿Cuántas personas necesita? (cupo para completar automáticamente)', String(f.cupo || ''));
        if (cupo === null) return;
        try { await api('PUT', `/api/funciones/${fid}`, { nombre, dia, cupo }); cargar(); } catch (err) { toast(err.message, true); }
      };
      card.querySelector('.borrarF').onclick = async () => {
        if (!confirm(`¿Borrar la función "${f.nombre}"?`)) return;
        try { await api('DELETE', `/api/funciones/${fid}`); cargar(); } catch (err) { toast(err.message, true); }
      };
      card.querySelectorAll('li[data-pid]').forEach((li) => {
        const pid = Number(li.dataset.pid);
        const p = f.personas.find((x) => x.id === pid);
        li.querySelector('.lider').onclick = async () => { try { await api('POST', `/api/funciones/${fid}/personas`, { participacion_id: pid, lider: !p.lider }); cargar(); } catch (err) { toast(err.message, true); } };
        li.querySelector('.nota').onclick = async () => {
          const nota = prompt(`Nota para ${p.nombre} en ${f.nombre} (ej. mesa 1, lecturas)`, p.nota || '');
          if (nota === null) return;
          try { await api('POST', `/api/funciones/${fid}/personas`, { participacion_id: pid, nota }); cargar(); } catch (err) { toast(err.message, true); }
        };
        li.querySelector('.quitar').onclick = async () => { try { await api('DELETE', `/api/funciones/${fid}/personas/${pid}`); cargar(); } catch (err) { toast(err.message, true); } };
      });
      const inp = card.querySelector('.addPersona');
      const elegir = async () => {
        const x = servidorEscrito(inp.value, d.servidores);
        if (!x) return;
        try {
          await api('POST', `/api/funciones/${fid}/personas`, { participacion_id: x.id, lider: !f.personas.length });
          await cargar();
          $(`#panel .funcion[data-id="${fid}"] .addPersona`)?.focus();
        } catch (err) { toast(err.message, true); }
      };
      inp.addEventListener('change', elegir);
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); elegir(); } });
    });
  };
  await cargar();
}
let diaFElegido = null;

async function panelPrograma(r) {
  let editando = null; // actividad abierta en el formulario
  const cargar = async () => {
    const d = await api('GET', `/api/retiros/${r.id}/programa`);
    const resp = (it) => [...it.personas.map((p) => `<span class="tag">${esc(p.nombre)}</span>`), it.responsables ? esc(it.responsables) : ''].filter(Boolean).join(' ');
    const herr = herramientasPrograma(r, d, 'programa', cargar);
    const fila = (it) => `<tr data-id="${it.id}"><td><b>${esc(it.hora)}</b></td>
      <td><b>${esc(it.actividad)}</b>${it.descripcion ? `<div class="hint pre">${esc(it.descripcion)}</div>` : ''}</td>
      <td class="pre">${esc(it.material)}</td><td>${esc(it.lugar)}</td><td>${resp(it)}</td>
      <td class="no-print" style="white-space:nowrap"><button class="btn-link editarA" title="Editar">✎</button><button class="btn-link borrarA" title="Borrar">✕</button></td></tr>`;
    $('#panel').innerHTML = `
      <div class="toolbar no-print">
        <button class="btn btn-primary btn-sm" id="nuevaA">+ Actividad</button>
        ${herr.html}</div>
      <p class="hint no-print">El Excel del minuto a minuto (una hoja por día con HORA, ACTIVIDAD, MATERIAL, LUGAR, RESPONSABLE) se importa tal cual. Los responsables que son servidores inscritos quedan enlazados y cuentan en su carga de trabajo.</p>
      <form id="formA" class="card no-print" hidden></form>
      <h2 class="print-only">${esc(nombreRetiro(r))} · Minuto a minuto</h2>
      ${d.dias.map((dd) => {
        const its = d.items.filter((x) => x.dia === dd.dia);
        return `<section class="dia-prog"><div class="row"><h3 class="ala" style="flex:1">${esc(tituloDia(dd))}</h3>
          <input class="input notaDia no-print" data-dia="${dd.dia}" value="${esc(dd.nota)}" placeholder="Nota del día (ej. camiseta verde)" style="max-width:22rem"></div>
          ${dd.nota ? `<p class="print-only"><b>${esc(dd.nota)}</b></p>` : ''}
          <div class="table-wrap"><table class="list prog"><thead><tr><th style="width:4.5rem">Hora</th><th>Actividad</th><th>Material</th><th>Lugar</th><th>Responsables</th><th class="no-print"></th></tr></thead>
          <tbody>${its.map(fila).join('') || '<tr><td colspan="6" class="empty">Sin actividades este día.</td></tr>'}</tbody></table></div></section>`;
      }).join('')}
      ${datalistServidores('listaServP', d.servidores)}`;

    const abrir = (it) => {
      editando = it;
      const elegidos = new Map((it?.personas || []).map((p) => [p.id, p.nombre]));
      const form = $('#formA');
      const chips = () => [...elegidos].map(([id, n]) => `<span class="tag">${esc(n)} <button type="button" class="btn-link quitarP" data-id="${id}" style="margin:0">✕</button></span>`).join(' ');
      form.innerHTML = `<h3 style="margin-top:0">${it ? 'Editar actividad' : 'Nueva actividad'}</h3>
        <div class="form-grid">
          <label class="field"><span>Día</span><select class="input" name="dia">${d.dias.map((x) => `<option value="${x.dia}" ${(it?.dia ?? diaPElegido) === x.dia ? 'selected' : ''}>${esc(tituloDia(x))}</option>`).join('')}</select></label>
          <label class="field"><span>Hora</span><input class="input" name="hora" type="time" value="${esc(it?.hora || '')}"></label>
          <label class="field" style="grid-column:span 2"><span>Actividad</span><input class="input" name="actividad" required value="${esc(it?.actividad || '')}"></label>
          <label class="field"><span>Lugar</span><input class="input" name="lugar" value="${esc(it?.lugar || '')}"></label>
          <label class="field"><span>Función relacionada</span><select class="input" name="funcion_id"><option value="">—</option>${d.funciones.map((f) => `<option value="${f.id}" ${it?.funcion_id === f.id ? 'selected' : ''}>${esc(f.nombre)}</option>`).join('')}</select></label>
        </div>
        <label class="field"><span>Descripción</span><textarea class="input" name="descripcion" rows="3">${esc(it?.descripcion || '')}</textarea></label>
        <label class="field"><span>Material</span><textarea class="input" name="material" rows="2">${esc(it?.material || '')}</textarea></label>
        <label class="field"><span>Responsables (servidores)</span><span id="chipsP">${chips()}</span>
          <input class="input" id="addP" list="listaServP" placeholder="Escribe el nombre de un servidor…" autocomplete="off" style="margin-top:.3rem"></label>
        <label class="field"><span>Otros responsables (texto libre: sacerdote, invitados, "sorpresa"…)</span><input class="input" name="responsables" value="${esc(it?.responsables || '')}"></label>
        <div class="row"><button class="btn btn-primary">Guardar</button><button type="button" class="btn btn-ghost" id="cancelarA">Cancelar</button></div>`;
      form.hidden = false;
      form.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const pintarChips = () => {
        $('#chipsP').innerHTML = chips();
        $$('#chipsP .quitarP').forEach((b) => { b.onclick = () => { elegidos.delete(Number(b.dataset.id)); pintarChips(); }; });
      };
      pintarChips();
      const addP = () => {
        const x = servidorEscrito($('#addP').value, d.servidores);
        if (!x) return;
        elegidos.set(x.id, `${x.nombres} ${x.apellidos}`);
        $('#addP').value = '';
        pintarChips();
      };
      $('#addP').addEventListener('change', addP);
      $('#addP').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addP(); } });
      $('#cancelarA').onclick = () => { form.hidden = true; editando = null; };
      form.onsubmit = async (e) => {
        e.preventDefault();
        const datos = { ...formData(form), personas: [...elegidos.keys()] };
        diaPElegido = Number(datos.dia);
        try {
          if (editando) await api('PUT', `/api/programa/${editando.id}`, datos);
          else await api('POST', `/api/retiros/${r.id}/programa`, datos);
          toast('Actividad guardada');
          editando = null;
          await cargar();
          $(`#panel tr[data-id]`) && document.querySelector(`.notaDia[data-dia="${datos.dia}"]`)?.scrollIntoView({ block: 'start' });
        } catch (err) { toast(err.message, true); }
      };
    };
    herr.enlazar();
    $('#nuevaA').onclick = () => abrir(null);
    $$('#panel tr[data-id]').forEach((tr) => {
      const it = d.items.find((x) => String(x.id) === tr.dataset.id);
      tr.querySelector('.editarA').onclick = () => abrir(it);
      tr.querySelector('.borrarA').onclick = async () => {
        if (!confirm(`¿Borrar "${it.actividad}"?`)) return;
        try { await api('DELETE', `/api/programa/${it.id}`); cargar(); } catch (err) { toast(err.message, true); }
      };
    });
    $$('#panel .notaDia').forEach((inp) => { inp.onchange = async () => {
      try { await api('PUT', `/api/retiros/${r.id}/programa-dias/${inp.dataset.dia}`, { nota: inp.value }); toast('Nota guardada'); } catch (err) { toast(err.message, true); }
    }; });
  };
  await cargar();
}
let diaPElegido = 1;

const TIPOS_EXCEL = {
  formulario: { orden: 1, texto: (d) => `Formulario de ${d === 'servidores' ? 'servidores' : 'caminantes'}` },
  funciones: { orden: 2, texto: (d) => (d === 'EQUIPOS' ? 'Equipos (líderes y apoyos)' : 'Funciones (y soportes de mesa)') },
  programa: { orden: 3, texto: () => 'Minuto a minuto' },
  mesas: { orden: 4, texto: () => 'Mesas' },
  habitaciones: { orden: 5, texto: () => 'Habitaciones' },
  desconocido: { orden: 9, texto: () => 'No lo reconozco todavía (se salta)' },
  ilegible: { orden: 9, texto: () => 'No se pudo leer (¿es .xlsx?)' },
};
async function vistaImportar(id) {
  cargando();
  const r = await api('GET', `/api/retiros/${id}`);
  render(`
    <div class="crumbs"><a href="#/">Inicio</a> › <a href="#/parroquia/${r.parroquia_id}">${esc(r.parroquia)}</a> › <a href="#/retiro/${r.id}">Retiro ${romano(r.numero)}</a> › Cargar Excel</div>
    <div class="head"><h1>Cargar los Excel del retiro ${romano(r.numero)}</h1>${r.estado === 'realizado' ? '<span class="tag tag-green">Realizado</span>' : ''}</div>
    <div class="card">
      <p>Escoge todos los Excel de la carpeta del retiro a la vez. La app reconoce cada uno y los carga en orden: primero los formularios (las personas), luego funciones, equipos, minuto a minuto, mesas y habitaciones.</p>
      <p class="hint">Para retiros anteriores: crea el retiro con su número y fechas y márcalo como "Ya se realizó". Así cuenta en el historial de cada servidor, y quienes aparecen en las mesas quedan como caminantes que asistieron aunque no estén todos los pagos. Si un archivo se carga dos veces, se actualiza; no se duplica.</p>
      <div class="toolbar"><input type="file" id="archivos" accept=".xlsx" multiple class="input"></div>
      <div id="lista"></div>
      <p class="error" id="err"></p>
    </div>
    <details class="card"><summary><b>Revisar un formulario fila por fila</b> <span class="hint">(para escoger qué filas importar)</span></summary>
      <div class="toolbar" style="margin-top:.6rem">
        <input type="file" id="archivo" accept=".xlsx" class="input">
        <select id="tipo" class="input"><option value="">Detectar automáticamente</option><option value="caminantes">Caminantes</option><option value="servidores">Servidores</option></select>
        <button class="btn btn-primary" id="leer">Ver vista previa</button>
      </div></details>
    <div id="vp"></div>`);
  let archivos = [];
  $('#archivos').onchange = async (e) => {
    $('#err').textContent = '';
    $('#lista').innerHTML = '<p class="empty">Revisando los archivos…</p>';
    archivos = [];
    for (const f of e.target.files) {
      const buf = await f.arrayBuffer();
      let t = { tipo: 'ilegible' };
      try { t = await api('POST', `/api/retiros/${r.id}/excel/tipo`, buf, { raw: true }); } catch { /* ilegible */ }
      archivos.push({ nombre: f.name, buf, ...t, estado: '' });
    }
    archivos.sort((a, b) => TIPOS_EXCEL[a.tipo].orden - TIPOS_EXCEL[b.tipo].orden || (a.detalle === 'servidores') - (b.detalle === 'servidores') || (a.detalle === 'EQUIPOS') - (b.detalle === 'EQUIPOS'));
    pintar();
  };
  const pintar = (cargando = false) => {
    const validos = archivos.filter((a) => TIPOS_EXCEL[a.tipo].orden < 9 && !a.hecho);
    $('#lista').innerHTML = archivos.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>Archivo</th><th>Qué es</th><th>Resultado</th></tr></thead><tbody>
      ${archivos.map((a) => `<tr class="${TIPOS_EXCEL[a.tipo].orden >= 9 ? 'muted' : ''}"><td>${esc(a.nombre)}</td><td>${esc(TIPOS_EXCEL[a.tipo].texto(a.detalle))}</td><td>${a.estado}</td></tr>`).join('')}
      </tbody></table></div>
      ${validos.length ? `<button class="btn btn-primary" id="cargarTodo" ${cargando ? 'disabled' : ''}>${cargando ? 'Cargando…' : `Cargar ${validos.length} archivo${validos.length > 1 ? 's' : ''}`}</button>` : ''}` : '';
    if ($('#cargarTodo')) $('#cargarTodo').onclick = cargarTodo;
  };
  const sin = (o) => (o.sinFicha?.length ? ` <span class="hint" title="${esc(o.sinFicha.join(', '))}">· ${o.sinFicha.length} nombres sin ficha</span>` : '');
  const cargarTodo = async () => {
    pintar(true);
    for (const a of archivos) {
      if (TIPOS_EXCEL[a.tipo].orden >= 9 || a.hecho) continue;
      a.estado = '⏳';
      pintar(true);
      try {
        if (a.tipo === 'formulario') {
          const vp = await api('POST', `/api/importar/vista-previa?retiro=${r.id}&tipo=${a.detalle}`, a.buf, { raw: true });
          const o = await api('POST', '/api/importar/confirmar', { token: vp.token, excluir: [] });
          a.estado = `✅ ${o.creadas} nuevas, ${o.actualizadas} actualizadas${vp.conError ? ` · ${vp.conError} ${vp.conError === 1 ? 'fila no se importó' : 'filas no se importaron'}` : ''}`;
        } else if (a.tipo === 'funciones') {
          const o = await api('POST', `/api/retiros/${r.id}/funciones/importar`, a.buf, { raw: true });
          a.estado = `✅ ${o.asignados} asignaciones${o.soportes ? `, ${o.soportes} soportes` : ''}${sin(o)}`;
        } else if (a.tipo === 'programa') {
          const o = await api('POST', `/api/retiros/${r.id}/programa/importar?reemplazar=1`, a.buf, { raw: true });
          a.estado = `✅ ${o.actividades} actividades en ${o.dias} días${sin(o)}`;
        } else if (a.tipo === 'mesas') {
          const o = await api('POST', `/api/retiros/${r.id}/mesas/importar`, a.buf, { raw: true });
          a.estado = `✅ ${o.mesas} mesas, ${o.ubicados} personas${o.asistieron ? `, ${o.asistieron} caminantes asistieron` : ''}${sin(o)}`;
        } else if (a.tipo === 'habitaciones') {
          const o = await api('POST', `/api/retiros/${r.id}/habitaciones/importar`, a.buf, { raw: true });
          a.estado = `✅ ${o.cuartos} cuartos, ${o.ubicados} personas${sin(o)}`;
        }
        a.hecho = true;
      } catch (err) { a.estado = `<span class="tag tag-red">${esc(err.message)}</span>`; }
      pintar(true);
    }
    pintar();
    $('#lista').insertAdjacentHTML('beforeend', ` <a class="btn btn-ghost" href="#/retiro/${r.id}">Ver el retiro</a>`);
  };
  $('#leer').onclick = async () => {
    const f = $('#archivo').files[0];
    if (!f) return ($('#err').textContent = 'Escoge un archivo');
    $('#err').textContent = '';
    $('#vp').innerHTML = '<p class="empty">Leyendo…</p>';
    try {
      const vp = await api('POST', `/api/importar/vista-previa?retiro=${r.id}&tipo=${$('#tipo').value}`, await f.arrayBuffer(), { raw: true });
      mostrarVistaPrevia(r, vp);
    } catch (err) { $('#vp').innerHTML = ''; $('#err').textContent = err.message; }
  };
}

function mostrarVistaPrevia(r, vp) {
  const box = $('#vp');
  box.innerHTML = `
    <div class="stats">
      <div class="stat"><b>${vp.tipo === 'caminantes' ? 'Caminantes' : 'Servidores'}</b><span>Tipo de formulario</span></div>
      <div class="stat"><b>${vp.nuevas}</b><span>Personas nuevas</span></div>
      <div class="stat"><b>${vp.existentes}</b><span>Ya registradas (se actualizan)</span></div>
      <div class="stat"><b>${vp.conError}</b><span>No se importan</span></div>
    </div>
    <div class="notice">${vp.tipo === 'caminantes' ? (vp.valorRetiro ? `Solo los ${vp.pagaronTodo} caminantes que pagaron el valor completo (${dinero(vp.valorRetiro, r.config.moneda || r.moneda)}) entran como "Pagó todo · cuenta". Los demás quedan inscritos, deben y se les sigue cobrando.` : 'Este retiro no tiene valor configurado: todos los caminantes quedan inscritos hasta que se configure el valor o se cambien a mano.') : ''} Desmarca las filas que no quieras importar. Las amarillas tienen avisos para revisar después en la ficha; las rojas no se importan.</div>
    <div class="card table-wrap"><table class="list"><thead><tr><th></th><th>Fila</th><th>Nombre</th><th>Documento</th><th>Nacimiento</th><th>Contactos</th><th>Pagado</th><th>Estado</th></tr></thead><tbody>
      ${vp.filas.map((f) => `<tr class="${f.error ? 'bad' : f.avisos.some((a) => !a.startsWith('Revisa')) ? 'warn' : ''}">
        <td>${f.error ? '' : `<input type="checkbox" class="incluir" data-fila="${f.fila}" checked>`}</td>
        <td>${f.fila}</td>
        <td><b>${esc(f.persona.nombres)}</b> ${esc(f.persona.apellidos)}${f.persona.apodo ? `<br><span class="hint">${esc(f.persona.apodo)}</span>` : ''}</td>
        <td>${esc(f.persona.tipo_doc)} ${esc(f.persona.num_doc)}</td>
        <td>${esc(f.persona.fecha_nac)}</td>
        <td>${f.contactos.length}</td>
        <td>${f.abonado.toLocaleString('es-CO')}${f.pagoCompleto ? ' <span class="tag tag-green">Completo</span>' : ''}</td>
        <td>${f.error ? `<span class="tag tag-red">${esc(f.error)}</span>` : f.existente ? `<span class="tag tag-green">Ya existe (${esc(f.existente.por)})</span>` : '<span class="tag">Nueva</span>'}
          ${f.avisos.filter((a) => !a.startsWith('Revisa') || vp.tipo === 'servidores').map((a) => `<div class="hint">⚠️ ${esc(a)}</div>`).join('')}</td>
      </tr>`).join('')}
    </tbody></table></div>
    <button class="btn btn-primary" id="confirmar">Importar filas marcadas</button>`;
  $('#confirmar').onclick = async () => {
    const excluir = $$('.incluir').filter((c) => !c.checked).map((c) => Number(c.dataset.fila));
    $('#confirmar').disabled = true;
    try {
      const out = await api('POST', '/api/importar/confirmar', { token: vp.token, excluir });
      toast(`Listo: ${out.creadas} nuevas, ${out.actualizadas} actualizadas${vp.tipo === 'caminantes' ? `, ${out.confirmados} pagaron todo` : ''}`);
      go(`#/retiro/${r.id}`);
    } catch (err) { toast(err.message, true); $('#confirmar').disabled = false; }
  };
}

// ---------- Personas ----------
async function vistaPersonas() {
  cargando();
  const q = query();
  const ciudades = await api('GET', '/api/ciudades');
  const parroquias = ciudades.flatMap((c) => c.parroquias.map((p) => ({ ...p, ciudad: c.nombre })));
  render(`
    <div class="head"><h1>Personas</h1><span class="spacer"></span><a class="btn btn-primary btn-sm" href="#/persona/nueva">+ Persona nueva</a></div>
    <div class="toolbar">
      <input class="input" id="q" placeholder="Buscar por nombre, apodo, documento o celular" value="${esc(q.get('q') || '')}">
      <select class="input" id="parroquia"><option value="">Todas las parroquias</option>
        ${parroquias.map((p) => `<option value="${p.id}" ${String(p.id) === q.get('parroquia') ? 'selected' : ''}>${esc(p.ciudad)} · ${esc(p.nombre)}</option>`).join('')}</select>
      <label class="check" style="margin:0"><input type="checkbox" id="miembro" ${q.get('miembro') === '1' ? 'checked' : ''}> Solo miembros</label>
    </div>
    <div class="card table-wrap" id="lista"><p class="empty">Cargando…</p></div>`);
  const cargar = async () => {
    const params = new URLSearchParams();
    if ($('#q').value.trim()) params.set('q', $('#q').value.trim());
    if ($('#parroquia').value) params.set('parroquia', $('#parroquia').value);
    if ($('#miembro').checked) params.set('miembro', '1');
    history.replaceState(null, '', `#/personas${params.toString() ? `?${params}` : ''}`);
    const lista = await api('GET', `/api/personas?${params}`);
    $('#lista').innerHTML = lista.length ? `<table class="list"><thead><tr><th>Nombre</th><th>Edad</th><th>Celular</th><th>Parroquia</th><th></th></tr></thead><tbody>
      ${lista.map((x) => `<tr class="click" data-id="${x.id}"><td><b>${esc(x.nombres)} ${esc(x.apellidos)}</b>${x.apodo ? ` <span class="hint">(${esc(x.apodo)})</span>` : ''}</td>
        <td>${edad(x.fecha_nac)}</td><td>${esc(x.celular)}</td><td>${esc(x.parroquia || '')}</td>
        <td>${x.miembro ? '<span class="tag tag-green">Miembro</span>' : x.retiro_caminante ? '<span class="tag tag-orange">Caminante</span>' : ''}</td></tr>`).join('')}
      </tbody></table>${lista.length >= 200 ? '<p class="hint">Mostrando las primeras 200. Usa el buscador para encontrar a alguien.</p>' : ''}`
      : '<p class="empty">No hay personas con ese filtro.</p>';
    $$('tr[data-id]').forEach((tr) => { tr.onclick = () => go(`#/persona/${tr.dataset.id}`); });
  };
  let t;
  $('#q').oninput = () => { clearTimeout(t); t = setTimeout(cargar, 250); };
  $('#parroquia').onchange = cargar;
  $('#miembro').onchange = cargar;
  cargar();
}

async function vistaPersona(id) {
  cargando();
  const [p, ciudades] = await Promise.all([
    id ? api('GET', `/api/personas/${id}`) : Promise.resolve({ contactos: [], historial: [], celular_propio: 1 }),
    api('GET', '/api/ciudades'),
  ]);
  const parroquias = ciudades.flatMap((c) => c.parroquias.map((x) => ({ ...x, ciudad: c.nombre })));
  const contactoHtml = (c = {}) => `<div class="contacto">
      <label><span class="hint">Nombre</span><input class="input" data-k="nombre" value="${esc(c.nombre)}"></label>
      <label><span class="hint">Celular</span><input class="input" data-k="celular" value="${esc(c.celular)}" inputmode="tel"></label>
      <label><span class="hint">Parentesco</span><input class="input" data-k="parentesco" value="${esc(c.parentesco)}"></label>
      <button type="button" class="btn btn-danger btn-sm quitar">Quitar</button></div>`;
  const sel = (name, opts, val) => `<select class="input" name="${name}">${opts.map(([v, t]) => `<option value="${esc(v)}" ${String(val ?? '') === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  render(`
    <div class="crumbs"><a href="#/personas">Personas</a> › ${id ? esc(`${p.nombres} ${p.apellidos}`) : 'Nueva'}</div>
    <div class="head"><h1>${id ? esc(`${p.nombres} ${p.apellidos}`) : 'Nueva persona'}</h1>
      ${p.fecha_nac ? `<span class="tag">${edad(p.fecha_nac)} años</span>` : ''}
      ${p.miembro_desde || p.historial.some((h) => h.rol === 'servidor' || (h.estado === 'confirmado' && h.estado_retiro === 'realizado')) ? '<span class="tag tag-green">Miembro</span>' : ''}</div>
    <form id="f">
      <section class="card"><h2>Datos personales</h2><div class="form-grid">
        <label class="field"><span>Nombres *</span><input class="input" name="nombres" value="${esc(p.nombres)}" required></label>
        <label class="field"><span>Apellidos</span><input class="input" name="apellidos" value="${esc(p.apellidos)}"></label>
        <label class="field"><span>Apodo</span><input class="input" name="apodo" value="${esc(p.apodo)}"></label>
        <label class="field"><span>Sexo</span>${sel('sexo', [['', '—'], ['F', 'Mujer'], ['M', 'Hombre']], p.sexo)}</label>
        <label class="field"><span>Fecha de nacimiento</span><input class="input" type="date" name="fecha_nac" value="${esc(p.fecha_nac)}"></label>
        <label class="field"><span>Tipo de documento</span>${sel('tipo_doc', [['', '—'], ['TI', 'Tarjeta de identidad'], ['CC', 'Cédula'], ['CE', 'Cédula de extranjería'], ['PA', 'Pasaporte'], ['RC', 'Registro civil']], p.tipo_doc)}</label>
        <label class="field"><span>Número de documento</span><input class="input" name="num_doc" value="${esc(p.num_doc)}"></label>
        <label class="field"><span>Parroquia</span>${sel('parroquia_id', [['', '—'], ...parroquias.map((x) => [x.id, `${x.ciudad} · ${x.nombre}`])], p.parroquia_id)}</label>
        <label class="field"><span>Celular</span><input class="input" name="celular" value="${esc(p.celular)}" inputmode="tel"></label>
        <label class="field"><span>Correo</span><input class="input" type="email" name="correo" value="${esc(p.correo)}"></label>
        <label class="field"><span>Dirección</span><input class="input" name="direccion" value="${esc(p.direccion)}"></label>
        <label class="field"><span>Ciudad donde vive</span><input class="input" name="ciudad_residencia" value="${esc(p.ciudad_residencia)}"></label>
        <label class="field"><span>Talla de camiseta</span><input class="input" name="talla" value="${esc(p.talla)}"></label>
        <label class="field"><span>Hizo el retiro antes de la app</span><input class="input" name="miembro_desde" value="${esc(p.miembro_desde)}" placeholder="Ej. Retiro XII de Sincelejo"></label>
      </div>
      <label class="check"><input type="checkbox" name="celular_propio" ${p.celular_propio ? 'checked' : ''}> El celular es de la persona (no de un acudiente)</label></section>
      <section class="card"><h2>Salud</h2><div class="form-grid">
        <label class="field"><span>Alergias</span><textarea class="input" name="alergias">${esc(p.alergias)}</textarea></label>
        <label class="field"><span>Medicamentos</span><textarea class="input" name="medicamentos">${esc(p.medicamentos)}</textarea></label>
      </div></section>
      <section class="card"><h2>Contactos de emergencia</h2>
        <div id="contactos">${(p.contactos.length ? p.contactos : [{}]).map(contactoHtml).join('')}</div>
        <button type="button" class="btn btn-ghost btn-sm" id="addContacto">+ Agregar contacto</button>
        <div class="field" style="margin-top:1rem"><span>¿Papás separados?</span>${sel('padres_separados', [['', 'No se sabe'], ['1', 'Sí'], ['0', 'No']], p.padres_separados)}</div>
      </section>
      <section class="card"><h2>Notas</h2><textarea class="input" name="notas">${esc(p.notas)}</textarea></section>
      <p class="error" id="err"></p>
      <button class="btn btn-primary">${id ? 'Guardar cambios' : 'Crear persona'}</button>
    </form>
    ${id ? `<section class="card" style="margin-top:1rem"><h2>Historial</h2>
      ${p.historial.length ? `<table class="list"><thead><tr><th>Retiro</th><th>Parroquia</th><th>Rol</th><th>Estado</th></tr></thead><tbody>
      ${p.historial.map((h) => `<tr class="click" data-href="#/retiro/${h.retiro_id}"><td>${esc(nombreRetiro(h))}</td><td>${esc(h.parroquia)}</td>
        <td>${h.rol === 'caminante' ? '<span class="tag tag-orange">Caminante</span>' : '<span class="tag tag-green">Servidor</span>'}${h.sorpresa ? ' <span class="tag">Sorpresa</span>' : ''}</td><td>${esc(ESTADOS[h.rol][h.estado])}</td></tr>`).join('')}
      </tbody></table>` : '<p class="hint">Todavía no ha participado en retiros.</p>'}
      ${p.historial.filter((h) => h.datosEnviados || h.mensaje).map((h) => `<div class="notice" style="margin-top:1rem">
        <b>${esc(nombreRetiro(h))}: ${h.datosEnviados ? 'se inscribió en línea y envió estos datos.' : 'mensaje de la inscripción.'}</b>
        ${h.datosEnviados ? `<p class="hint">Por seguridad, el enlace público solo llena lo que estaba vacío. Si algo cambió, corrígelo arriba.</p>
        <table class="list"><tbody>${Object.entries(h.datosEnviados).filter(([k, v]) => k !== 'contactos' && v !== '' && v !== null && String(v) !== String(p[k] ?? ''))
          .map(([k, v]) => `<tr><td class="hint">${esc(k.replace(/_/g, ' '))}</td><td><b>${esc(v)}</b></td><td class="hint">ahora: ${esc(p[k] ?? '—')}</td></tr>`).join('') || '<tr><td class="hint">Coincide con lo que ya teníamos.</td></tr>'}</tbody></table>
        ${(h.datosEnviados.contactos || []).length ? `<p class="hint">Contactos que envió: ${h.datosEnviados.contactos.map((c) => `${esc(c.nombre)} ${esc(c.celular)}${c.parentesco ? ` (${esc(c.parentesco)})` : ''}`).join(' · ')}</p>` : ''}` : ''}
        ${h.mensaje ? `<p>Mensaje: “${esc(h.mensaje)}”</p>` : ''}</div>`).join('')}
      </section>
      <section class="card"><h2>Asistencia a reuniones</h2><div id="asis"><p class="hint">Cargando…</p></div></section>` : ''}`);
  if (id) {
    api('GET', `/api/personas/${id}/asistencia`).then((l) => {
      $('#asis').innerHTML = l.length ? `<p class="hint">${l.length} reuniones (últimas 100)</p><table class="list"><tbody>${l.map((a) =>
        `<tr class="click" data-href="#/reunion/${a.id}"><td>${fechaLarga(a.fecha)}</td><td>${esc(a.parroquia)}</td><td>${esc(a.tema)}</td><td class="hint">${a.metodo === 'qr' ? 'QR' : 'Lista'}${a.completa ? '' : ` <span class="tag tag-orange">${a.entrada ? 'sin salida' : 'sin entrada'}</span>`}</td></tr>`).join('')}</tbody></table>`
        : '<p class="hint">Todavía no ha asistido a reuniones.</p>';
      $$('#asis tr[data-href]').forEach((tr) => { tr.onclick = () => go(tr.dataset.href); });
    }).catch(() => {});
  }
  const bindQuitar = () => $$('.quitar').forEach((b) => { b.onclick = () => b.closest('.contacto').remove(); });
  bindQuitar();
  $('#addContacto').onclick = () => { $('#contactos').insertAdjacentHTML('beforeend', contactoHtml()); bindQuitar(); };
  $$('tr[data-href]').forEach((tr) => { tr.onclick = () => go(tr.dataset.href); });
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(e.target);
    d.celular_propio = e.target.celular_propio.checked;
    d.padres_separados = d.padres_separados === '' ? null : d.padres_separados === '1';
    d.contactos = $$('.contacto').map((row) => Object.fromEntries($$('[data-k]', row).map((i) => [i.dataset.k, i.value])));
    try {
      if (id) { await api('PUT', `/api/personas/${id}`, d); toast('Guardado'); vistaPersona(id); }
      else { const { id: nid } = await api('POST', '/api/personas', d); toast('Persona creada'); go(`#/persona/${nid}`); }
    } catch (err) {
      $('#err').innerHTML = esc(err.message) + (err.data?.personaId ? ` <a href="#/persona/${err.data.personaId}">Ver la ficha</a>` : '');
    }
  };
}

// ---------- Coordinadores ----------
async function vistaCoordinadores() {
  cargando();
  const [usuarios, ciudades] = await Promise.all([api('GET', '/api/usuarios'), api('GET', '/api/ciudades')]);
  const parroquias = ciudades.flatMap((c) => c.parroquias.map((p) => ({ ...p, ciudad: c.nombre })));
  render(`
    <div class="head"><h1>Coordinadores</h1></div>
    <section class="card table-wrap"><table class="list"><thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Dónde</th><th></th></tr></thead><tbody>
      ${usuarios.map((u) => `<tr class="${u.activo ? '' : 'muted'}"><td><b>${esc(u.nombre)}</b></td><td>${esc(u.email)}</td><td>${esc(ROLES[u.rol])}</td>
        <td>${esc(u.parroquia ? `${u.ciudad} · ${u.parroquia}` : u.ciudad || 'Todas')}</td>
        <td class="row"><button class="btn btn-ghost btn-sm clave" data-id="${u.id}">Cambiar contraseña</button>
          ${u.id !== yo.id ? `<button class="btn btn-sm ${u.activo ? 'btn-danger' : 'btn-green'} activo" data-id="${u.id}" data-a="${u.activo ? 0 : 1}">${u.activo ? 'Desactivar' : 'Activar'}</button>` : ''}</td></tr>`).join('')}
    </tbody></table></section>
    <form id="f" class="card"><h2>Nuevo coordinador</h2><div class="form-grid">
      <label class="field"><span>Nombre</span><input class="input" name="nombre" required></label>
      <label class="field"><span>Correo</span><input class="input" type="email" name="email" required></label>
      <label class="field"><span>Contraseña inicial</span><input class="input" name="password" minlength="8" required autocomplete="new-password"></label>
      <label class="field"><span>Rol</span><select class="input" name="rol" id="rol">
        <option value="parroquia">Coordinador de parroquia</option><option value="ciudad">Coordinador de ciudad</option><option value="admin">Administrador general</option></select></label>
      <label class="field" id="campoCiudad" hidden><span>Ciudad</span><select class="input" name="ciudad_id">${ciudades.map((c) => `<option value="${c.id}">${esc(c.nombre)}</option>`).join('')}</select></label>
      <label class="field" id="campoParroquia"><span>Parroquia</span><select class="input" name="parroquia_id">${parroquias.map((p) => `<option value="${p.id}">${esc(p.ciudad)} · ${esc(p.nombre)}</option>`).join('')}</select></label>
    </div><p class="hint">Comparte la contraseña inicial por privado; el coordinador puede cambiarla en "Mi cuenta".</p>
    <p class="error" id="err"></p><button class="btn btn-primary">Crear coordinador</button></form>`);
  const ajustar = () => { const r = $('#rol').value; $('#campoCiudad').hidden = r !== 'ciudad'; $('#campoParroquia').hidden = r !== 'parroquia'; };
  $('#rol').onchange = ajustar;
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/usuarios', formData(e.target)); toast('Coordinador creado'); vistaCoordinadores(); } catch (err) { $('#err').textContent = err.message; }
  };
  $$('.activo').forEach((b) => { b.onclick = async () => {
    try { await api('PUT', `/api/usuarios/${b.dataset.id}`, { activo: b.dataset.a === '1' }); vistaCoordinadores(); } catch (err) { toast(err.message, true); }
  }; });
  $$('.clave').forEach((b) => { b.onclick = async () => {
    const password = prompt('Nueva contraseña (mínimo 8 caracteres)');
    if (!password) return;
    try { await api('PUT', `/api/usuarios/${b.dataset.id}`, { password }); toast('Contraseña cambiada'); } catch (err) { toast(err.message, true); }
  }; });
}

// ---------- Mi cuenta ----------
function vistaCuenta() {
  render(`
    <div class="head"><h1>Mi cuenta</h1></div>
    <section class="card"><p><b>${esc(yo.nombre)}</b><br>${esc(yo.email)}<br><span class="hint">${esc(ROLES[yo.rol])}</span></p>
      <button class="btn btn-ghost" id="salir">Cerrar sesión</button></section>
    <form id="f" class="card"><h2>Cambiar contraseña</h2>
      <label class="field"><span>Contraseña actual</span><input class="input" type="password" name="actual" required autocomplete="current-password"></label>
      <label class="field"><span>Nueva contraseña</span><input class="input" type="password" name="nueva" minlength="8" required autocomplete="new-password"></label>
      <p class="error" id="err"></p><button class="btn btn-primary">Cambiar</button></form>`);
  $('#salir').onclick = async () => { await api('POST', '/api/salir'); yo = null; go('#/ingresar'); };
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('PUT', '/api/mi-contrasena', formData(e.target)); toast('Contraseña cambiada'); e.target.reset(); } catch (err) { $('#err').textContent = err.message; }
  };
}

route();

// ---------- Reunión: QR, lista de respaldo y registros por aprobar ----------
let pollReunion = null;
async function vistaReunion(id) {
  clearInterval(pollReunion);
  cargando();
  let r = await api('GET', `/api/reuniones/${id}`);
  let tab = 'presentes';
  let lista = null;
  render(`
    <div class="crumbs"><a href="#/">Inicio</a> › <a href="#/parroquia/${r.parroquia_id}">${esc(r.parroquia)}</a> › Reunión</div>
    <div class="head"><h1>Reunión del ${fechaLarga(r.fecha)}</h1><span id="estadoTag"></span><span class="spacer"></span>
      <button class="btn btn-primary" id="verQr">📱 Mostrar QR</button>
      <button class="btn btn-ghost btn-sm" id="abrirCerrar"></button></div>
    <div class="momento card" id="momento"></div>
    <form id="fe" class="row" style="margin-bottom:1rem">
      <input class="input" name="tema" value="${esc(r.tema)}" placeholder="Tema de la reunión" style="flex:1">
      <input class="input" name="fecha" type="date" value="${esc(r.fecha)}" style="width:auto">
      <button class="btn btn-ghost btn-sm">Guardar</button></form>
    <div id="pend"></div>
    <section class="card">
      <div class="tabs"><button data-tab="presentes" class="on" id="tabPres"></button><button data-tab="lista">Lista de respaldo</button></div>
      <div id="cuerpo"></div>
    </section>
    <p><button class="btn btn-danger btn-sm" id="borrar">Borrar reunión</button></p>`);

  const pintarCabecera = () => {
    $('#estadoTag').innerHTML = r.abierta ? '<span class="tag tag-green">Asistencia abierta</span>' : '<span class="tag">Asistencia cerrada</span>';
    $('#abrirCerrar').textContent = r.abierta ? 'Cerrar asistencia' : 'Abrir asistencia';
    $('#verQr').disabled = !r.abierta;
    const completas = r.presentes.filter(completa).length;
    $('#tabPres').textContent = r.doble ? `Asistencia (${completas} completas · ${r.presentes.length - completas} incompletas)` : `Presentes (${r.presentes.length})`;
    if (!r.doble) { $('#momento').hidden = true; return; }
    const ent = r.presentes.filter((x) => x.entrada).length;
    const sal = r.presentes.filter((x) => x.salida).length;
    $('#momento').innerHTML = `<div class="pasos">
        <div class="paso ${r.momento === 'entrada' ? 'on' : 'ok'}"><b>1. Entrada</b><span>${ent} marcaron al llegar</span></div>
        <div class="paso ${r.momento === 'salida' ? 'on' : ''}"><b>2. Salida</b><span>${sal} marcaron al final</span></div></div>
      <p class="hint">${r.momento === 'entrada'
        ? 'Ahora el QR marca la <b>entrada</b>. Al terminar la reunión, pasa a la salida y vuelve a mostrar el QR. Solo cuenta quien marque las dos.'
        : 'Ahora el QR marca la <b>salida</b>. Quien no la marque queda con la asistencia incompleta.'}</p>
      <button class="btn ${r.momento === 'entrada' ? 'btn-green' : 'btn-ghost'} btn-sm" id="cambiarMomento">${r.momento === 'entrada' ? '🏁 Terminó la reunión: pasar a la salida' : '↩ Volver a la entrada'}</button>`;
    $('#cambiarMomento').onclick = async () => {
      const nuevo = r.momento === 'entrada' ? 'salida' : 'entrada';
      try { await api('PUT', `/api/reuniones/${id}`, { momento: nuevo, abierta: true }); r.momento = nuevo; r.abierta = 1; pintarCabecera(); if (nuevo === 'salida') mostrarQr(id, r); } catch (e) { toast(e.message, true); }
    };
  };
  const completa = (x) => !r.doble || (x.entrada && x.salida);
  const horaCorta = (h) => new Date(`${h.replace(' ', 'T')}Z`).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
  const marcas = (x, editable) => r.doble ? `<span class="marcas">
      <button class="marca ${x.entrada ? 'on' : ''}" data-m="entrada" data-id="${x.id}" ${editable ? '' : 'disabled'} title="Entrada">E${x.entrada && x.hora ? ` ${horaCorta(x.hora)}` : ''}</button>
      <button class="marca ${x.salida ? 'on' : ''}" data-m="salida" data-id="${x.id}" ${editable ? '' : 'disabled'} title="Salida">S${x.salida && typeof x.salida === 'string' ? ` ${horaCorta(x.salida)}` : ''}</button></span>` : '';
  const bindMarcas = () => $$('#cuerpo .marca').forEach((b) => { b.onclick = (e) => {
    e.stopPropagation();
    alternarMarca(Number(b.dataset.id), b.dataset.m, b.classList.contains('on'));
  }; });
  const pintarPendientes = () => {
    $('#pend').innerHTML = r.pendientes.length ? `<section class="card" style="border:2px solid var(--orange)">
      <h2>Por aprobar (${r.pendientes.length})</h2><p class="hint">Escanearon el QR pero no los encontramos. Revisa y aprueba para marcar su asistencia.</p>
      ${r.pendientes.map((x) => `<div class="row" style="padding:.5rem 0;border-bottom:1px solid var(--line)">
        <div style="flex:1"><b>${esc(x.nombres)} ${esc(x.apellidos)}</b><br><span class="hint">${esc(x.num_doc || 'sin documento')} · ${esc(x.celular)} · ${esc(x.retiro_texto || 'no dijo su retiro')}</span>
          ${x.coincide ? `<br><span class="tag tag-orange">Parece ser ${esc(x.coincide.nombre)}</span>` : ''}</div>
        ${x.coincide ? `<button class="btn btn-green btn-sm aprobar" data-id="${x.id}" data-persona="${x.coincide.id}">Es la misma persona</button>` : ''}
        <button class="btn ${x.coincide ? 'btn-ghost' : 'btn-green'} btn-sm aprobar" data-id="${x.id}">${x.coincide ? 'Es otra: crear ficha' : 'Aprobar y crear ficha'}</button>
        <button class="btn btn-danger btn-sm descartar" data-id="${x.id}">Descartar</button></div>`).join('')}</section>` : '';
    $$('.aprobar').forEach((b) => { b.onclick = async () => {
      try { await api('POST', `/api/pendientes/${b.dataset.id}/aprobar`, { persona_id: b.dataset.persona ? Number(b.dataset.persona) : undefined }); await refrescar(); toast('Aprobado y marcado'); } catch (e) { toast(e.message, true); }
    }; });
    $$('.descartar').forEach((b) => { b.onclick = async () => {
      if (!confirm('¿Descartar este registro?')) return;
      try { await api('DELETE', `/api/pendientes/${b.dataset.id}`); await refrescar(); } catch (e) { toast(e.message, true); }
    }; });
  };
  const pintarCuerpo = async () => {
    if (tab === 'presentes') {
      $('#cuerpo').innerHTML = r.presentes.length ? `${r.doble ? '<p class="hint">E = entrada, S = salida. Toca una marca para ponerla o quitarla.</p>' : ''}<ul class="marcar-lista">${r.presentes.map((x) => `<li class="${completa(x) ? 'on' : 'medio'}" data-id="${x.id}">
        <span class="box">${completa(x) ? '✓' : '½'}</span><span class="n"><b>${esc(x.nombres)} ${esc(x.apellidos)}</b> ${x.apodo ? `<small>(${esc(x.apodo)})</small>` : ''}</span>
        ${r.doble ? marcas(x, true) : `<small>${x.metodo === 'qr' ? 'QR' : 'Lista'} · ${horaCorta(x.hora)}</small>`}</li>`).join('')}</ul>`
        : '<p class="empty">Nadie ha marcado todavía. Muestra el QR o usa la lista de respaldo.</p>';
      if (r.doble) bindMarcas();
      else $$('#cuerpo li').forEach((li) => { li.onclick = () => alternar(Number(li.dataset.id), true); });
      return;
    }
    $('#cuerpo').innerHTML = `<div class="toolbar"><input class="input" id="q" placeholder="Buscar por nombre, apodo o documento"></div>
      <p class="hint">${r.doble ? `Toca un nombre para marcar la ${r.momento === 'salida' ? 'salida' : 'entrada'}, o toca E o S para marcar cada una.` : 'Toca un nombre para marcarlo o desmarcarlo.'} Están ordenados por quienes más vienen en este ciclo.</p><ul class="marcar-lista" id="ul"></ul>`;
    const cargar = async () => {
      lista = await api('GET', `/api/reuniones/${id}/lista?q=${encodeURIComponent($('#q')?.value || '')}`);
      const marcado = (x) => (r.doble ? (r.momento === 'salida' ? x.salida : x.entrada) : x.entrada !== null);
      $('#ul').innerHTML = lista.map((x) => `<li class="${(r.doble ? completa(x) : x.entrada !== null) ? 'on' : (x.entrada || x.salida) ? 'medio' : ''}" data-id="${x.id}" data-on="${marcado(x) ? 1 : 0}">
        <span class="box">${(r.doble ? completa(x) : x.entrada !== null) ? '✓' : (x.entrada || x.salida) ? '½' : ''}</span>
        <span class="n"><b>${esc(x.nombres)} ${esc(x.apellidos)}</b> ${x.apodo ? `<small>(${esc(x.apodo)})</small>` : ''}</span>${marcas(x, true)}<small>${x.ciclo} en el ciclo</small></li>`).join('')
        || '<li class="hint">No hay miembros con ese nombre. Si es alguien nuevo, créalo en Personas.</li>';
      if (r.doble) {
        bindMarcas();
        $$('#ul li[data-id]').forEach((li) => { li.onclick = () => alternarMarca(Number(li.dataset.id), r.momento, li.dataset.on === '1'); });
      } else $$('#ul li[data-id]').forEach((li) => { li.onclick = () => { const on = li.classList.toggle('on'); li.querySelector('.box').textContent = on ? '✓' : ''; alternar(Number(li.dataset.id), !on); }; });
    };
    let t;
    $('#q').oninput = () => { clearTimeout(t); t = setTimeout(cargar, 250); };
    cargar();
  };
  async function alternarMarca(pid, momento, quitar) {
    try {
      if (quitar) await api('DELETE', `/api/reuniones/${id}/asistencias/${pid}?momento=${momento}`);
      else await api('POST', `/api/reuniones/${id}/asistencias`, { persona_id: pid, momento });
      r = await api('GET', `/api/reuniones/${id}`);
      pintarCabecera();
      pintarCuerpo();
    } catch (e) { toast(e.message, true); }
  }
  async function alternar(pid, quitar) {
    try {
      if (quitar) await api('DELETE', `/api/reuniones/${id}/asistencias/${pid}`);
      else await api('POST', `/api/reuniones/${id}/asistencias`, { persona_id: pid });
      r = await api('GET', `/api/reuniones/${id}`);
      pintarCabecera();
      if (tab === 'presentes') pintarCuerpo();
    } catch (e) { toast(e.message, true); }
  }
  async function refrescar() {
    if (!location.hash.startsWith(`#/reunion/${id}`)) return clearInterval(pollReunion);
    const firma = (x) => `${x.presentes.map((y) => `${y.id}${y.entrada}${y.salida ? 1 : 0}`).join()}/${x.pendientes.length}`;
    const antes = firma(r);
    r = await api('GET', `/api/reuniones/${id}`);
    pintarCabecera();
    if (firma(r) !== antes) { pintarPendientes(); if (tab === 'presentes') pintarCuerpo(); }
  }
  pintarCabecera(); pintarPendientes(); pintarCuerpo();
  pollReunion = setInterval(() => refrescar().catch(() => {}), 5000);

  $$('.tabs button').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; $$('.tabs button').forEach((x) => x.classList.toggle('on', x === b)); pintarCuerpo(); }; });
  $('#fe').onsubmit = async (e) => { e.preventDefault(); try { await api('PUT', `/api/reuniones/${id}`, formData(e.target)); toast('Guardado'); } catch (err) { toast(err.message, true); } };
  $('#abrirCerrar').onclick = async () => { await api('PUT', `/api/reuniones/${id}`, { abierta: !r.abierta }); r.abierta = r.abierta ? 0 : 1; pintarCabecera(); };
  $('#borrar').onclick = async () => {
    if (!confirm('¿Borrar esta reunión y su asistencia? No se puede deshacer.')) return;
    await api('DELETE', `/api/reuniones/${id}`); go(`#/parroquia/${r.parroquia_id}`);
  };
  $('#verQr').onclick = () => mostrarQr(id, r);
}

function mostrarQr(id, r) {
  const div = document.createElement('div');
  div.className = 'qr-screen';
  div.innerHTML = `<button class="btn btn-ghost close" style="color:#fff">✕ Cerrar</button>
    <h1 id="qrTitulo">${esc(r.parroquia)} · Escanea para marcar tu asistencia</h1>
    <div class="qr" id="qrImg"></div><div class="bar"><i id="qrBar"></i></div>
    <div><span class="count" id="qrCount">0</span><div id="qrTexto">personas han marcado</div></div>`;
  document.body.appendChild(div);
  document.documentElement.requestFullscreen?.().catch(() => {});
  let vivo = true; let timer;
  const cerrar = () => { vivo = false; clearTimeout(timer); div.remove(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
  div.querySelector('.close').onclick = cerrar;
  const ciclo = async () => {
    if (!vivo) return;
    try {
      const q = await api('GET', `/api/reuniones/${id}/qr`);
      div.querySelector('#qrImg').innerHTML = q.svg;
      div.querySelector('#qrCount').textContent = q.asistentes;
      if (r.doble) {
        div.querySelector('#qrTitulo').textContent = q.momento === 'salida' ? `${r.parroquia} · Antes de irte, escanea para marcar tu salida` : `${r.parroquia} · Escanea para marcar tu entrada`;
        div.querySelector('#qrTexto').textContent = q.momento === 'salida' ? 'personas han marcado la salida' : 'personas han marcado la entrada';
      }
      const bar = div.querySelector('#qrBar');
      bar.style.transition = 'none'; bar.style.width = `${(q.cambiaEnMs / 30000) * 100}%`;
      requestAnimationFrame(() => { bar.style.transition = `width ${q.cambiaEnMs}ms linear`; bar.style.width = '0%'; });
      // Se pide de nuevo al cambiar el código, y cada 5 s para actualizar el contador.
      timer = setTimeout(ciclo, Math.min(q.cambiaEnMs + 300, 5000));
    } catch (e) { div.querySelector('#qrImg').innerHTML = `<p style="color:#1F2937">${esc(e.message)}</p>`; timer = setTimeout(ciclo, 5000); }
  };
  ciclo();
}

// ---------- Asistencia del ciclo ----------
async function vistaCiclo(id) {
  cargando();
  const [p, c] = await Promise.all([api('GET', `/api/parroquias/${id}`), api('GET', `/api/parroquias/${id}/ciclo`)]);
  render(`
    <div class="crumbs"><a href="#/">Inicio</a> › <a href="#/parroquia/${p.id}">${esc(p.nombre)}</a> › Asistencia del ciclo</div>
    <div class="head"><h1>Asistencia del ciclo</h1></div>
    <p class="hint">${c.desde ? `Desde el Retiro ${romano(c.numero)} (${fechaLarga(c.desde)})` : 'Sin retiro con fecha: se cuentan todas las reuniones'} · ${c.total} reuniones.
      Es un indicador más para escoger servidores, no un mínimo. Cuenta solo la asistencia completa (entrada y salida).</p>
    <section class="card table-wrap">${c.personas.length ? `<table class="list"><thead><tr><th>Persona</th><th>Asistencias</th><th></th><th>Última vez</th></tr></thead><tbody>
      ${c.personas.map((x) => { const pct = c.total ? Math.round((x.asistencias / c.total) * 100) : 0; return `<tr class="click" data-href="#/persona/${x.id}">
        <td><b>${esc(x.nombres)} ${esc(x.apellidos)}</b>${x.apodo ? ` <span class="hint">(${esc(x.apodo)})</span>` : ''}</td>
        <td>${x.asistencias} de ${c.total}${x.incompletas ? ` <span class="hint" title="Marcaron solo la entrada o solo la salida">(+${x.incompletas} incompletas)</span>` : ''}</td>
        <td style="width:30%"><div style="background:var(--line);border-radius:4px;height:8px"><div style="width:${pct}%;background:var(--green);height:8px;border-radius:4px"></div></div></td>
        <td>${fechaLarga(x.ultima)}</td></tr>`; }).join('')}</tbody></table>` : '<p class="empty">Nadie ha asistido en este ciclo todavía.</p>'}</section>`);
  $$('tr[data-href]').forEach((tr) => { tr.onclick = () => go(tr.dataset.href); });
}
