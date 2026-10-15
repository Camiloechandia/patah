// Pantalla de proyección: sigue el modo que eligen los moderadores.
const socket = io();
const stage = $('#stage');
let st = null;
let shownKey = '';
let lastDrawAt = null;
let joinUrl = '';

fetch('/join-url').then((r) => r.json()).then((d) => { joinUrl = d.url; shownKey = ''; render(); });
socket.on('connect', () => socket.emit('display:hello'));
socket.on('state', (s) => { st = s; render(); });

function render() {
  if (!st) return;
  $('#phase').textContent = st.phase === 2 ? '✝ Historia con Jesús' : 'Historia sin Jesús';
  const views = { register, situation, draw, compare };
  // El sorteo tiene animación: solo se vuelve a dibujar si cambia el sorteo.
  const key = st.mode === 'draw' ? `draw|${st.draw?.at}` : `${st.mode}|${JSON.stringify(st)}|${joinUrl}`;
  if (key === shownKey) return;
  shownKey = key;
  (views[st.mode] || register)();
}

function register() {
  const cloud = h('div', { class: 'wordcloud', style: 'margin-top:3vh;justify-content:flex-start' });
  renderCloud(cloud, st.users.map((u) => u.warmup).filter(Boolean), { min: 2.2, max: 6, unit: 'vh', colors: ['#FFFFFF', '#E87A30', '#cfe0c5'] });
  stage.replaceChildren(h('div', { class: 'reg' },
    h('div', {},
      h('div', { class: 'qr' }, h('img', { src: '/qr.svg', alt: 'Código QR para ingresar' })),
      h('div', { class: 'url' }, joinUrl)),
    h('div', {},
      h('div', { style: 'font-size:3.4vh;opacity:.9' }, 'Escanea y regístrate'),
      h('div', { class: 'big' }, st.users.length),
      h('div', { style: 'font-size:3vh' }, st.users.length === 1 ? 'participante' : 'participantes'),
      h('div', { class: 'names' }, st.users.slice(-40).reverse().map((u) => h('span', {}, u.name))),
      cloud.childElementCount ? h('div', { style: 'margin-top:3vh;font-size:2.4vh;opacity:.8' }, st.warmupQuestion) : '',
      cloud)));
}

function situation() {
  if (!st.situation) {
    stage.replaceChildren(h('div', { class: 'disp-situation' }, h('h1', {}, 'Atentos a la historia…')));
    return;
  }
  const p2 = st.phase === 2;
  stage.replaceChildren(h('div', { class: 'disp-situation' },
    h('span', { class: 'tag tag-orange' }, p2 ? `✝ Situación #${st.situation.order} con Jesús` : `Situación #${st.situation.order}`),
    h('h1', {}, st.situation.title),
    h('div', { class: 'count' }, st.acceptingAnswers
      ? `📱 ${st.answerCount} de ${st.connectedCount} respuestas recibidas`
      : `Respuestas cerradas · ${st.answerCount} recibidas`)));
}

function draw() {
  const names = st.draw?.names || [];
  if (!names.length) {
    stage.replaceChildren(h('div', { class: 'draw' }, h('h1', {}, 'Ruleta de voceros'), h('p', { class: 'empty' }, 'Esperando el sorteo…')));
    return;
  }
  const animate = lastDrawAt !== null && lastDrawAt !== st.draw.at;
  lastDrawAt = st.draw.at;
  const cards = names.map((n, i) => h('div', { class: 'flip' }, h('div', { class: 'front' }, i + 1), h('div', { class: 'back' }, n)));
  const roulette = h('div', { class: 'roulette' });
  stage.replaceChildren(h('div', { class: 'draw' }, h('h1', {}, '🎲 Voceros seleccionados'), roulette, h('div', { class: 'cards' }, cards)));

  if (!animate) return cards.forEach((c) => c.classList.add('revealed'));
  // Efecto ruleta: nombres pasando rápido y luego se revela cada tarjeta.
  const pool = st.users.map((u) => u.name);
  let ticks = 0;
  const spin = setInterval(() => {
    roulette.textContent = pool[Math.floor(Math.random() * pool.length)] || '';
    if (++ticks > 28) {
      clearInterval(spin);
      roulette.textContent = '';
      cards.forEach((c, i) => setTimeout(() => c.classList.add('revealed'), 500 + i * 900));
    }
  }, 90);
}

function compare() {
  const without = h('div', { class: 'wordcloud' });
  const withJ = h('div', { class: 'wordcloud' });
  const okA = renderCloud(without, st.compare.phase1, { min: 2.4, max: 8, unit: 'vh', colors: ['#FFFFFF', '#E87A30', '#cfe0c5'] });
  const okB = renderCloud(withJ, st.compare.phase2, { min: 2.4, max: 8, unit: 'vh', colors: ['#385828', '#E87A30', '#1F2937'] });
  if (!okA) without.append(h('p', { class: 'empty' }, 'Sin respuestas aún'));
  if (!okB) withJ.append(h('p', { class: 'empty', style: 'color:#385828' }, 'Sin respuestas aún'));
  stage.replaceChildren(h('div', { style: 'width:100%;display:flex;flex-direction:column;gap:2vh;height:80vh' },
    st.situation ? h('div', { style: 'text-align:center;font-size:3vh' }, `Situación #${st.situation.order}: ${st.situation.title}`) : h('div', { style: 'text-align:center;font-size:3vh' }, 'Todas las situaciones'),
    h('div', { class: 'compare', style: 'flex:1' },
      h('section', {}, h('h2', {}, 'Sin Jesús'), without),
      h('section', { class: 'with' }, h('h2', {}, '✝ Con Jesús'), withJ))));
}
