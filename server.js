// Servidor PATAH: Express sirve las pantallas, Socket.IO sincroniza en tiempo real
// y el estado se guarda en data/state.json (sin base de datos externa).
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const ADMIN_PIN = process.env.ADMIN_PIN || 'patah';
const PUBLIC_URL = process.env.PUBLIC_URL || ''; // ej. https://patah.duckdns.org
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

const INITIAL_WEIGHT = 10;
const SELECTED_WEIGHT = 2;
const MAX_ANSWER = 280;
const MAX_NAME = 40;
const MAX_WARMUP = 40;

const newId = () => crypto.randomBytes(8).toString('hex');

// ---------- Estado y persistencia ----------

function freshSession(prev = {}) {
  return {
    id: newId(),
    createdAt: new Date().toISOString(),
    currentPhase: 1,
    activeSituationId: null,
    acceptingAnswers: false,
    warmupQuestion: prev.warmupQuestion || '“En una sola palabra, ¿cómo definirías un mal día?”',
    speakersCount: prev.speakersCount || 3,
    displayMode: 'register', // register | situation | draw | compare
    situations: [],
    users: [],
    answers: [],
    lastDraw: null,
  };
}

function loadState() {
  try {
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    return { ...freshSession(), ...JSON.parse(raw) };
  } catch {
    return freshSession();
  }
}

let state = loadState();
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = STATE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, STATE_FILE);
  }, 250);
}

// ---------- Utilidades de dominio ----------

const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const userById = (id) => state.users.find((u) => u.id === id);
const situationById = (id) => state.situations.find((s) => s.id === id);
const activeSituation = () => situationById(state.activeSituationId);
const findAnswer = (userId, situationId, phase) =>
  state.answers.find((a) => a.userId === userId && a.situationId === situationId && a.phase === phase);

// Conexiones vivas por participante (un joven puede tener varias pestañas)
const liveSockets = new Map(); // userId -> Set(socketId)
const isConnected = (userId) => (liveSockets.get(userId)?.size || 0) > 0;
const connectedUsers = () => state.users.filter((u) => isConnected(u.id));

// Sorteo ponderado sin reemplazo entre los participantes conectados.
function weightedDraw(candidates, n) {
  const pool = candidates.map((u) => ({ u, w: Math.max(u.weight, 0.0001) }));
  const picked = [];
  while (picked.length < n && pool.length) {
    const total = pool.reduce((s, p) => s + p.w, 0);
    let r = Math.random() * total;
    let idx = 0;
    for (; idx < pool.length - 1; idx++) {
      r -= pool[idx].w;
      if (r < 0) break;
    }
    picked.push(pool[idx].u);
    pool.splice(idx, 1);
  }
  return picked;
}

// Qué debe ver cada participante. La respuesta de la Fase 1 solo viaja al
// celular después de enviar la de la Fase 2.
function participantView(user) {
  const base = {
    sessionId: state.id,
    warmupQuestion: state.warmupQuestion,
    phase: state.currentPhase,
  };
  if (!user) return { ...base, screen: 'join' };

  const me = { id: user.id, name: user.name };
  const sit = activeSituation();
  const selected =
    state.lastDraw && state.lastDraw.userIds.includes(user.id) && state.lastDraw.situationId === state.activeSituationId
      ? true
      : false;

  if (sit) {
    const situation = { id: sit.id, order: sit.order, title: sit.title };
    const mine = findAnswer(user.id, sit.id, state.currentPhase);
    if (state.acceptingAnswers && !mine) {
      return { ...base, me, screen: state.currentPhase === 1 ? 'answer1' : 'answer2', situation };
    }
    if (state.currentPhase === 2 && mine) {
      const before = findAnswer(user.id, sit.id, 1);
      return {
        ...base, me, screen: 'waiting', selected, situation,
        mirror: { before: before ? before.text : null, after: mine.text },
      };
    }
    return { ...base, me, screen: 'waiting', selected, situation, answered: !!mine };
  }
  return { ...base, me, screen: 'waiting', selected };
}

