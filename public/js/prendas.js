// Enlace aparte para pedir prendas del retiro.
const $app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const codigo = location.pathname.split('/')[2] || '';
const base = `/api/publico/prendas/${encodeURIComponent(codigo)}`;
const romano = (n) => {
  const t = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let s = ''; for (const [v, r] of t) while (n >= v) { s += r; n -= v; } return s;
};
let moneda = 'COP';
const dinero = (v) => { try { return new Intl.NumberFormat('es-CO', { style: 'currency', currency: moneda, maximumFractionDigits: 0 }).format(v || 0); } catch { return `${moneda} ${v}`; } };

async function api(method, url, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo salió mal. Intenta de nuevo.');
  return data;
}

let info; let yo = {};
function identificarse() {
  $app.innerHTML = `<form class="card" id="f">
    <p class="hint">${info.prendas.map((p) => `${esc(p.nombre)}: ${dinero(p.precio)}`).join(' · ')}</p>
    <label class="field"><span>Tu número de documento</span><input class="input" name="num_doc" inputmode="numeric" required></label>
    <label class="field"><span>Tu fecha de nacimiento</span><input class="input" name="fecha_nac" type="date" required></label>
    <p class="hint">Para pedir prendas debes estar inscrito en el retiro.</p>
    <p class="error" id="err"></p>
    <button class="btn btn-primary btn-xl">Continuar</button></form>`;
  document.getElementById('f').onsubmit = async (e) => {
    e.preventDefault();
    yo = Object.fromEntries(new FormData(e.target));
    try { const r = await api('POST', `${base}/consultar`, yo); pedir(r); } catch (err) { document.getElementById('err').textContent = err.message; }
  };
}

function pedir(r) {
  const prendaDe = (n) => info.prendas.find((p) => p.nombre === n);
  const fila = (x = {}) => {
    const p = prendaDe(x.prenda) || {};
    return `<div class="pedido">
      <select class="input" data-k="prenda"><option value="">—</option>${info.prendas.map((y) => `<option ${y.nombre === x.prenda ? 'selected' : ''}>${esc(y.nombre)}</option>`).join('')}</select>
      <select class="input" data-k="color">${(p.colores?.length ? p.colores : ['']).map((c) => `<option ${c === x.color ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <select class="input" data-k="talla">${(p.tallas?.length ? p.tallas : ['']).map((t) => `<option ${t === x.talla ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
      <input class="input" data-k="cantidad" type="number" min="0" max="10" value="${x.cantidad ?? 1}"></div>`;
  };
  $app.innerHTML = `<section class="card"><h2>Hola, ${esc(r.nombre)} 👋</h2>
    ${r.pedidos.length ? '<p class="hint">Este es tu pedido actual. Cámbialo si quieres y guarda.</p>' : '<p class="hint">Escoge tus prendas. Para quitar una, pon la cantidad en 0.</p>'}
    <div class="pedido pedido-head hint"><span>Prenda</span><span>Color</span><span>Talla</span><span>Cant.</span></div>
    <div id="pedidos">${(r.pedidos.length ? r.pedidos : [{}]).map(fila).join('')}</div>
    <button type="button" class="btn btn-ghost btn-sm" id="otra">+ Otra prenda</button>
    <p><b id="total"></b></p>
    <p class="error" id="err"></p>
    <button class="btn btn-primary btn-xl" id="guardar">Guardar pedido</button></section>`;
  const leer = () => [...document.querySelectorAll('#pedidos .pedido')].map((row) => Object.fromEntries([...row.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.value]))).filter((x) => x.prenda && Number(x.cantidad) > 0);
  const total = () => { const t = leer().reduce((a, x) => a + (prendaDe(x.prenda)?.precio || 0) * Number(x.cantidad), 0); document.getElementById('total').textContent = t ? `Total: ${dinero(t)}` : ''; };
  const bind = () => document.querySelectorAll('#pedidos .pedido').forEach((row) => {
    row.querySelector('[data-k=prenda]').onchange = (e) => { const tmp = document.createElement('div'); tmp.innerHTML = fila({ prenda: e.target.value, cantidad: row.querySelector('[data-k=cantidad]').value }); row.replaceWith(tmp.firstElementChild); bind(); total(); };
    row.querySelector('[data-k=cantidad]').oninput = total;
  });
  bind(); total();
  document.getElementById('otra').onclick = () => { if (document.querySelectorAll('#pedidos .pedido').length >= 10) return; document.getElementById('pedidos').insertAdjacentHTML('beforeend', fila()); bind(); };
  document.getElementById('guardar').onclick = async () => {
    try {
      const x = await api('POST', base, { ...yo, pedidos: leer() });
      $app.innerHTML = `<div class="card big-ok"><div class="icon">👕</div><h2>¡Listo, ${esc(x.nombre)}!</h2>
        ${x.pedidos.length ? `<p>Tu pedido quedó guardado:</p><p>${x.pedidos.map((p) => `${p.cantidad} × ${esc(p.prenda)} ${esc(p.color)} ${esc(p.talla)}`).join('<br>')}</p>
        <p>Total: <b>${dinero(x.total)}</b>. Un coordinador te dirá cómo pagar.</p>` : '<p>No quedó ninguna prenda pedida.</p>'}
        <p class="hint">Si quieres cambiarlo, vuelve a abrir este enlace.</p></div>`;
    } catch (err) { document.getElementById('err').textContent = err.message; }
  };
}

(async () => {
  try {
    info = await api('GET', base);
    moneda = info.moneda || 'COP';
    const r = info.retiro;
    document.getElementById('donde').textContent = `Retiro ${romano(r.numero)} · ${r.parroquia}, ${r.ciudad}`;
    if (!info.prendas.length) throw new Error('Este retiro todavía no tiene prendas en el catálogo.');
    identificarse();
  } catch (err) {
    $app.innerHTML = `<div class="card big-ok"><div class="icon">👕</div><h2>Ups</h2><p>${esc(err.message)}</p></div>`;
  }
})();
