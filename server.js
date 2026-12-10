// App de PATAH: retiros y asistencia a reuniones, organizada por ciudad y parroquia.
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { openDb, tx, DEFAULT_CONFIG } from './src/db.js';
import { createAuth, hashPassword, verifyPassword, loginLimiter } from './src/auth.js';
import { leerExcel, vistaPrevia, confirmarImportacion } from './src/importar.js';
import { rutasPagos, recalcularEstados } from './src/pagos.js';
import { rutasInscripcion } from './src/inscripcion.js';
import { rutasLogistica } from './src/logistica.js';
import { rutasPrograma } from './src/programa.js';
import { rutasCargar } from './src/cargar.js';
import { rutasPublicas, rutasPrivadas, MIEMBRO_SQL as miembroSql } from './src/reuniones.js';
import { limpiar, nombrePropio, telefono, documento, tipoDocumento, fecha } from './src/normalizar.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_URL = process.env.PUBLIC_URL || '';

export function createApp({ dbFile = path.join(DATA_DIR, 'patah.db') } = {}) {
  const db = openDb(dbFile);
  const auth = createAuth(db, { secureCookies: PUBLIC_URL.startsWith('https') });
  const app = express();
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });
  app.use('/api', express.json({ limit: '1mb' }));
  app.use('/api', auth.attachUser);

  const ok = (fn) => (req, res) => {
    try {
      const out = fn(req, res);
      if (out instanceof Promise) out.catch((e) => fail(res, e));
    } catch (e) { fail(res, e); }
  };
  function fail(res, e) {
    if (e.status) return res.status(e.status).json({ error: e.message, ...(e.extra || {}) });
    if (String(e.message).includes('un_solo_caminante_confirmado') || /UNIQUE constraint failed: participaciones\.persona_id$/.test(String(e.message))) {
      return res.status(409).json({ error: 'Esta persona ya está confirmada como caminante en otro retiro. Nadie puede ser caminante dos veces.' });
    }
    if (String(e.message).includes('personas.num_doc')) {
      return res.status(409).json({ error: 'Ya existe una persona con ese número de documento.' });
    }
    console.error(e);
    res.status(500).json({ error: 'Error inesperado del servidor' });
  }
  const httpError = (status, message) => Object.assign(new Error(message), { status });
  const log = (req, accion, entidad, id, detalle = '') =>
    db.prepare('INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle) VALUES (?, ?, ?, ?, ?)')
      .run(req.user?.id ?? null, accion, entidad, id ?? null, typeof detalle === 'string' ? detalle : JSON.stringify(detalle));

  // ---------- Permisos ----------
  const enAlcance = (req, parroquiaId) => req.scope === null || req.scope.includes(Number(parroquiaId));
  const puedeCiudad = (req, ciudadId) => req.user.rol === 'admin' || (req.user.rol === 'ciudad' && req.user.ciudad_id === Number(ciudadId));
  // Condición SQL: personas de mis parroquias o que participaron en retiros de mis parroquias.
  function filtroPersonas(req, alias = 'p') {
    if (req.scope === null) return { sql: '1=1', args: [] };
    const marks = req.scope.map(() => '?').join(',') || 'NULL';
    return {
      sql: `(${alias}.parroquia_id IN (${marks}) OR EXISTS (SELECT 1 FROM participaciones x JOIN retiros xr ON xr.id = x.retiro_id
             WHERE x.persona_id = ${alias}.id AND xr.parroquia_id IN (${marks})))`,
      args: [...req.scope, ...req.scope],
    };
  }
  function personaVisible(req, id) {
    const f = filtroPersonas(req);
    return db.prepare(`SELECT p.* FROM personas p WHERE p.id = ? AND ${f.sql}`).get(id, ...f.args);
  }
  function retiroVisible(req, id) {
    const r = db.prepare(`SELECT r.*, c.nombre AS ciudad, c.moneda, pq.nombre AS parroquia FROM retiros r
      JOIN ciudades c ON c.id = r.ciudad_id JOIN parroquias pq ON pq.id = r.parroquia_id WHERE r.id = ?`).get(id);
    if (!r || !enAlcance(req, r.parroquia_id)) throw httpError(404, 'Retiro no encontrado');
    return { ...r, config: JSON.parse(r.config) };
  }

  // ---------- Sesión ----------
  const hayUsuarios = () => db.prepare('SELECT COUNT(*) AS n FROM usuarios').get().n > 0;

  app.get('/api/estado', ok((req, res) => {
    res.json({ usuario: req.user || null, necesitaConfiguracion: !hayUsuarios() });
  }));

  app.post('/api/configuracion-inicial', loginLimiter(), ok((req, res) => {
    if (hayUsuarios()) throw httpError(409, 'La app ya está configurada');
    const { nombre, email, password } = req.body || {};
    validarUsuario({ nombre, email, password, rol: 'admin' });
    const id = Number(db.prepare(`INSERT INTO usuarios (nombre, email, pass_hash, rol) VALUES (?, ?, ?, 'admin')`)
      .run(limpiar(nombre, 80), limpiar(email, 120).toLowerCase(), hashPassword(password)).lastInsertRowid);
    auth.startSession(res, id);
    res.json({ ok: true });
  }));

  app.post('/api/ingresar', loginLimiter(), ok((req, res) => {
    const { email, password } = req.body || {};
    const u = db.prepare('SELECT * FROM usuarios WHERE email = ? AND activo = 1').get(limpiar(email, 120));
    if (!u || !verifyPassword(password || '', u.pass_hash)) throw httpError(401, 'Correo o contraseña incorrectos');
    auth.startSession(res, u.id);
    res.json({ ok: true });
  }));

  app.post('/api/salir', ok((req, res) => { auth.endSession(req, res); res.json({ ok: true }); }));

  rutasPublicas(app, { db, ok, httpError, limiter: loginLimiter({ max: 900, windowMs: 10 * 60 * 1000 }) });
  rutasInscripcion(app, { db, ok, httpError, limiter: loginLimiter({ max: 300, windowMs: 10 * 60 * 1000 }) });

  app.use('/api', (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Debes iniciar sesión' })));

  // ---------- Ciudades y parroquias ----------
  app.get('/api/ciudades', ok((req, res) => {
    const ciudades = db.prepare('SELECT * FROM ciudades ORDER BY nombre').all();
    const parroquias = db.prepare(`SELECT pq.*,
        (SELECT COUNT(*) FROM personas p WHERE p.parroquia_id = pq.id) AS personas,
        (SELECT COUNT(*) FROM retiros r WHERE r.parroquia_id = pq.id) AS retiros
      FROM parroquias pq ORDER BY pq.nombre`).all();
    const out = ciudades
      .map((c) => ({
        ...c,
        config: { ...DEFAULT_CONFIG, ...JSON.parse(c.config) },
        editable: puedeCiudad(req, c.id),
        parroquias: parroquias.filter((p) => p.ciudad_id === c.id && enAlcance(req, p.id)),
      }))
      .filter((c) => c.parroquias.length || req.user.rol === 'admin');
    res.json(out);
  }));

  app.post('/api/ciudades', auth.requireAdmin, ok((req, res) => {
    const nombre = nombrePropio(req.body?.nombre);
    if (!nombre) throw httpError(400, 'Escribe el nombre de la ciudad');
    const moneda = limpiar(req.body?.moneda || 'COP', 3).toUpperCase();
    const id = Number(db.prepare('INSERT INTO ciudades (nombre, moneda, config) VALUES (?, ?, ?)')
      .run(nombre, moneda, JSON.stringify(DEFAULT_CONFIG)).lastInsertRowid);
    log(req, 'crear', 'ciudad', id, nombre);
    res.json({ id });
  }));

  app.put('/api/ciudades/:id', ok((req, res) => {
    const id = Number(req.params.id);
    if (!puedeCiudad(req, id)) throw httpError(403, 'No puedes editar esta ciudad');
    const c = db.prepare('SELECT * FROM ciudades WHERE id = ?').get(id);
    if (!c) throw httpError(404, 'Ciudad no encontrada');
    const b = req.body || {};
    const nombre = b.nombre !== undefined && req.user.rol === 'admin' ? nombrePropio(b.nombre) : c.nombre;
    const moneda = b.moneda !== undefined ? limpiar(b.moneda, 3).toUpperCase() : c.moneda;
    const config = b.config !== undefined ? limpiarConfig(b.config) : JSON.parse(c.config);
    db.prepare('UPDATE ciudades SET nombre = ?, moneda = ?, config = ? WHERE id = ?').run(nombre, moneda, JSON.stringify(config), id);
    log(req, 'editar', 'ciudad', id);
    res.json({ ok: true });
  }));

  app.post('/api/ciudades/:id/parroquias', ok((req, res) => {
    const ciudadId = Number(req.params.id);
    if (!puedeCiudad(req, ciudadId)) throw httpError(403, 'No puedes agregar parroquias aquí');
    const nombre = limpiar(req.body?.nombre, 80);
    if (!nombre) throw httpError(400, 'Escribe el nombre de la parroquia');
    const id = Number(db.prepare('INSERT INTO parroquias (ciudad_id, nombre) VALUES (?, ?)').run(ciudadId, nombre).lastInsertRowid);
    log(req, 'crear', 'parroquia', id, nombre);
    res.json({ id });
  }));

  app.put('/api/parroquias/:id', ok((req, res) => {
    const p = db.prepare('SELECT * FROM parroquias WHERE id = ?').get(Number(req.params.id));
    if (!p || !puedeCiudad(req, p.ciudad_id)) throw httpError(403, 'No puedes editar esta parroquia');
    const nombre = limpiar(req.body?.nombre, 80);
    if (!nombre) throw httpError(400, 'Escribe el nombre de la parroquia');
    db.prepare('UPDATE parroquias SET nombre = ? WHERE id = ?').run(nombre, p.id);
    log(req, 'editar', 'parroquia', p.id, nombre);
    res.json({ ok: true });
  }));

  app.get('/api/parroquias/:id', ok((req, res) => {
    const id = Number(req.params.id);
    if (!enAlcance(req, id)) throw httpError(404, 'Parroquia no encontrada');
    const p = db.prepare(`SELECT pq.*, c.nombre AS ciudad, c.moneda FROM parroquias pq JOIN ciudades c ON c.id = pq.ciudad_id WHERE pq.id = ?`).get(id);
    if (!p) throw httpError(404, 'Parroquia no encontrada');
    const retiros = db.prepare(`SELECT r.*,
        (SELECT COUNT(*) FROM participaciones pa WHERE pa.retiro_id = r.id AND pa.rol = 'caminante') AS caminantes,
        (SELECT COUNT(*) FROM participaciones pa WHERE pa.retiro_id = r.id AND pa.rol = 'servidor') AS servidores
      FROM retiros r WHERE r.parroquia_id = ? ORDER BY r.numero DESC`).all(id);
    const personas = db.prepare('SELECT COUNT(*) AS n FROM personas WHERE parroquia_id = ?').get(id).n;
    res.json({ ...p, retiros, personas, editable: puedeCiudad(req, p.ciudad_id) });
  }));

  // ---------- Personas ----------
  const MIEMBRO_SQL = miembroSql('p');

  app.get('/api/personas', ok((req, res) => {
    const f = filtroPersonas(req);
    const where = [f.sql];
    const args = [...f.args];
    const q = limpiar(req.query.q, 80);
    if (q) {
      for (const w of q.split(' ')) {
        where.push(`(p.nombres || ' ' || p.apellidos || ' ' || p.apodo || ' ' || COALESCE(p.num_doc,'') || ' ' || p.celular) LIKE ?`);
        args.push(`%${w}%`);
      }
    }
    if (req.query.parroquia) { where.push('p.parroquia_id = ?'); args.push(Number(req.query.parroquia)); }
    if (req.query.miembro === '1') where.push(MIEMBRO_SQL);
    if (req.query.retiro) {
      where.push('EXISTS (SELECT 1 FROM participaciones z WHERE z.persona_id = p.id AND z.retiro_id = ?)');
      args.push(Number(req.query.retiro));
    }
    const limit = Math.min(Number(req.query.limit) || 200, 500);
    const rows = db.prepare(`SELECT p.id, p.nombres, p.apellidos, p.apodo, p.sexo, p.fecha_nac, p.celular, p.parroquia_id,
        pq.nombre AS parroquia, ${MIEMBRO_SQL} AS miembro,
        (SELECT r.numero || ' ' || c.nombre FROM participaciones pa JOIN retiros r ON r.id = pa.retiro_id JOIN ciudades c ON c.id = r.ciudad_id
          WHERE pa.persona_id = p.id AND pa.rol = 'caminante' AND pa.estado = 'confirmado') AS retiro_caminante
      FROM personas p LEFT JOIN parroquias pq ON pq.id = p.parroquia_id
      WHERE ${where.join(' AND ')} ORDER BY p.nombres, p.apellidos LIMIT ?`).all(...args, limit);
    res.json(rows);
  }));

  app.get('/api/personas/:id', ok((req, res) => {
    const p = personaVisible(req, Number(req.params.id));
    if (!p) throw httpError(404, 'Persona no encontrada');
    const contactos = db.prepare('SELECT nombre, celular, parentesco FROM contactos WHERE persona_id = ? ORDER BY orden').all(p.id);
    const historial = db.prepare(`SELECT pa.id, pa.rol, pa.estado, pa.sorpresa, pa.datos, r.id AS retiro_id, r.numero, r.estado AS estado_retiro,
        r.fecha_inicio, c.nombre AS ciudad, pq.nombre AS parroquia
      FROM participaciones pa JOIN retiros r ON r.id = pa.retiro_id JOIN ciudades c ON c.id = r.ciudad_id
      JOIN parroquias pq ON pq.id = r.parroquia_id WHERE pa.persona_id = ? ORDER BY r.fecha_inicio DESC, r.id DESC`).all(p.id);
    for (const h of historial) {
      const d = JSON.parse(h.datos || '{}');
      h.datosEnviados = d.datosEnviados || null;
      h.enLinea = d.inscripcionEnLinea || null;
      h.mensaje = d.mensaje || null;
      delete h.datos;
    }
    res.json({ ...p, contactos, historial });
  }));

  function leerPersona(b) {
    const p = {
      nombres: nombrePropio(b.nombres),
      apellidos: nombrePropio(b.apellidos),
      apodo: limpiar(b.apodo, 60),
      sexo: ['F', 'M'].includes(b.sexo) ? b.sexo : '',
      fecha_nac: fecha(b.fecha_nac),
      celular: telefono(b.celular),
      celular_propio: b.celular_propio === false || b.celular_propio === 0 ? 0 : 1,
      correo: limpiar(b.correo, 120).toLowerCase(),
      direccion: limpiar(b.direccion, 200),
      ciudad_residencia: nombrePropio(b.ciudad_residencia),
      tipo_doc: tipoDocumento(b.tipo_doc),
      num_doc: documento(b.num_doc) || null,
      talla: limpiar(b.talla, 10).toUpperCase(),
      alergias: limpiar(b.alergias, 300),
      medicamentos: limpiar(b.medicamentos, 300),
      padres_separados: b.padres_separados === null || b.padres_separados === undefined || b.padres_separados === '' ? null : (b.padres_separados ? 1 : 0),
      parroquia_id: b.parroquia_id ? Number(b.parroquia_id) : null,
      notas: limpiar(b.notas, 1000),
      miembro_desde: limpiar(b.miembro_desde, 80),
    };
    if (!p.nombres) throw httpError(400, 'El nombre es obligatorio');
    const contactos = (Array.isArray(b.contactos) ? b.contactos : []).slice(0, 5)
      .map((c) => ({ nombre: nombrePropio(c.nombre), celular: telefono(c.celular), parentesco: nombrePropio(c.parentesco) }))
      .filter((c) => c.nombre || c.celular);
    return { p, contactos };
  }

  function guardarContactos(id, contactos) {
    db.prepare('DELETE FROM contactos WHERE persona_id = ?').run(id);
    const ins = db.prepare('INSERT INTO contactos (persona_id, nombre, celular, parentesco, orden) VALUES (?, ?, ?, ?, ?)');
    contactos.forEach((c, i) => ins.run(id, c.nombre, c.celular, c.parentesco, i));
  }

  function revisarDocumento(req, numDoc, idActual = null) {
    if (!numDoc) return;
    const otro = db.prepare(`SELECT p.id, c.nombre AS ciudad FROM personas p LEFT JOIN parroquias pq ON pq.id = p.parroquia_id
      LEFT JOIN ciudades c ON c.id = pq.ciudad_id WHERE p.num_doc = ? AND p.id IS NOT ?`).get(numDoc, idActual);
    if (!otro) return;
    const visible = personaVisible(req, otro.id);
    throw Object.assign(httpError(409, visible
      ? 'Ya existe una persona con ese documento.'
      : `Ya existe una persona con ese documento${otro.ciudad ? ` en ${otro.ciudad}` : ''}. Pide a un coordinador de esa ciudad que la vincule.`),
    { extra: visible ? { personaId: otro.id } : {} });
  }

  app.post('/api/personas', ok((req, res) => {
    const { p, contactos } = leerPersona(req.body || {});
    if (p.parroquia_id && !enAlcance(req, p.parroquia_id)) throw httpError(403, 'No puedes asignar esa parroquia');
    if (!p.parroquia_id && req.scope?.length === 1) p.parroquia_id = req.scope[0];
    revisarDocumento(req, p.num_doc);
    const cols = Object.keys(p);
    const id = tx(db, () => {
      const nid = Number(db.prepare(`INSERT INTO personas (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .run(...cols.map((k) => p[k])).lastInsertRowid);
      guardarContactos(nid, contactos);
      return nid;
    });
    log(req, 'crear', 'persona', id);
    res.json({ id });
  }));

  app.put('/api/personas/:id', ok((req, res) => {
    const actual = personaVisible(req, Number(req.params.id));
    if (!actual) throw httpError(404, 'Persona no encontrada');
    const { p, contactos } = leerPersona(req.body || {});
    if (p.parroquia_id && p.parroquia_id !== actual.parroquia_id && !enAlcance(req, p.parroquia_id)) {
      throw httpError(403, 'No puedes asignar esa parroquia');
    }
    revisarDocumento(req, p.num_doc, actual.id);
    const cols = Object.keys(p);
    tx(db, () => {
      db.prepare(`UPDATE personas SET ${cols.map((k) => `${k} = ?`).join(', ')}, actualizado = datetime('now') WHERE id = ?`)
        .run(...cols.map((k) => p[k]), actual.id);
      guardarContactos(actual.id, contactos);
    });
    log(req, 'editar', 'persona', actual.id);
    res.json({ ok: true });
  }));

  // ---------- Retiros ----------
  app.post('/api/retiros', ok((req, res) => {
    const b = req.body || {};
    const pq = db.prepare('SELECT * FROM parroquias WHERE id = ?').get(Number(b.parroquia_id));
    if (!pq || !enAlcance(req, pq.id)) throw httpError(403, 'No puedes crear retiros en esa parroquia');
    const ciudad = db.prepare('SELECT * FROM ciudades WHERE id = ?').get(pq.ciudad_id);
    const siguiente = db.prepare('SELECT COALESCE(MAX(numero), 0) + 1 AS n FROM retiros WHERE ciudad_id = ?').get(ciudad.id).n;
    const numero = Number(b.numero) || siguiente;
    if (db.prepare('SELECT 1 FROM retiros WHERE ciudad_id = ? AND numero = ?').get(ciudad.id, numero)) {
      throw httpError(409, `Ya existe el retiro ${numero} en ${ciudad.nombre}`);
    }
    const id = Number(db.prepare(`INSERT INTO retiros (ciudad_id, parroquia_id, numero, fecha_inicio, fecha_fin, lugar, estado, config, codigo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(ciudad.id, pq.id, numero, fecha(b.fecha_inicio), fecha(b.fecha_fin),
      limpiar(b.lugar, 120), b.estado === 'realizado' ? 'realizado' : 'preparacion',
      JSON.stringify({ ...DEFAULT_CONFIG, ...JSON.parse(ciudad.config), moneda: ciudad.moneda }), crypto.randomBytes(9).toString('base64url')).lastInsertRowid);
    log(req, 'crear', 'retiro', id, `${numero} ${ciudad.nombre}`);
    res.json({ id });
  }));

  app.get('/api/retiros/:id', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const participantes = db.prepare(`SELECT pa.id, pa.rol, pa.estado, pa.sorpresa, p.id AS persona_id, p.nombres, p.apellidos,
        p.apodo, p.sexo, p.fecha_nac, p.celular, p.talla, pq.nombre AS parroquia
      FROM participaciones pa JOIN personas p ON p.id = pa.persona_id LEFT JOIN parroquias pq ON pq.id = p.parroquia_id
      WHERE pa.retiro_id = ? ORDER BY pa.rol, p.nombres, p.apellidos`).all(r.id);
    const pagado = new Map(db.prepare(`SELECT persona_id, SUM(valor) AS v FROM pagos WHERE retiro_id = ? AND concepto = 'retiro' GROUP BY persona_id`)
      .all(r.id).map((x) => [x.persona_id, x.v]));
    const datos = new Map(db.prepare('SELECT id, datos FROM participaciones WHERE retiro_id = ?').all(r.id).map((x) => [x.id, JSON.parse(x.datos)]));
    for (const x of participantes) {
      x.abonado = pagado.get(x.persona_id) || 0;
      x.enLinea = !!datos.get(x.id)?.inscripcionEnLinea;
      x.datosNuevos = !!datos.get(x.id)?.datosEnviados;
    }
    res.json({ ...r, participantes });
  }));

  app.put('/api/retiros/:id', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const b = req.body || {};
    const numero = Number(b.numero) || r.numero;
    if (numero !== r.numero && db.prepare('SELECT 1 FROM retiros WHERE ciudad_id = ? AND numero = ?').get(r.ciudad_id, numero)) {
      throw httpError(409, `Ya existe el retiro ${numero} en ${r.ciudad}`);
    }
    db.prepare('UPDATE retiros SET numero = ?, fecha_inicio = ?, fecha_fin = ?, lugar = ?, estado = ?, config = ?, inscripciones = ?, pedidos_abiertos = ? WHERE id = ?').run(
      numero, b.fecha_inicio !== undefined ? fecha(b.fecha_inicio) : r.fecha_inicio,
      b.fecha_fin !== undefined ? fecha(b.fecha_fin) : r.fecha_fin,
      b.lugar !== undefined ? limpiar(b.lugar, 120) : r.lugar,
      b.estado === 'realizado' || b.estado === 'preparacion' ? b.estado : r.estado,
      JSON.stringify(b.config !== undefined ? { ...limpiarConfig(b.config), moneda: limpiar(b.config.moneda || r.config.moneda, 3).toUpperCase() } : r.config),
      b.inscripciones !== undefined ? (b.inscripciones ? 1 : 0) : r.inscripciones,
      b.pedidos_abiertos !== undefined ? (b.pedidos_abiertos ? 1 : 0) : r.pedidos_abiertos,
      r.id);
    // Si cambió el valor del retiro, se recalcula quién ya pagó todo.
    recalcularEstados(db, retiroVisible(req, r.id));
    log(req, 'editar', 'retiro', r.id);
    res.json({ ok: true });
  }));

  app.post('/api/retiros/:id/participantes', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const rol = req.body?.rol === 'servidor' ? 'servidor' : 'caminante';
    const persona = personaVisible(req, Number(req.body?.persona_id));
    if (!persona) throw httpError(404, 'Persona no encontrada');
    if (rol === 'caminante') {
      const previo = db.prepare(`SELECT r.numero, c.nombre AS ciudad FROM participaciones pa JOIN retiros r ON r.id = pa.retiro_id
        JOIN ciudades c ON c.id = r.ciudad_id WHERE pa.persona_id = ? AND pa.rol = 'caminante' AND pa.estado = 'confirmado'`).get(persona.id);
      if (previo) throw httpError(409, `Ya fue caminante en el retiro ${previo.numero} de ${previo.ciudad}. Nadie puede ser caminante dos veces.`);
    }
    const id = Number(db.prepare(`INSERT INTO participaciones (persona_id, retiro_id, rol, estado, sorpresa) VALUES (?, ?, ?, 'inscrito', ?)`)
      .run(persona.id, r.id, rol, req.body?.sorpresa ? 1 : 0).lastInsertRowid);
    log(req, 'inscribir', 'retiro', r.id, { persona: persona.id, rol });
    res.json({ id });
  }));

  function participacionVisible(req, id) {
    const pa = db.prepare('SELECT * FROM participaciones WHERE id = ?').get(id);
    if (!pa) throw httpError(404, 'Inscripción no encontrada');
    retiroVisible(req, pa.retiro_id);
    return pa;
  }

  app.put('/api/participaciones/:id', ok((req, res) => {
    const pa = participacionVisible(req, Number(req.params.id));
    const b = req.body || {};
    let estado = ['inscrito', 'confirmado', 'retirado'].includes(b.estado) ? b.estado : pa.estado;
    if ((b.rol || pa.rol) === 'caminante' && estado === 'confirmado' && pa.estado !== 'confirmado') {
      throw httpError(400, 'Un caminante pasa solo a "Pagó todo" cuando se registran sus pagos completos. Registra el pago en la pestaña Pagos.');
    }
    if ((b.rol || pa.rol) === 'caminante' && estado === 'inscrito' && pa.estado === 'confirmado') estado = 'confirmado';
    const rol = ['caminante', 'servidor'].includes(b.rol) ? b.rol : pa.rol;
    const sorpresa = b.sorpresa === undefined ? pa.sorpresa : (b.sorpresa ? 1 : 0);
    db.prepare('UPDATE participaciones SET estado = ?, rol = ?, sorpresa = ? WHERE id = ?').run(estado, rol, sorpresa, pa.id);
    if (estado === 'retirado' || rol !== pa.rol) {
      db.prepare('UPDATE participaciones SET mesa = NULL, soporte = 0, habitacion_id = NULL WHERE id = ?').run(pa.id);
      db.prepare('DELETE FROM funcion_personas WHERE participacion_id = ?').run(pa.id);
      db.prepare('DELETE FROM programa_personas WHERE participacion_id = ?').run(pa.id);
    }
    if (rol === 'caminante' && estado !== 'retirado') recalcularEstados(db, retiroVisible(req, pa.retiro_id), pa.persona_id);
    log(req, 'editar', 'participacion', pa.id);
    res.json({ ok: true });
  }));

  app.delete('/api/participaciones/:id', ok((req, res) => {
    const pa = participacionVisible(req, Number(req.params.id));
    db.prepare('DELETE FROM participaciones WHERE id = ?').run(pa.id);
    log(req, 'quitar', 'participacion', pa.id, { persona: pa.persona_id, retiro: pa.retiro_id });
    res.json({ ok: true });
  }));

  // ---------- Importar Excel de Google Forms ----------
  const previas = new Map(); // token -> { retiroId, usuarioId, filas, expira }
  app.post('/api/importar/vista-previa', express.raw({ type: () => true, limit: '15mb' }), ok(async (req, res) => {
    const r = retiroVisible(req, Number(req.query.retiro));
    if (!req.body?.length) throw httpError(400, 'Sube un archivo de Excel (.xlsx)');
    let excel;
    try { excel = await leerExcel(req.body); } catch { throw httpError(400, 'No pude leer el archivo. Debe ser un Excel (.xlsx) descargado del formulario.'); }
    const tipo = ['caminantes', 'servidores'].includes(req.query.tipo) ? req.query.tipo : undefined;
    let vp;
    try { vp = vistaPrevia(db, excel, r, tipo); } catch (e) { throw httpError(400, e.message); }
    const token = crypto.randomBytes(16).toString('hex');
    for (const [k, v] of previas) if (v.expira < Date.now()) previas.delete(k);
    previas.set(token, { retiroId: r.id, usuarioId: req.user.id, filas: vp.filas, expira: Date.now() + 30 * 60 * 1000 });
    res.json({ token, ...vp });
  }));

  app.post('/api/importar/confirmar', ok((req, res) => {
    const prev = previas.get(String(req.body?.token));
    if (!prev || prev.usuarioId !== req.user.id || prev.expira < Date.now()) throw httpError(410, 'La vista previa venció. Sube el archivo otra vez.');
    const r = retiroVisible(req, prev.retiroId);
    const excluir = new Set((req.body?.excluir || []).map(Number));
    const out = confirmarImportacion(db, r, prev.filas.filter((f) => !excluir.has(f.fila)), req.user.id);
    previas.delete(String(req.body.token));
    res.json(out);
  }));

  // ---------- Coordinadores ----------
  function validarUsuario({ nombre, email, password, rol, ciudad_id, parroquia_id }, nuevo = true) {
    if (!limpiar(nombre, 80)) throw httpError(400, 'Escribe el nombre');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(limpiar(email, 120))) throw httpError(400, 'Correo inválido');
    if ((nuevo || password) && String(password || '').length < 8) throw httpError(400, 'La contraseña debe tener al menos 8 caracteres');
    if (!['admin', 'ciudad', 'parroquia'].includes(rol)) throw httpError(400, 'Rol inválido');
    if (rol === 'ciudad' && !db.prepare('SELECT 1 FROM ciudades WHERE id = ?').get(Number(ciudad_id))) throw httpError(400, 'Escoge la ciudad');
    if (rol === 'parroquia' && !db.prepare('SELECT 1 FROM parroquias WHERE id = ?').get(Number(parroquia_id))) throw httpError(400, 'Escoge la parroquia');
  }
  const ubicar = (b) => {
    if (b.rol === 'parroquia') {
      const pq = db.prepare('SELECT ciudad_id FROM parroquias WHERE id = ?').get(Number(b.parroquia_id));
      return [pq.ciudad_id, Number(b.parroquia_id)];
    }
    if (b.rol === 'ciudad') return [Number(b.ciudad_id), null];
    return [null, null];
  };

  app.get('/api/usuarios', auth.requireAdmin, ok((_req, res) => {
    res.json(db.prepare(`SELECT u.id, u.nombre, u.email, u.rol, u.ciudad_id, u.parroquia_id, u.activo, c.nombre AS ciudad, pq.nombre AS parroquia
      FROM usuarios u LEFT JOIN ciudades c ON c.id = u.ciudad_id LEFT JOIN parroquias pq ON pq.id = u.parroquia_id ORDER BY u.nombre`).all());
  }));

  app.post('/api/usuarios', auth.requireAdmin, ok((req, res) => {
    const b = req.body || {};
    validarUsuario(b);
    if (db.prepare('SELECT 1 FROM usuarios WHERE email = ?').get(limpiar(b.email, 120))) throw httpError(409, 'Ya existe un usuario con ese correo');
    const [ciudadId, parroquiaId] = ubicar(b);
    const id = Number(db.prepare('INSERT INTO usuarios (nombre, email, pass_hash, rol, ciudad_id, parroquia_id) VALUES (?, ?, ?, ?, ?, ?)')
      .run(limpiar(b.nombre, 80), limpiar(b.email, 120).toLowerCase(), hashPassword(b.password), b.rol, ciudadId, parroquiaId).lastInsertRowid);
    log(req, 'crear', 'usuario', id, b.rol);
    res.json({ id });
  }));

  app.put('/api/usuarios/:id', auth.requireAdmin, ok((req, res) => {
    const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(Number(req.params.id));
    if (!u) throw httpError(404, 'Usuario no encontrado');
    const b = { ...u, ...req.body };
    validarUsuario(b, false);
    if (u.id === req.user.id && (b.rol !== 'admin' || !b.activo)) throw httpError(400, 'No puedes quitarte a ti mismo el acceso de administrador');
    const [ciudadId, parroquiaId] = ubicar(b);
    db.prepare('UPDATE usuarios SET nombre = ?, email = ?, rol = ?, ciudad_id = ?, parroquia_id = ?, activo = ? WHERE id = ?')
      .run(limpiar(b.nombre, 80), limpiar(b.email, 120).toLowerCase(), b.rol, ciudadId, parroquiaId, b.activo ? 1 : 0, u.id);
    if (req.body.password) db.prepare('UPDATE usuarios SET pass_hash = ? WHERE id = ?').run(hashPassword(req.body.password), u.id);
    if (!b.activo || req.body.password) db.prepare('DELETE FROM sesiones WHERE usuario_id = ? AND usuario_id <> ?').run(u.id, req.user.id);
    log(req, 'editar', 'usuario', u.id);
    res.json({ ok: true });
  }));

  app.put('/api/mi-contrasena', ok((req, res) => {
    const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(req.user.id);
    if (!verifyPassword(req.body?.actual || '', u.pass_hash)) throw httpError(400, 'La contraseña actual no es correcta');
    if (String(req.body?.nueva || '').length < 8) throw httpError(400, 'La nueva contraseña debe tener al menos 8 caracteres');
    db.prepare('UPDATE usuarios SET pass_hash = ? WHERE id = ?').run(hashPassword(req.body.nueva), u.id);
    res.json({ ok: true });
  }));

  rutasPrivadas(app, { db, ok, httpError, log, enAlcance, personaVisible });
  rutasPagos(app, { db, ok, httpError, log, retiroVisible });
  rutasLogistica(app, { db, ok, httpError, log, retiroVisible, filtroPersonas });
  rutasPrograma(app, { db, ok, httpError, log, retiroVisible });
  rutasCargar(app, { db, ok, httpError, log, retiroVisible });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'No existe' }));

  // ---------- Pantallas ----------
  app.use(express.static(path.join(__dirname, 'public'), { index: false, maxAge: 0 }));
  app.get('/inscripcion/:codigo/:rol', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'inscripcion.html')));
  app.get('/prendas/:codigo', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'prendas.html')));
  app.get('/a/:rid/:token', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'asistir.html')));
  app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

  return { app, db };
}