function situationSummary(s) {
  const count = (phase) => state.answers.filter((a) => a.situationId === s.id && a.phase === phase).length;
  return { id: s.id, order: s.order, title: s.title, createdAt: s.createdAt, answers1: count(1), answers2: count(2) };
}

function adminView() {
  const sit = activeSituation();
  const feed = sit
    ? state.answers
        .filter((a) => a.situationId === sit.id && a.phase === state.currentPhase)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((a) => ({ id: a.id, text: a.text, createdAt: a.createdAt })) // sin nombre: anónimo
    : [];
  return {
    sessionId: state.id,
    currentPhase: state.currentPhase,
    activeSituationId: state.activeSituationId,
    acceptingAnswers: state.acceptingAnswers,
    warmupQuestion: state.warmupQuestion,
    speakersCount: state.speakersCount,
    displayMode: state.displayMode,
    situations: state.situations.map(situationSummary),
    users: state.users.map((u) => ({
      id: u.id, name: u.name, warmup: u.warmup, weight: u.weight,
      timesSelected: u.timesSelected, connected: isConnected(u.id),
    })),
    connectedCount: connectedUsers().length,
    feed,
    lastDraw: state.lastDraw && {
      ...state.lastDraw,
      names: state.lastDraw.userIds.map((id) => userById(id)?.name || '(eliminado)'),
    },
    moderators: io.sockets.adapter.rooms.get('admins')?.size || 0,
  };
}

function displayView() {
  const sit = activeSituation();
  const scope = sit ? [sit.id] : state.situations.map((s) => s.id);
  const texts = (phase) => state.answers.filter((a) => a.phase === phase && scope.includes(a.situationId)).map((a) => a.text);
  return {
    mode: state.displayMode,
    phase: state.currentPhase,
    warmupQuestion: state.warmupQuestion,
    users: state.users.map((u) => ({ name: u.name, warmup: u.warmup })),
    connectedCount: connectedUsers().length,
    situation: sit ? { order: sit.order, title: sit.title } : null,
    acceptingAnswers: state.acceptingAnswers,
    answerCount: sit ? state.answers.filter((a) => a.situationId === sit.id && a.phase === state.currentPhase).length : 0,
    draw: state.lastDraw && {
      at: state.lastDraw.at,
      names: state.lastDraw.userIds.map((id) => userById(id)?.name || ''),
    },
    compare: { phase1: texts(1), phase2: texts(2) },
  };
}

// ---------- Servidor ----------

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.set('trust proxy', true);
app.disable('x-powered-by');

const pub = path.join(__dirname, 'public');
const page = (f) => (req, res) => res.sendFile(path.join(pub, f));
app.get('/', (req, res) => res.redirect('/join'));
app.get(['/join', '/waiting', '/answer/phase1', '/answer/phase2'], page('participant.html'));
app.get('/admin', page('admin.html'));
app.get('/display', page('display.html'));

// Logo: usa public/img/logo.png si existe; si no, el provisional en SVG.
app.get('/logo', (req, res) => {
  for (const f of ['logo.png', 'logo.webp', 'logo.jpg', 'logo.svg']) {
    const p = path.join(pub, 'img', f);
    if (fs.existsSync(p)) return res.sendFile(p);
  }
  res.sendStatus(404);
});

