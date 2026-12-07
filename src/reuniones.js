// Reuniones semanales y asistencia: QR que cambia cada 30 s, lista de respaldo y registro de primera vez.
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { limpiar, nombrePropio, telefono, documento, fecha } from './normalizar.js';
import { tx } from './db.js';

const VENTANA_MS = 30_000;   // el QR cambia cada 30 segundos
const PASE_MS = 15 * 60_000; // tiempo para terminar de marcar después de escanear
const DISP_COOKIE = 'patah_disp';

const hmac = (secreto, texto) => crypto.createHmac('sha256', secreto).update(texto).digest('base64url');
export const tokenQr = (r, ventana = Math.floor(Date.now() / VENTANA_MS)) => hmac(r.secreto, `qr:${r.id}:${ventana}`).slice(0, 16);
function qrValido(r, token) {
  const v = Math.floor(Date.now() / VENTANA_MS);
  return [v, v - 1].some((w) => {
    const t = tokenQr(r, w);
    return t.length === String(token).length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(String(token)));
  });
}
const crearPase = (r) => {
  const exp = Date.now() + PASE_MS;
  return `${exp}.${hmac(r.secreto, `pase:${r.id}:${exp}`).slice(0, 22)}`;
};
function paseValido(r, pase) {
  const [exp, firma] = String(pase || '').split('.');
  if (!exp || !firma || Number(exp) < Date.now()) return false;
  const esperado = hmac(r.secreto, `pase:${r.id}:${exp}`).slice(0, 22);
  return esperado.length === firma.length && crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(firma));
}

function cookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((c) => c[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}

export const MIEMBRO_SQL = (a = 'p') => `(${a}.miembro_desde <> '' OR EXISTS (SELECT 1 FROM participaciones m JOIN retiros mr ON mr.id = m.retiro_id
  WHERE m.persona_id = ${a}.id AND (m.rol = 'servidor' OR (m.estado = 'confirmado' AND mr.estado = 'realizado'))))`;
// Un servidor ya hizo su retiro antes, así que siempre es miembro.

// Inicio del ciclo de asistencia: el último retiro de la parroquia que ya empezó.
// Una asistencia cuenta solo si marcó al inicio y al final (las reuniones de antes del cambio, con una sola marca).
export const COMPLETA = (a = 'a', r = 'r') => `(${r}.doble = 0 OR (${a}.entrada = 1 AND ${a}.salida IS NOT NULL))`;

// Marca la entrada o la salida según en qué momento esté la reunión.
export function marcarAsistencia(db, reunion, personaId, metodo = 'qr', momento = reunion.momento) {
  if (momento === 'salida') {
    db.prepare(`INSERT INTO asistencias (reunion_id, persona_id, metodo, entrada, salida) VALUES (?, ?, ?, 0, datetime('now'))
      ON CONFLICT(reunion_id, persona_id) DO UPDATE SET salida = COALESCE(salida, datetime('now'))`).run(reunion.id, personaId, metodo);
  } else {
    db.prepare(`INSERT INTO asistencias (reunion_id, persona_id, metodo, entrada) VALUES (?, ?, ?, 1)
      ON CONFLICT(reunion_id, persona_id) DO UPDATE SET entrada = 1`).run(reunion.id, personaId, metodo);
  }
}

export function cicloDe(db, parroquiaId) {
  const hoy = new Date().toISOString().slice(0, 10);
  const r = db.prepare(`SELECT id, numero, fecha_inicio FROM retiros WHERE parroquia_id = ? AND fecha_inicio <> '' AND fecha_inicio <= ?
    ORDER BY fecha_inicio DESC LIMIT 1`).get(parroquiaId, hoy);
  return r ? { desde: r.fecha_inicio, retiroId: r.id, numero: r.numero } : { desde: '', retiroId: null, numero: null };
}

export function rutasPublicas(app, { db, ok, httpError, limiter }) {
  const getReunion = (id) => db.prepare(`SELECT r.*, pq.nombre AS parroquia, c.nombre AS ciudad FROM reuniones r
    JOIN parroquias pq ON pq.id = r.parroquia_id JOIN ciudades c ON c.id = pq.ciudad_id WHERE r.id = ?`).get(Number(id));
  const personaDeDispositivo = (req) => {
    const t = cookies(req)[DISP_COOKIE];
    return t ? db.prepare(`SELECT p.id, p.nombres, p.apodo FROM dispositivos d JOIN personas p ON p.id = d.persona_id WHERE d.token = ?`).get(t) : null;
  };
  const recordar = (req, res, personaId) => {
    let t = cookies(req)[DISP_COOKIE];
    if (!t || !db.prepare('SELECT 1 FROM dispositivos WHERE token = ?').get(t)) t = crypto.randomBytes(24).toString('base64url');
    db.prepare('INSERT INTO dispositivos (token, persona_id) VALUES (?, ?) ON CONFLICT(token) DO UPDATE SET persona_id = excluded.persona_id').run(t, personaId);
    const secure = req.secure ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${DISP_COOKIE}=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${400 * 86400}${secure}`);
    return t;
  };
  const estado = (rid, pid) => db.prepare('SELECT entrada, salida FROM asistencias WHERE reunion_id = ? AND persona_id = ?').get(rid, pid);
  const yaMarco = (r, pid) => { const e = estado(r.id, pid); return !!e && (r.momento === 'salida' ? !!e.salida : !!e.entrada); };
  const saludo = (p) => p.apodo || p.nombres.split(' ')[0];
  function reunionAbierta(rid) {
    const r = getReunion(rid);
    if (!r) throw httpError(404, 'Esta reunión no existe');
    if (!r.abierta) throw httpError(410, 'La asistencia de esta reunión ya se cerró');
    return r;
  }

  // Al escanear: cambia el código del QR (dura 30 s) por un pase de 15 minutos.
  app.get('/api/publico/reunion/:rid/:token', limiter, ok((req, res) => {
    const r = reunionAbierta(req.params.rid);
    if (!qrValido(r, req.params.token)) throw httpError(403, 'Este código ya cambió. Vuelve a escanear el QR que está en pantalla.');
    const p = personaDeDispositivo(req);
    res.json({
      pase: crearPase(r),
      reunion: { id: r.id, parroquia: r.parroquia, ciudad: r.ciudad, fecha: r.fecha, tema: r.tema, momento: r.momento },
      persona: p ? { nombre: saludo(p), yaMarco: yaMarco(r, p.id) } : null,
    });
  }));

  app.post('/api/publico/marcar', limiter, ok((req, res) => {
    const r = reunionAbierta(req.body?.reunion);
    if (!paseValido(r, req.body?.pase)) throw httpError(403, 'Se venció el tiempo. Vuelve a escanear el QR.');
    let p = req.body?.documento ? null : personaDeDispositivo(req);
    if (!p) {
      const doc = documento(req.body?.documento);
      if (!doc) throw httpError(400, 'Escribe tu número de documento');
      p = db.prepare(`SELECT p.id, p.nombres, p.apodo FROM personas p WHERE p.num_doc = ? AND ${MIEMBRO_SQL('p')}`).get(doc);
      if (!p) return res.json({ encontrado: false });
    }
    marcarAsistencia(db, r, p.id);
    recordar(req, res, p.id);
    const e = estado(r.id, p.id);
    res.json({ encontrado: true, nombre: saludo(p), momento: r.momento, sinEntrada: r.momento === 'salida' && !e.entrada });
  }));

  // Primera vez: deja sus datos; un coordinador lo aprueba y queda marcado.
  app.post('/api/publico/registro', limiter, ok((req, res) => {
    const r = reunionAbierta(req.body?.reunion);
    if (!paseValido(r, req.body?.pase)) throw httpError(403, 'Se venció el tiempo. Vuelve a escanear el QR.');
    const b = req.body || {};
    const nombres = nombrePropio(b.nombres);
    if (!nombres || !limpiar(b.apellidos)) throw httpError(400, 'Escribe tus nombres y apellidos');
    const enCola = db.prepare('SELECT COUNT(*) AS n FROM pendientes WHERE reunion_id = ?').get(r.id).n;
    if (enCola > 200) throw httpError(429, 'Hay demasiados registros pendientes. Avísale al coordinador.');
    let disp = cookies(req)[DISP_COOKIE];
    if (!disp) {
      disp = crypto.randomBytes(24).toString('base64url');
      const secure = req.secure ? '; Secure' : '';
      res.setHeader('Set-Cookie', `${DISP_COOKIE}=${disp}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${400 * 86400}${secure}`);
    }
    db.prepare(`INSERT INTO pendientes (reunion_id, nombres, apellidos, num_doc, celular, fecha_nac, retiro_texto, dispositivo, momento)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(r.id, nombres, nombrePropio(b.apellidos), documento(b.documento), telefono(b.celular),
      fecha(b.fecha_nac), limpiar(b.retiro_texto, 80), disp, r.momento);
    res.json({ ok: true });
  }));
}

