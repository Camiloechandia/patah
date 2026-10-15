// Vista del participante: una sola página que cambia de pantalla según lo que
// diga el servidor (/join, /waiting, /answer/phase1, /answer/phase2).
const TOKEN_KEY = 'patah_token';
const app = $('#app');
const socket = io();
let view = null;
let renderedKey = '';

const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};

const PATHS = { join: '/join', waiting: '/waiting', answer1: '/answer/phase1', answer2: '/answer/phase2' };

socket.on('connect', () => socket.emit('participant:hello', { token: store.get(TOKEN_KEY) }));
socket.on('state', (v) => {
  if (v.screen === 'join') store.del(TOKEN_KEY); // sesión reiniciada o participante eliminado
  const prev = view;
  view = v;
  render(prev);
});
socket.on('disconnect', () => setOffline(true));
socket.on('connect', () => setOffline(false));

function setOffline(off) {
  let bar = $('#offline');
  if (!off) return bar?.remove();
  if (!bar) {
    bar = h('div', { id: 'offline', class: 'toast' }, 'Reconectando…');
    document.body.append(bar);
  }
}

function render(prev) {
  const key = [view.screen, view.situation?.id, view.selected, view.mirror?.after, view.answered, view.me?.name, view.screen === 'join' ? view.warmupQuestion : ''].join('|');
  if (key === renderedKey) return; // evita borrar lo que el joven está escribiendo
  renderedKey = key;

  const path = PATHS[view.screen];
  if (location.pathname !== path) history.replaceState(null, '', path);

  const screens = { join: joinScreen, waiting: waitingScreen, answer1: answer1Screen, answer2: answer2Screen };
  app.replaceChildren(...[].concat(screens[view.screen]()));

  const isNewQuestion = view.screen.startsWith('answer') && prev && !prev.screen.startsWith('answer');
  const justSelected = view.selected && prev && !prev.selected;
  if (isNewQuestion || justSelected) buzz();
}

function buzz() {
  if (navigator.vibrate) navigator.vibrate([250, 120, 250]);
  document.body.classList.remove('flash');
  void document.body.offsetWidth;
  document.body.classList.add('flash');
}

const topbar = () =>
  h('div', { class: 'topbar' },
    h('img', { src: '/logo', alt: 'PATAH' }),
    h('strong', {}, 'PATAH'),
    h('span', { class: 'who' }, view.me ? `Hola, ${view.me.name}` : ''));

// ---------- /join ----------
function joinScreen() {
  const err = h('p', { class: 'error' });
  const name = h('input', { class: 'input', name: 'name', maxlength: 40, autocomplete: 'nickname', required: true, placeholder: 'Ej. Sofía R.' });
  const warm = h('input', { class: 'input', name: 'warmup', maxlength: 40, placeholder: 'Una palabra' });
  const btn = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Ingresar a la actividad');

  const form = h('form', {
    class: 'card join-card',
    onsubmit: (e) => {
      e.preventDefault();
      err.textContent = '';
      btn.disabled = true;
      socket.emit('participant:join', { name: name.value, warmup: warm.value }, (res) => {
        btn.disabled = false;
        if (res?.error) return (err.textContent = res.error);
        store.set(TOKEN_KEY, res.token);
      });
    },
  },
    h('label', { class: 'field' }, h('span', {}, 'Nombre completo / Apodo *'), name,
      h('small', { class: 'hint' }, 'Así te llamaremos si sales en la ruleta.')),
    h('label', { class: 'field' }, h('span', {}, view.warmupQuestion), warm),
    err, btn);

  setTimeout(() => name.focus(), 50);
  return [
    h('div', { class: 'hero' },
      h('img', { src: '/logo', alt: 'Logo PATAH' }),
      h('h1', {}, 'Bienvenido a PATAH'),
      h('p', {}, 'Regístrate para participar')),
    h('div', { class: 'screen' }, form),
  ];
}

