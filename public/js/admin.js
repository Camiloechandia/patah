// Panel del moderador. Varios moderadores pueden estar conectados a la vez:
// todos envían acciones al servidor y reciben el mismo estado.
const PIN_KEY = 'patah_admin_pin';
const socket = io();
let st = null;
let warmDirty = false;

const pinStore = {
  get: () => { try { return localStorage.getItem(PIN_KEY); } catch { return null; } },
  set: (v) => { try { localStorage.setItem(PIN_KEY, v); } catch {} },
  del: () => { try { localStorage.removeItem(PIN_KEY); } catch {} },
};

function auth(pin, silent) {
  socket.emit('admin:auth', { pin }, (res) => {
    if (res?.error) {
      pinStore.del();
      $('#login').hidden = false;
      $('#panel').hidden = true;
      if (!silent) $('#login-error').textContent = res.error;
      return;
    }
    pinStore.set(pin);
    $('#login').hidden = true;
    $('#panel').hidden = false;
  });
}

socket.on('connect', () => { const pin = pinStore.get(); if (pin) auth(pin, true); });
socket.on('state', (s) => { st = s; render(); });

$('#login').addEventListener('submit', (e) => { e.preventDefault(); auth($('#pin').value); });

const act = (name, payload = {}) =>
  new Promise((resolve) => socket.emit(name, payload, (res) => {
    if (res?.error) toast(res.error);
    resolve(res);
  }));

// ---------- Acciones ----------
$('#sit-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await act('admin:createSituation', { title: $('#sit-title').value });
  if (res?.ok) $('#sit-title').value = '';
});
$('#launch-next').addEventListener('click', () => {
  const next = nextPhase2Situation();
  if (next) act('admin:launchSituation', { id: next.id });
});
$('#close').addEventListener('click', () => act('admin:closeAnswers'));
$('#draw').addEventListener('click', () => act('admin:draw', { n: st.speakersCount }));
$('#speakers').addEventListener('change', (e) => act('admin:setSpeakersCount', { n: e.target.value }));
$('#warm').addEventListener('input', () => (warmDirty = true));
$('#warm-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await act('admin:setWarmup', { text: $('#warm').value });
  if (res?.ok) { warmDirty = false; toast('Pregunta actualizada'); }
});
document.querySelectorAll('.phase-switch button').forEach((b) =>
  b.addEventListener('click', () => {
    const phase = Number(b.dataset.phase);
    if (phase === st.currentPhase) return;
    const msg = phase === 2
      ? '¿Pasar a la Fase 2 (Historia con Jesús)? Se cerrará la situación en curso.'
      : '¿Volver a la Fase 1? Se cerrará la situación en curso.';
    if (confirm(msg)) act('admin:setPhase', { phase });
  }));
document.querySelectorAll('#display-modes button').forEach((b) =>
  b.addEventListener('click', () => act('admin:setDisplayMode', { mode: b.dataset.mode })));
$('#reset-weights').addEventListener('click', () => {
  if (confirm('¿Devolver el peso de todos a 10?')) act('admin:resetWeights');
});
$('#reset').addEventListener('click', () => {
  if (confirm('Esto borra participantes, situaciones y respuestas. ¿Seguro?') && confirm('¿De verdad? No se puede deshacer.'))
    act('admin:resetSession');
});
$('#logout').addEventListener('click', () => { pinStore.del(); location.reload(); });

function nextPhase2Situation() {
  const sorted = [...st.situations].sort((a, b) => a.order - b.order);
  const current = sorted.find((s) => s.id === st.activeSituationId);
  if (current) return sorted.find((s) => s.order > current.order);
  return sorted.find((s) => s.answers2 === 0) || sorted[0];
}