app.get('/qr.svg', async (req, res) => {
  const base = PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
  const svg = await QRCode.toString(`${base}/join`, { type: 'svg', margin: 1, color: { dark: '#1F2937', light: '#FFFFFF' } });
  res.type('image/svg+xml').send(svg);
});
app.get('/join-url', (req, res) => res.json({ url: `${PUBLIC_URL || `${req.protocol}://${req.get('host')}`}/join` }));

// Exportación CSV para guardar las respuestas después de la actividad.
app.get('/admin/export.csv', (req, res) => {
  if (req.query.pin !== ADMIN_PIN) return res.sendStatus(403);
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['situacion_orden', 'situacion', 'fase', 'participante', 'respuesta', 'fecha']];
  for (const a of state.answers) {
    const s = situationById(a.situationId);
    rows.push([s?.order, s?.title, a.phase, userById(a.userId)?.name, a.text, a.createdAt]);
  }
  res.setHeader('Content-Disposition', `attachment; filename="patah-respuestas-${state.id}.csv"`);
  res.type('text/csv').send('﻿' + rows.map((r) => r.map(esc).join(',')).join('\n'));
});

app.use(express.static(pub, { maxAge: '1h' }));

// ---------- Difusión ----------

let broadcastTimer = null;
function broadcast() {
  // Agrupa cambios seguidos (p. ej. 50 respuestas casi simultáneas) en un solo envío.
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    for (const [, socket] of io.of('/').sockets) {
      if (socket.data.role === 'participant') socket.emit('state', participantView(userById(socket.data.userId)));
    }
    io.to('admins').emit('state', adminView());
    io.to('displays').emit('state', displayView());
  }, 60);
}

function changed() {
  save();
  broadcast();
}