// ---------- /waiting ----------
const flameSvg = () => {
  const wrap = h('div');
  wrap.innerHTML = `<svg class="flame" viewBox="0 0 64 64" aria-hidden="true">
    <path d="M32 4c6 10 16 16 16 32a16 16 0 0 1-32 0c0-8 4-12 6-16 1 5 3 8 6 9-1-10 1-17 4-25z" fill="#E87A30"/>
    <path d="M32 30c3 5 8 8 8 14a8 8 0 0 1-16 0c0-5 4-8 8-14z" fill="#F8F9FA"/></svg>`;
  return wrap.firstChild;
};

function waitingScreen() {
  const body = h('div', { class: 'screen waiting' }, h('img', { class: 'bg-logo', src: '/logo', alt: '' }));

  if (view.selected) body.append(h('div', { class: 'speaker-banner' }, '🎤 ¡Te tocó! Pasa al frente a compartir.'));

  body.append(flameSvg());

  if (view.mirror) {
    body.append(
      h('h2', {}, '¡Respuesta renovada enviada!'),
      h('div', { class: 'mirror-wrap' },
        h('div', { class: 'mirror' }, h('b', {}, 'En la historia 1 tu respuesta fue'),
          view.mirror.before ? `“${view.mirror.before}”` : 'No respondiste esta situación en la historia 1.'),
        h('div', { class: 'mirror after' }, h('b', {}, 'Con Jesús a tu lado'), `“${view.mirror.after}”`)),
      h('p', { class: 'hint pulse-text', style: 'margin-top:1.2rem' }, 'Atento a la historia… Escucha al moderador'));
  } else {
    body.append(
      h('h2', { class: 'pulse-text' }, view.answered ? '¡Respuesta enviada!' : 'Atento a la historia…'),
      h('p', {}, view.answered ? 'Escucha al moderador mientras los demás terminan.' : 'Escucha al moderador.'),
      h('p', { class: 'hint' }, 'Tu teléfono vibrará cuando se lance la siguiente pregunta.'));
  }
  return [topbar(), body];
}

// ---------- Formulario de respuesta (compartido por las dos fases) ----------
function answerForm({ prompt, button }) {
  const draftKey = `patah_draft_${view.situation.id}_${view.phase}`;
  const err = h('p', { class: 'error' });
  const counter = h('div', { class: 'counter' });
  const ta = h('textarea', { class: 'textarea', maxlength: 280, placeholder: 'Escribe aquí…' });
  ta.value = sessionStorage.getItem(draftKey) || '';
  const update = () => { counter.textContent = `${ta.value.length}/280`; sessionStorage.setItem(draftKey, ta.value); };
  ta.addEventListener('input', update);
  update();
  const btn = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, button);

  return h('form', {
    onsubmit: (e) => {
      e.preventDefault();
      if (!ta.value.trim()) return (err.textContent = 'Escribe tu respuesta antes de enviar.');
      btn.disabled = true;
      socket.emit('participant:answer', { situationId: view.situation.id, text: ta.value }, (res) => {
        btn.disabled = false;
        if (res?.error) return (err.textContent = res.error);
        sessionStorage.removeItem(draftKey);
      });
    },
  },
    h('label', { class: 'field' }, h('span', {}, prompt), ta, counter),
    h('div', { class: 'anon' }, '🔒 Respuesta 100% anónima para el grupo'),
    err, btn);
}

// ---------- /answer/phase1 ----------
function answer1Screen() {
  return [topbar(), h('div', { class: 'screen' },
    h('span', { class: 'tag tag-orange' }, `Situación #${view.situation.order}`),
    h('h1', { class: 'situation-title' }, view.situation.title),
    answerForm({ prompt: '¿Qué harías tú en esta posición?', button: 'Enviar mi respuesta' }))];
}

// ---------- /answer/phase2 (efecto espejo) ----------
function answer2Screen() {
  return [topbar(), h('div', { class: 'screen' },
    h('span', { class: 'tag tag-green' }, '✝', `Situación #${view.situation.order} con Jesús`),
    h('h1', { class: 'situation-title' }, view.situation.title),
    h('div', { class: 'locked-mirror' }, '🔒',
      h('span', {}, 'Tu respuesta de la historia 1 aparecerá aquí cuando envíes la nueva.')),
    answerForm({ prompt: 'Sabiendo que Jesús está presente a tu lado, ¿qué harías ahora?', button: 'Enviar respuesta renovada' }))];
}