// ---------- Render ----------
function render() {
  if (!st) return;
  const p2 = st.currentPhase === 2;
  document.querySelectorAll('.phase-switch button').forEach((b) =>
    b.classList.toggle('active', Number(b.dataset.phase) === st.currentPhase));
  $('#connected').textContent = st.connectedCount;
  $('#total').textContent = st.users.length;
  $('#mods').textContent = st.moderators;

  // Nueva situación (Fase 1) o lanzar la siguiente del catálogo (Fase 2)
  $('#new-title').textContent = p2 ? 'Historia con Jesús (Fase 2)' : 'Nueva situación (Fase 1)';
  $('#sit-form').hidden = p2;
  $('#phase2-next').hidden = !p2;
  if (p2) {
    const next = nextPhase2Situation();
    $('#launch-next').disabled = !next;
    $('#next-hint').textContent = next
      ? `Siguiente: Situación #${next.order}: ${next.title}`
      : 'Ya recorriste todas las situaciones. Puedes relanzar cualquiera desde el catálogo.';
  }

  // Catálogo
  const list = $('#sit-list');
  list.replaceChildren(...st.situations.map((s) => {
    const active = s.id === st.activeSituationId;
    const count = p2 ? `${s.answers2}/${s.answers1} renovadas` : `${s.answers1} respuestas`;
    return h('li', { class: active ? 'active' : '' },
      h('span', { class: 'num' }, s.order),
      h('span', { class: 'title' }, s.title),
      h('span', { class: 'meta' }, active && st.acceptingAnswers ? h('span', { class: 'live' }, 'En curso… ') : '', `(${count})`),
      active && st.acceptingAnswers ? '' :
        h('button', { class: 'btn btn-sm ' + (p2 ? 'btn-green' : ''), onclick: () => act('admin:launchSituation', { id: s.id }) },
          p2 ? 'Lanzar' : 'Reabrir'));
  }));
  $('#sit-empty').hidden = st.situations.length > 0;

  // Control de participación
  $('#close').disabled = !st.acceptingAnswers;
  $('#draw-n').textContent = st.speakersCount;
  if (document.activeElement !== $('#speakers')) $('#speakers').value = st.speakersCount;
  const dr = $('#draw-result');
  dr.replaceChildren();
  if (st.lastDraw) {
    dr.append(h('p', { class: 'hint', style: 'margin:.8rem 0 0' }, 'Voceros seleccionados al azar:'),
      h('ul', { class: 'speakers' }, st.lastDraw.names.map((n) => h('li', {}, n))));
  }

  document.querySelectorAll('#display-modes button').forEach((b) =>
    b.classList.toggle('btn-green', b.dataset.mode === st.displayMode));

  // Feed anónimo
  const active = st.situations.find((s) => s.id === st.activeSituationId);
  $('#feed').replaceChildren(...st.feed.map((a) => h('li', {}, `“${a.text}”`)));
  $('#feed-empty').hidden = st.feed.length > 0;
  $('#feed-count').textContent = active ? `· #${active.order} · ${st.feed.length}` : '';

  if (!warmDirty && document.activeElement !== $('#warm')) $('#warm').value = st.warmupQuestion;

  // Participantes
  const users = [...st.users].sort((a, b) => b.connected - a.connected || a.name.localeCompare(b.name));
  $('#users').replaceChildren(...users.map((u) => h('tr', {},
    h('td', {}, h('span', { class: 'dot' + (u.connected ? ' on' : ''), title: u.connected ? 'Conectado' : 'Desconectado' })),
    h('td', {}, u.name),
    h('td', {}, u.warmup || '—'),
    h('td', {}, u.weight),
    h('td', {}, u.timesSelected),
    h('td', {}, h('button', {
      class: 'btn btn-sm btn-ghost', title: 'Eliminar participante',
      onclick: () => confirm(`¿Eliminar a ${u.name} y sus respuestas?`) && act('admin:removeUser', { id: u.id }),
    }, '✕')))));

  $('#export').href = `/admin/export.csv?pin=${encodeURIComponent(pinStore.get() || '')}`;
}