function limpiarConfig(c = {}) {
  const n = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Math.max(0, Math.round(Number(v))) : d);
  const D = DEFAULT_CONFIG;
  return {
    edadCaminanteMin: n(c.edadCaminanteMin, D.edadCaminanteMin),
    edadCaminanteMax: n(c.edadCaminanteMax, D.edadCaminanteMax),
    edadServidorMin: n(c.edadServidorMin, D.edadServidorMin),
    edadServidorMax: n(c.edadServidorMax, D.edadServidorMax),
    cupoCaminantes: n(c.cupoCaminantes, D.cupoCaminantes),
    cupoServidores: n(c.cupoServidores, D.cupoServidores),
    valorRetiro: n(c.valorRetiro, 0),
    numMesas: Math.min(40, Math.max(1, n(c.numMesas, D.numMesas))),
    soportesPorMesa: Math.min(10, n(c.soportesPorMesa, D.soportesPorMesa)),
    prendas: (Array.isArray(c.prendas) ? c.prendas : []).slice(0, 30).map((p) => ({
      nombre: limpiar(p.nombre, 60),
      colores: (Array.isArray(p.colores) ? p.colores : String(p.colores || '').split(',')).map((x) => limpiar(x, 30)).filter(Boolean),
      tallas: (Array.isArray(p.tallas) ? p.tallas : String(p.tallas || '').split(',')).map((x) => limpiar(x, 10).toUpperCase()).filter(Boolean),
      precio: n(p.precio, 0),
    })).filter((p) => p.nombre),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { app } = createApp();
  app.listen(PORT, HOST, () => console.log(`PATAH escuchando en http://${HOST}:${PORT}`));
}
