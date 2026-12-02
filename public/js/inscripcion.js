// Formulario público de inscripción a un retiro (reemplaza los Google Forms).
const $app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const [, , codigo, rolCorto] = location.pathname.split('/');
const url = `/api/publico/inscripcion/${encodeURIComponent(codigo || '')}/${encodeURIComponent(rolCorto || '')}`;
const romano = (n) => {
  const t = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let s = ''; for (const [v, r] of t) while (n >= v) { s += r; n -= v; } return s;
};
const fechaLarga = (f) => (f ? new Date(`${f}T12:00:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const dinero = (v, m) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: m || 'COP', maximumFractionDigits: 0 }).format(v || 0);

async function api(method, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo salió mal. Intenta de nuevo.');
  return data;
}

const contacto = (i) => `<fieldset class="contacto-pub"><legend>Contacto ${i + 1}${i === 0 ? ' *' : ' (opcional)'}</legend>
  <label class="field"><span>Nombre</span><input class="input" data-c="${i}" data-k="nombre" ${i === 0 ? 'required' : ''}></label>
  <label class="field"><span>Celular</span><input class="input" data-c="${i}" data-k="celular" inputmode="tel" ${i === 0 ? 'required' : ''}></label>
  <label class="field"><span>Parentesco</span><input class="input" data-c="${i}" data-k="parentesco" placeholder="Mamá, papá, tío…"></label></fieldset>`;

function formulario(info) {
  const cam = info.rol === 'caminante';
  const tallas = info.tallas.length ? info.tallas : ['XS', 'S', 'M', 'L', 'XL'];
  const filaPedido = (i) => `<div class="pedido" data-i="${i}">
    <select class="input" data-k="prenda"><option value="">—</option>${info.prendas.map((p) => `<option>${esc(p.nombre)}</option>`).join('')}</select>
    <select class="input" data-k="color"></select>
    <select class="input" data-k="talla">${(info.prendas[0]?.tallas || tallas).map((t) => `<option>${esc(t)}</option>`).join('')}</select>
    <input class="input" data-k="cantidad" type="number" min="1" max="10" value="1"></div>`;
  $app.innerHTML = `<form id="f" novalidate>
    <section class="card"><h2>Tus datos</h2>
      <label class="field"><span>Nombres *</span><input class="input" name="nombres" required autocomplete="given-name"></label>
      <label class="field"><span>Apellidos *</span><input class="input" name="apellidos" required autocomplete="family-name"></label>
      <label class="field"><span>¿Cómo te dicen?</span><input class="input" name="apodo"></label>
      <div class="field"><span>Sexo *</span><div class="opciones">
        <label class="check"><input type="radio" name="sexo" value="F"> Mujer</label>
        <label class="check"><input type="radio" name="sexo" value="M"> Hombre</label></div></div>
      <label class="field"><span>Fecha de nacimiento *</span><input class="input" name="fecha_nac" type="date" required></label>
      <label class="field"><span>Tipo de documento</span><select class="input" name="tipo_doc">
        <option value="TI">Tarjeta de identidad</option><option value="CC">Cédula</option><option value="CE">Cédula de extranjería</option>
        <option value="PA">Pasaporte</option><option value="RC">Registro civil</option></select></label>
      <label class="field"><span>Número de documento *</span><input class="input" name="num_doc" inputmode="numeric" required></label>
      <label class="field"><span>Celular *</span><input class="input" name="celular" inputmode="tel" required autocomplete="tel"></label>
      <label class="check"><input type="checkbox" name="celular_ajeno"> Este celular no es mío (es de mamá, papá u otro acudiente)</label>
      <label class="field"><span>Correo</span><input class="input" name="correo" type="email" autocomplete="email"></label>
      <label class="field"><span>Dirección</span><input class="input" name="direccion" autocomplete="street-address"></label>
      <label class="field"><span>Ciudad donde vives</span><input class="input" name="ciudad_residencia"></label>
      <label class="field"><span>Talla de camiseta</span><select class="input" name="talla"><option value="">—</option>${tallas.map((t) => `<option>${esc(t)}</option>`).join('')}</select></label>
    </section>
    <section class="card"><h2>Salud</h2>
      <label class="field"><span>¿Tienes alguna alergia? ¿Cuál?</span><textarea class="input" name="alergias" placeholder="Escribe &quot;No&quot; si no tienes"></textarea></label>
      <label class="field"><span>¿Tomas algún medicamento? ¿Cuál y a qué hora?</span><textarea class="input" name="medicamentos" placeholder="Escribe &quot;No&quot; si no tomas"></textarea></label>
    </section>
    <section class="card"><h2>Contactos de emergencia</h2>
      <p class="hint">Personas a quienes llamamos si pasa algo durante el retiro.</p>
      ${[0, 1, 2].map(contacto).join('')}
      ${cam ? `<div class="field"><span>¿Tus papás están separados?</span><div class="opciones">
        <label class="check"><input type="radio" name="padres_separados" value="si"> Sí</label>
        <label class="check"><input type="radio" name="padres_separados" value="no"> No</label></div></div>` : ''}
    </section>
    ${cam ? `<section class="card"><h2>Retiro sorpresa</h2>
      <label class="check"><input type="checkbox" name="sorpresa"> Estoy inscribiendo a alguien que no sabe que va al retiro</label>
      <p class="hint">Si es sorpresa, el equipo no llamará ni escribirá a su celular. Pon tu número como contacto 1.</p></section>` : ''}
    ${!cam && info.prendas.length ? `<section class="card"><h2>Prendas del retiro</h2>
      <p class="hint">${info.prendas.map((p) => `${esc(p.nombre)}: ${dinero(p.precio, info.moneda)}`).join(' · ')}</p>
      <div class="pedido pedido-head hint"><span>Prenda</span><span>Color</span><span>Talla</span><span>Cant.</span></div>
      <div id="pedidos">${filaPedido(0)}</div>
      <button type="button" class="btn btn-ghost btn-sm" id="otraPrenda">+ Otra prenda</button>
      <p class="hint" id="totalPrendas"></p></section>` : ''}
    <section class="card">
      <label class="field"><span>¿Algo más que debamos saber?</span><textarea class="input" name="mensaje"></textarea></label>
      <label class="check"><input type="checkbox" name="autorizaDatos"> Autorizo a PATAH a guardar y usar estos datos solo para organizar el retiro y las reuniones del grupo. *</label>
      <p class="error" id="err"></p>
      <button class="btn btn-primary btn-xl">Inscribirme</button>
    </section></form>`;

  const f = document.getElementById('f');
  const prendaDe = (n) => info.prendas.find((p) => p.nombre === n);
  const bindPedido = (row) => {
    const sp = row.querySelector('[data-k=prenda]');
    sp.onchange = () => {
      const p = prendaDe(sp.value);
      row.querySelector('[data-k=color]').innerHTML = (p?.colores?.length ? p.colores : ['']).map((c) => `<option>${esc(c)}</option>`).join('');
      row.querySelector('[data-k=talla]').innerHTML = (p?.tallas?.length ? p.tallas : tallas).map((t) => `<option>${esc(t)}</option>`).join('');
      total();
    };
    row.querySelector('[data-k=cantidad]').oninput = total;
  };
  const pedidos = () => [...document.querySelectorAll('#pedidos .pedido')].map((row) => Object.fromEntries(
    [...row.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.value]))).filter((x) => x.prenda);
  function total() {
    const t = pedidos().reduce((a, x) => a + (prendaDe(x.prenda)?.precio || 0) * (Number(x.cantidad) || 0), 0);
    const el = document.getElementById('totalPrendas');
    if (el) el.textContent = t ? `Total prendas: ${dinero(t, info.moneda)}` : '';
  }
  document.querySelectorAll('#pedidos .pedido').forEach(bindPedido);
  const otra = document.getElementById('otraPrenda');
  if (otra) otra.onclick = () => {
    const n = document.querySelectorAll('#pedidos .pedido').length;
    if (n >= 10) return;
    document.getElementById('pedidos').insertAdjacentHTML('beforeend', filaPedido(n));
    bindPedido(document.querySelector(`#pedidos .pedido[data-i="${n}"]`));
  };

  f.onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f).entries());
    const body = {
      ...d,
      celular_propio: !f.celular_ajeno.checked,
      sorpresa: !!f.sorpresa?.checked,
      autorizaDatos: f.autorizaDatos.checked,
      contactos: [0, 1, 2].map((i) => Object.fromEntries([...f.querySelectorAll(`[data-c="${i}"]`)].map((x) => [x.dataset.k, x.value]))),
      pedidos: pedidos(),
    };
    delete body.celular_ajeno;
    const err = document.getElementById('err');
    err.textContent = '';
    const btn = f.querySelector('button.btn-primary');
    btn.disabled = true;
    try {
      const r = await api('POST', body);
      $app.innerHTML = `<div class="card big-ok"><div class="icon">🙌</div><h2>¡Listo, ${esc(r.nombre)}!</h2>
        <p>Tu inscripción quedó registrada.</p>
        ${cam ? `<p>${info.valorRetiro ? `El valor del retiro es <b>${dinero(info.valorRetiro, info.moneda)}</b>. ` : ''}Tu cupo queda asegurado cuando completes el pago. Un coordinador te contará cómo pagar.</p>` : ''}
        ${r.totalPrendas ? `<p>Tus prendas suman <b>${dinero(r.totalPrendas, info.moneda)}</b>.</p>` : ''}
        ${!r.nuevo ? '<p class="hint">Ya teníamos tus datos. Si cambiaste algo, el coordinador lo revisará.</p>' : ''}</div>`;
      window.scrollTo(0, 0);
    } catch (ex) { err.textContent = ex.message; btn.disabled = false; err.scrollIntoView({ block: 'center' }); }
  };
}

(async () => {
  try {
    const info = await api('GET');
    const r = info.retiro;
    document.getElementById('titulo').textContent = `Inscripción ${info.rol === 'caminante' ? 'de caminantes' : 'de servidores'}`;
    document.getElementById('donde').textContent = `Retiro ${romano(r.numero)} · ${r.parroquia}, ${r.ciudad}${r.fecha_inicio ? ` · ${fechaLarga(r.fecha_inicio)}` : ''}`;
    document.title = `Inscripción Retiro ${romano(r.numero)} · PATAH`;
    formulario(info);
  } catch (err) {
    $app.innerHTML = `<div class="card big-ok"><div class="icon">📝</div><h2>Ups</h2><p>${esc(err.message)}</p></div>`;
  }
})();