io.on('connection', (socket) => {
  // ----- Participantes -----
  socket.on('participant:hello', ({ token } = {}) => {
    socket.data.role = 'participant';
    const user = token ? state.users.find((u) => u.token === token) : null;
    attach(socket, user);
    socket.emit('state', participantView(user));
  });

  socket.on('participant:join', ({ name, warmup } = {}, ack) => {
    const n = clean(name, MAX_NAME);
    if (!n) return ack?.({ error: 'Escribe tu nombre o apodo.' });
    const user = {
      id: newId(), token: crypto.randomBytes(16).toString('hex'), name: n,
      warmup: clean(warmup, MAX_WARMUP), weight: INITIAL_WEIGHT, timesSelected: 0,
      joinedAt: new Date().toISOString(),
    };
    state.users.push(user);
    socket.data.role = 'participant';
    attach(socket, user);
    ack?.({ token: user.token });
    changed();
  });

  socket.on('participant:answer', ({ situationId, text } = {}, ack) => {
    const user = userById(socket.data.userId);
    const t = clean(text, MAX_ANSWER);
    if (!user) return ack?.({ error: 'Tu registro no existe. Vuelve a ingresar.' });
    if (!t) return ack?.({ error: 'Escribe una respuesta.' });
    if (!state.acceptingAnswers || situationId !== state.activeSituationId)
      return ack?.({ error: 'Esta pregunta ya se cerró.' });
    if (findAnswer(user.id, situationId, state.currentPhase)) return ack?.({ ok: true });
    state.answers.push({
      id: newId(), situationId, userId: user.id, phase: state.currentPhase, text: t, createdAt: new Date().toISOString(),
    });
    ack?.({ ok: true });
    changed();
  });

  // ----- Pantalla de proyección -----
  socket.on('display:hello', () => {
    socket.data.role = 'display';
    socket.join('displays');
    socket.emit('state', displayView());
  });

  // ----- Moderadores (varios a la vez, con PIN compartido) -----
  socket.on('admin:auth', ({ pin } = {}, ack) => {
    if (String(pin) !== ADMIN_PIN) return ack?.({ error: 'PIN incorrecto' });
    socket.data.role = 'admin';
    socket.join('admins');
    ack?.({ ok: true });
    broadcast(); // actualiza el contador de moderadores en todos los paneles
  });

  const adminAction = (name, fn) =>
    socket.on(name, (payload = {}, ack) => {
      if (socket.data.role !== 'admin') return ack?.({ error: 'No autorizado' });
      const result = fn(payload);
      if (result?.error) return ack?.(result);
      ack?.(result || { ok: true });
      changed();
    });

  adminAction('admin:setWarmup', ({ text }) => {
    const t = clean(text, 200);
    if (!t) return { error: 'La pregunta no puede estar vacía.' };
    state.warmupQuestion = t;
  });

  adminAction('admin:setSpeakersCount', ({ n }) => {
    state.speakersCount = Math.min(Math.max(parseInt(n, 10) || 1, 1), 20);
  });

  adminAction('admin:createSituation', ({ title }) => {
    if (state.currentPhase !== 1) return { error: 'En la Fase 2 se reutilizan las situaciones de la Fase 1.' };
    const t = clean(title, 120);
    if (!t) return { error: 'Escribe el nombre de la situación.' };
    const s = { id: newId(), order: state.situations.length + 1, title: t, createdAt: new Date().toISOString() };
    state.situations.push(s);
    state.activeSituationId = s.id;
    state.acceptingAnswers = true;
    state.displayMode = 'situation';
  });

  adminAction('admin:renameSituation', ({ id, title }) => {
    const s = situationById(id);
    const t = clean(title, 120);
    if (!s || !t) return { error: 'Situación no válida.' };
    s.title = t;
  });

  adminAction('admin:launchSituation', ({ id }) => {
    const s = situationById(id);
    if (!s) return { error: 'Situación no encontrada.' };
    state.activeSituationId = s.id;
    state.acceptingAnswers = true;
    state.displayMode = 'situation';
  });

  adminAction('admin:closeAnswers', () => {
    state.acceptingAnswers = false;
  });

  adminAction('admin:setPhase', ({ phase }) => {
    const p = Number(phase) === 2 ? 2 : 1;
    if (p === 2 && !state.situations.length) return { error: 'Primero crea al menos una situación en la Fase 1.' };
    state.currentPhase = p;
    state.activeSituationId = null;
    state.acceptingAnswers = false;
    state.lastDraw = null;
  });

  adminAction('admin:draw', ({ n }) => {
    const count = Math.min(Math.max(parseInt(n, 10) || state.speakersCount, 1), 20);
    const candidates = connectedUsers();
    if (!candidates.length) return { error: 'No hay participantes conectados.' };
    const picked = weightedDraw(candidates, count);
    for (const u of picked) {
      u.weight = SELECTED_WEIGHT;
      u.timesSelected += 1;
    }
    state.lastDraw = {
      situationId: state.activeSituationId, phase: state.currentPhase,
      userIds: picked.map((u) => u.id), at: new Date().toISOString(),
    };
    state.displayMode = 'draw';
  });

  adminAction('admin:setDisplayMode', ({ mode }) => {
    if (!['register', 'situation', 'draw', 'compare'].includes(mode)) return { error: 'Modo no válido.' };
    state.displayMode = mode;
  });

  adminAction('admin:removeUser', ({ id }) => {
    state.users = state.users.filter((u) => u.id !== id);
    state.answers = state.answers.filter((a) => a.userId !== id);
    for (const [, s] of io.of('/').sockets) if (s.data.userId === id) detach(s);
  });

  adminAction('admin:resetWeights', () => {
    for (const u of state.users) u.weight = INITIAL_WEIGHT;
  });

  adminAction('admin:resetSession', () => {
    for (const [, s] of io.of('/').sockets) if (s.data.role === 'participant') detach(s);
    state = freshSession(state);
  });

  socket.on('disconnect', () => {
    detach(socket);
    broadcast();
  });
});

function attach(socket, user) {
  detach(socket);
  if (!user) return;
  socket.data.userId = user.id;
  if (!liveSockets.has(user.id)) liveSockets.set(user.id, new Set());
  liveSockets.get(user.id).add(socket.id);
  broadcast();
}

function detach(socket) {
  const id = socket.data.userId;
  if (!id) return;
  liveSockets.get(id)?.delete(socket.id);
  delete socket.data.userId;
}

server.listen(PORT, HOST, () => {
  console.log(`PATAH escuchando en http://${HOST}:${PORT}`);
  if (ADMIN_PIN === 'patah') console.log('Aviso: usa ADMIN_PIN=<tu pin> para cambiar el PIN por defecto de moderador.');
});