export function rutasPrivadas(app, { db, ok, httpError, log, enAlcance, personaVisible }) {
  function reunionVisible(req, id) {
    const r = db.prepare(`SELECT r.*, pq.nombre AS parroquia, pq.ciudad_id, c.nombre AS ciudad FROM reuniones r
      JOIN parroquias pq ON pq.id = r.parroquia_id JOIN ciudades c ON c.id = pq.ciudad_id WHERE r.id = ?`).get(Number(id));
    if (!r || !enAlcance(req, r.parroquia_id)) throw httpError(404, 'Reunión no encontrada');
    return r;
  }
  const sinSecreto = ({ secreto, ...r }) => r;

  app.get('/api/parroquias/:id/reuniones', ok((req, res) => {
    const pid = Number(req.params.id);
    if (!enAlcance(req, pid)) throw httpError(404, 'Parroquia no encontrada');
    const ciclo = cicloDe(db, pid);
    const reuniones = db.prepare(`SELECT r.id, r.fecha, r.hora, r.tema, r.abierta, r.momento, r.doble,
        (SELECT COUNT(*) FROM asistencias a WHERE a.reunion_id = r.id AND ${COMPLETA()}) AS asistentes,
        (SELECT COUNT(*) FROM asistencias a WHERE a.reunion_id = r.id AND NOT ${COMPLETA()}) AS incompletas,
        (SELECT COUNT(*) FROM pendientes x WHERE x.reunion_id = r.id) AS pendientes
      FROM reuniones r WHERE r.parroquia_id = ? ORDER BY r.fecha DESC, r.id DESC LIMIT 60`).all(pid);
    res.json({ ciclo, reuniones });
  }));

  app.post('/api/parroquias/:id/reuniones', ok((req, res) => {
    const pid = Number(req.params.id);
    if (!enAlcance(req, pid)) throw httpError(403, 'No puedes crear reuniones en esta parroquia');
    const f = fecha(req.body?.fecha) || new Date().toISOString().slice(0, 10);
    const id = Number(db.prepare('INSERT INTO reuniones (parroquia_id, fecha, hora, tema, secreto) VALUES (?, ?, ?, ?, ?)')
      .run(pid, f, limpiar(req.body?.hora, 10), limpiar(req.body?.tema, 120), crypto.randomBytes(32).toString('hex')).lastInsertRowid);
    log(req, 'crear', 'reunion', id);
    res.json({ id });
  }));

  app.get('/api/reuniones/:id', ok((req, res) => {
    const r = reunionVisible(req, req.params.id);
    const presentes = db.prepare(`SELECT p.id, p.nombres, p.apellidos, p.apodo, a.metodo, a.hora, a.entrada, a.salida FROM asistencias a
      JOIN personas p ON p.id = a.persona_id WHERE a.reunion_id = ? ORDER BY COALESCE(a.salida, a.hora) DESC`).all(r.id);
    const pendientes = db.prepare('SELECT id, nombres, apellidos, num_doc, celular, fecha_nac, retiro_texto, creado FROM pendientes WHERE reunion_id = ? ORDER BY id').all(r.id);
    for (const pe of pendientes) {
      // Sugerencia: ¿ya existe alguien con ese documento o nombre?
      const ex = (pe.num_doc && db.prepare('SELECT id, nombres, apellidos FROM personas WHERE num_doc = ?').get(pe.num_doc))
        || db.prepare(`SELECT id, nombres, apellidos FROM personas WHERE lower(nombres) = lower(?) AND lower(apellidos) = lower(?)`).get(pe.nombres, pe.apellidos);
      pe.coincide = ex ? { id: ex.id, nombre: `${ex.nombres} ${ex.apellidos}` } : null;
    }
    res.json({ ...sinSecreto(r), presentes, pendientes });
  }));

  app.put('/api/reuniones/:id', ok((req, res) => {
    const r = reunionVisible(req, req.params.id);
    const b = req.body || {};
    db.prepare('UPDATE reuniones SET fecha = ?, hora = ?, tema = ?, abierta = ?, momento = ? WHERE id = ?').run(
      b.fecha !== undefined ? fecha(b.fecha) || r.fecha : r.fecha,
      b.hora !== undefined ? limpiar(b.hora, 10) : r.hora,
      b.tema !== undefined ? limpiar(b.tema, 120) : r.tema,
      b.abierta !== undefined ? (b.abierta ? 1 : 0) : r.abierta,
      ['entrada', 'salida'].includes(b.momento) ? b.momento : r.momento, r.id);
    log(req, 'editar', 'reunion', r.id);
    res.json({ ok: true });
  }));

  app.delete('/api/reuniones/:id', ok((req, res) => {
    const r = reunionVisible(req, req.params.id);
    db.prepare('DELETE FROM reuniones WHERE id = ?').run(r.id);
    log(req, 'borrar', 'reunion', r.id, r.fecha);
    res.json({ ok: true });
  }));

  app.get('/api/reuniones/:id/qr', ok(async (req, res) => {
    const r = reunionVisible(req, req.params.id);
    if (!r.abierta) throw httpError(410, 'La asistencia está cerrada. Ábrela para mostrar el QR.');
    const base = process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
    const url = `${base}/a/${r.id}/${tokenQr(r)}`;
    const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1F2937', light: '#FFFFFF' } });
    const resta = VENTANA_MS - (Date.now() % VENTANA_MS);
    const c = db.prepare('SELECT SUM(entrada) AS entradas, COUNT(salida) AS salidas FROM asistencias WHERE reunion_id = ?').get(r.id);
    res.json({ url, svg, cambiaEnMs: resta, momento: r.momento, asistentes: r.momento === 'salida' ? c.salidas : (c.entradas || 0) });
  }));

  // Lista de respaldo: miembros de la parroquia y quienes han venido a sus reuniones, con su asistencia del ciclo.
  app.get('/api/reuniones/:id/lista', ok((req, res) => {
    const r = reunionVisible(req, req.params.id);
    const ciclo = cicloDe(db, r.parroquia_id);
    const q = limpiar(req.query.q, 60);
    const args = [r.id, r.parroquia_id, ciclo.desde, r.parroquia_id, r.parroquia_id];
    let extra = '';
    if (q) {
      for (const w of q.split(' ')) { extra += ` AND (p.nombres || ' ' || p.apellidos || ' ' || p.apodo || ' ' || COALESCE(p.num_doc, '')) LIKE ?`; args.push(`%${w}%`); }
    }
    const filas = db.prepare(`SELECT p.id, p.nombres, p.apellidos, p.apodo,
        (SELECT a.entrada FROM asistencias a WHERE a.reunion_id = ?1 AND a.persona_id = p.id) AS entrada,
        (SELECT a.salida IS NOT NULL FROM asistencias a WHERE a.reunion_id = ?1 AND a.persona_id = p.id) AS salida,
        (SELECT COUNT(*) FROM asistencias a JOIN reuniones rr ON rr.id = a.reunion_id
          WHERE a.persona_id = p.id AND rr.parroquia_id = ? AND rr.fecha >= ? AND ${COMPLETA('a', 'rr')}) AS ciclo
      FROM personas p
      WHERE ${MIEMBRO_SQL('p')} AND (p.parroquia_id = ? OR EXISTS (SELECT 1 FROM asistencias a2 JOIN reuniones r2 ON r2.id = a2.reunion_id
        WHERE a2.persona_id = p.id AND r2.parroquia_id = ?))${extra}
      ORDER BY ciclo DESC, p.nombres, p.apellidos LIMIT 400`).all(...args);
    res.json(filas);
  }));

  app.post('/api/reuniones/:id/asistencias', ok((req, res) => {
    const r = reunionVisible(req, req.params.id);
    const p = personaVisible(req, Number(req.body?.persona_id));
    if (!p) throw httpError(404, 'Persona no encontrada');
    // Por la lista se marca la entrada, la salida o ambas; sin momento, el momento actual de la reunión.
    const m = req.body?.momento;
    if (m === 'ambas') { marcarAsistencia(db, r, p.id, 'manual', 'entrada'); marcarAsistencia(db, r, p.id, 'manual', 'salida'); }
    else marcarAsistencia(db, r, p.id, 'manual', m === 'entrada' || m === 'salida' ? m : r.momento);
    res.json({ ok: true });
  }));

  app.delete('/api/reuniones/:id/asistencias/:pid', ok((req, res) => {
    const r = reunionVisible(req, req.params.id);
    const pid = Number(req.params.pid);
    const m = req.query.momento;
    if (m === 'entrada') db.prepare('UPDATE asistencias SET entrada = 0 WHERE reunion_id = ? AND persona_id = ?').run(r.id, pid);
    else if (m === 'salida') db.prepare('UPDATE asistencias SET salida = NULL WHERE reunion_id = ? AND persona_id = ?').run(r.id, pid);
    // Sin ninguna marca, se borra la fila.
    db.prepare(`DELETE FROM asistencias WHERE reunion_id = ? AND persona_id = ? AND (?3 = '' OR (entrada = 0 AND salida IS NULL))`).run(r.id, pid, m === 'entrada' || m === 'salida' ? m : '');
    res.json({ ok: true });
  }));

  // Aprobar a alguien de primera vez: se une a una ficha existente o se crea una nueva, y queda marcado.
  app.post('/api/pendientes/:id/aprobar', ok((req, res) => {
    const pe = db.prepare('SELECT * FROM pendientes WHERE id = ?').get(Number(req.params.id));
    if (!pe) throw httpError(404, 'Registro no encontrado');
    const r = reunionVisible(req, pe.reunion_id);
    const personaId = tx(db, () => {
      let pid = Number(req.body?.persona_id) || null;
      if (pid) {
        if (!personaVisible(req, pid)) throw httpError(404, 'Persona no encontrada');
        db.prepare(`UPDATE personas SET miembro_desde = CASE WHEN miembro_desde = '' THEN ? ELSE miembro_desde END,
          celular = CASE WHEN celular = '' THEN ? ELSE celular END WHERE id = ?`).run(pe.retiro_texto || 'Registrado en reunión', pe.celular, pid);
      } else {
        if (pe.num_doc && db.prepare('SELECT 1 FROM personas WHERE num_doc = ?').get(pe.num_doc)) {
          throw httpError(409, 'Ya existe una persona con ese documento: escoge "Es la misma persona".');
        }
        pid = Number(db.prepare(`INSERT INTO personas (nombres, apellidos, num_doc, celular, fecha_nac, parroquia_id, miembro_desde)
          VALUES (?, ?, ?, ?, ?, ?, ?)`).run(pe.nombres, pe.apellidos, pe.num_doc || null, pe.celular, pe.fecha_nac, r.parroquia_id,
          pe.retiro_texto || 'Registrado en reunión').lastInsertRowid);
      }
      marcarAsistencia(db, r, pid, 'qr', pe.momento);
      if (pe.dispositivo) {
        db.prepare('INSERT INTO dispositivos (token, persona_id) VALUES (?, ?) ON CONFLICT(token) DO UPDATE SET persona_id = excluded.persona_id').run(pe.dispositivo, pid);
      }
      db.prepare('DELETE FROM pendientes WHERE id = ?').run(pe.id);
      return pid;
    });
    log(req, 'aprobar', 'pendiente', pe.id, { persona: personaId });
    res.json({ persona_id: personaId });
  }));

  app.delete('/api/pendientes/:id', ok((req, res) => {
    const pe = db.prepare('SELECT * FROM pendientes WHERE id = ?').get(Number(req.params.id));
    if (!pe) throw httpError(404, 'Registro no encontrado');
    reunionVisible(req, pe.reunion_id);
    db.prepare('DELETE FROM pendientes WHERE id = ?').run(pe.id);
    res.json({ ok: true });
  }));

  // Asistencia del ciclo actual (de retiro a retiro) para toda la parroquia.
  app.get('/api/parroquias/:id/ciclo', ok((req, res) => {
    const pid = Number(req.params.id);
    if (!enAlcance(req, pid)) throw httpError(404, 'Parroquia no encontrada');
    const ciclo = cicloDe(db, pid);
    const total = db.prepare('SELECT COUNT(*) AS n FROM reuniones WHERE parroquia_id = ? AND fecha >= ?').get(pid, ciclo.desde).n;
    const personas = db.prepare(`SELECT p.id, p.nombres, p.apellidos, p.apodo, SUM(${COMPLETA()}) AS asistencias,
        SUM(NOT ${COMPLETA()}) AS incompletas, MAX(CASE WHEN ${COMPLETA()} THEN r.fecha END) AS ultima
      FROM asistencias a JOIN reuniones r ON r.id = a.reunion_id JOIN personas p ON p.id = a.persona_id
      WHERE r.parroquia_id = ? AND r.fecha >= ? GROUP BY p.id ORDER BY asistencias DESC, p.nombres`).all(pid, ciclo.desde);
    res.json({ ...ciclo, total, personas });
  }));

  // Asistencia de una persona (para su ficha).
  app.get('/api/personas/:id/asistencia', ok((req, res) => {
    const p = personaVisible(req, Number(req.params.id));
    if (!p) throw httpError(404, 'Persona no encontrada');
    res.json(db.prepare(`SELECT r.id, r.fecha, r.tema, pq.nombre AS parroquia, a.metodo, a.entrada, a.salida IS NOT NULL AS salida,
        ${COMPLETA()} AS completa FROM asistencias a
      JOIN reuniones r ON r.id = a.reunion_id JOIN parroquias pq ON pq.id = r.parroquia_id
      WHERE a.persona_id = ? ORDER BY r.fecha DESC LIMIT 100`).all(p.id));
  }));
}
