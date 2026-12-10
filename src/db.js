// Base de datos SQLite (módulo nativo node:sqlite, sin dependencias que compilar).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

export const DEFAULT_CONFIG = {
  edadCaminanteMin: 14,
  edadCaminanteMax: 22,
  edadServidorMin: 15,
  edadServidorMax: 40,
  cupoCaminantes: 60,
  cupoServidores: 70,
  valorRetiro: 0,
  prendas: [],
  numMesas: 10,
  soportesPorMesa: 3,
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ciudades (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL UNIQUE,
  moneda TEXT NOT NULL DEFAULT 'COP',
  config TEXT NOT NULL DEFAULT '{}',
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS parroquias (
  id INTEGER PRIMARY KEY,
  ciudad_id INTEGER NOT NULL REFERENCES ciudades(id),
  nombre TEXT NOT NULL,
  creado TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (ciudad_id, nombre)
);
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  rol TEXT NOT NULL CHECK (rol IN ('admin','ciudad','parroquia')),
  ciudad_id INTEGER REFERENCES ciudades(id),
  parroquia_id INTEGER REFERENCES parroquias(id),
  activo INTEGER NOT NULL DEFAULT 1,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sesiones (
  token TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  expira TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS personas (
  id INTEGER PRIMARY KEY,
  nombres TEXT NOT NULL,
  apellidos TEXT NOT NULL DEFAULT '',
  apodo TEXT NOT NULL DEFAULT '',
  sexo TEXT NOT NULL DEFAULT '' CHECK (sexo IN ('','F','M')),
  fecha_nac TEXT NOT NULL DEFAULT '',
  celular TEXT NOT NULL DEFAULT '',
  celular_propio INTEGER NOT NULL DEFAULT 1,
  correo TEXT NOT NULL DEFAULT '',
  direccion TEXT NOT NULL DEFAULT '',
  ciudad_residencia TEXT NOT NULL DEFAULT '',
  tipo_doc TEXT NOT NULL DEFAULT '',
  num_doc TEXT UNIQUE,
  talla TEXT NOT NULL DEFAULT '',
  alergias TEXT NOT NULL DEFAULT '',
  medicamentos TEXT NOT NULL DEFAULT '',
  padres_separados INTEGER,
  parroquia_id INTEGER REFERENCES parroquias(id),
  notas TEXT NOT NULL DEFAULT '',
  miembro_desde TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL DEFAULT (datetime('now')),
  actualizado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS personas_parroquia ON personas(parroquia_id);
CREATE TABLE IF NOT EXISTS contactos (
  id INTEGER PRIMARY KEY,
  persona_id INTEGER NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  celular TEXT NOT NULL DEFAULT '',
  parentesco TEXT NOT NULL DEFAULT '',
  orden INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS contactos_persona ON contactos(persona_id);
CREATE TABLE IF NOT EXISTS retiros (
  id INTEGER PRIMARY KEY,
  ciudad_id INTEGER NOT NULL REFERENCES ciudades(id),
  parroquia_id INTEGER NOT NULL REFERENCES parroquias(id),
  numero INTEGER NOT NULL,
  fecha_inicio TEXT NOT NULL DEFAULT '',
  fecha_fin TEXT NOT NULL DEFAULT '',
  lugar TEXT NOT NULL DEFAULT '',
  estado TEXT NOT NULL DEFAULT 'preparacion' CHECK (estado IN ('preparacion','realizado')),
  config TEXT NOT NULL DEFAULT '{}',
  creado TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (ciudad_id, numero)
);
-- Habitaciones de la casa de retiro (cambian según el lugar). rol/sexo vacíos = sin restricción.
CREATE TABLE IF NOT EXISTS habitaciones (
  id INTEGER PRIMARY KEY,
  retiro_id INTEGER NOT NULL REFERENCES retiros(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  ala TEXT NOT NULL DEFAULT '',
  capacidad INTEGER NOT NULL DEFAULT 3,
  rol TEXT NOT NULL DEFAULT '' CHECK (rol IN ('','caminante','servidor')),
  sexo TEXT NOT NULL DEFAULT '' CHECK (sexo IN ('','F','M')),
  orden INTEGER NOT NULL DEFAULT 0,
  UNIQUE (retiro_id, nombre)
);
CREATE TABLE IF NOT EXISTS participaciones (
  id INTEGER PRIMARY KEY,
  persona_id INTEGER NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  retiro_id INTEGER NOT NULL REFERENCES retiros(id) ON DELETE CASCADE,
  rol TEXT NOT NULL CHECK (rol IN ('caminante','servidor')),
  estado TEXT NOT NULL DEFAULT 'inscrito' CHECK (estado IN ('inscrito','confirmado','retirado')),
  sorpresa INTEGER NOT NULL DEFAULT 0,
  datos TEXT NOT NULL DEFAULT '{}',
  creado TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (persona_id, retiro_id)
);
-- Regla de PATAH: nadie es caminante más de una vez, en ninguna ciudad.
-- Solo cuenta quien quedó confirmado (pagó); llenar el formulario no basta.
DROP INDEX IF EXISTS un_solo_retiro_caminante;
CREATE UNIQUE INDEX IF NOT EXISTS un_solo_caminante_confirmado ON participaciones(persona_id) WHERE rol = 'caminante' AND estado = 'confirmado';
CREATE TABLE IF NOT EXISTS reuniones (
  id INTEGER PRIMARY KEY,
  parroquia_id INTEGER NOT NULL REFERENCES parroquias(id),
  fecha TEXT NOT NULL,
  hora TEXT NOT NULL DEFAULT '',
  tema TEXT NOT NULL DEFAULT '',
  abierta INTEGER NOT NULL DEFAULT 1,
  secreto TEXT NOT NULL,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS reuniones_parroquia ON reuniones(parroquia_id, fecha);
CREATE TABLE IF NOT EXISTS asistencias (
  reunion_id INTEGER NOT NULL REFERENCES reuniones(id) ON DELETE CASCADE,
  persona_id INTEGER NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  metodo TEXT NOT NULL CHECK (metodo IN ('qr','manual')),
  hora TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (reunion_id, persona_id)
);
CREATE INDEX IF NOT EXISTS asistencias_persona ON asistencias(persona_id);
-- Quien escanea el QR por primera vez y no aparece: queda pendiente de que un coordinador lo apruebe.
CREATE TABLE IF NOT EXISTS pendientes (
  id INTEGER PRIMARY KEY,
  reunion_id INTEGER NOT NULL REFERENCES reuniones(id) ON DELETE CASCADE,
  nombres TEXT NOT NULL,
  apellidos TEXT NOT NULL DEFAULT '',
  num_doc TEXT NOT NULL DEFAULT '',
  celular TEXT NOT NULL DEFAULT '',
  fecha_nac TEXT NOT NULL DEFAULT '',
  retiro_texto TEXT NOT NULL DEFAULT '',
  dispositivo TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Celulares que ya marcaron asistencia: la próxima vez basta un toque.
CREATE TABLE IF NOT EXISTS dispositivos (
  token TEXT PRIMARY KEY,
  persona_id INTEGER NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Pagos: del retiro (caminantes) y de prendas (cualquiera). medio 'formulario' = importado del Excel.
-- Funciones (equipos): líder y apoyos por actividad. dia 0 = general, 1 = primer día del retiro, etc.
CREATE TABLE IF NOT EXISTS funciones (
  id INTEGER PRIMARY KEY,
  retiro_id INTEGER NOT NULL REFERENCES retiros(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  dia INTEGER NOT NULL DEFAULT 0,
  orden INTEGER NOT NULL DEFAULT 0,
  notas TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS funcion_personas (
  funcion_id INTEGER NOT NULL REFERENCES funciones(id) ON DELETE CASCADE,
  participacion_id INTEGER NOT NULL REFERENCES participaciones(id) ON DELETE CASCADE,
  lider INTEGER NOT NULL DEFAULT 0,
  nota TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (funcion_id, participacion_id)
);
-- Minuto a minuto: actividades por día y hora. responsables = texto libre (quien no es servidor: S.C, sacerdote…).
CREATE TABLE IF NOT EXISTS programa (
  id INTEGER PRIMARY KEY,
  retiro_id INTEGER NOT NULL REFERENCES retiros(id) ON DELETE CASCADE,
  dia INTEGER NOT NULL DEFAULT 1,
  hora TEXT NOT NULL DEFAULT '',
  actividad TEXT NOT NULL,
  descripcion TEXT NOT NULL DEFAULT '',
  material TEXT NOT NULL DEFAULT '',
  lugar TEXT NOT NULL DEFAULT '',
  responsables TEXT NOT NULL DEFAULT '',
  funcion_id INTEGER REFERENCES funciones(id) ON DELETE SET NULL,
  orden INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS programa_personas (
  programa_id INTEGER NOT NULL REFERENCES programa(id) ON DELETE CASCADE,
  participacion_id INTEGER NOT NULL REFERENCES participaciones(id) ON DELETE CASCADE,
  PRIMARY KEY (programa_id, participacion_id)
);
-- Experiencia en funciones de antes de la app (lo de retiros en la app se calcula solo).
CREATE TABLE IF NOT EXISTS experiencia_previa (
  persona_id INTEGER NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  funcion TEXT NOT NULL,
  veces INTEGER NOT NULL DEFAULT 0,
  lider INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (persona_id, funcion)
);
-- Archivos de historial ya importados (para no sumar dos veces el mismo).
CREATE TABLE IF NOT EXISTS historial_importes (
  huella TEXT PRIMARY KEY,
  nombre TEXT NOT NULL DEFAULT '',
  usuario_id INTEGER,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS programa_dias (
  retiro_id INTEGER NOT NULL REFERENCES retiros(id) ON DELETE CASCADE,
  dia INTEGER NOT NULL,
  nota TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (retiro_id, dia)
);
CREATE TABLE IF NOT EXISTS pagos (
  id INTEGER PRIMARY KEY,
  retiro_id INTEGER NOT NULL REFERENCES retiros(id) ON DELETE CASCADE,
  persona_id INTEGER NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  concepto TEXT NOT NULL CHECK (concepto IN ('retiro','prendas')),
  valor INTEGER NOT NULL CHECK (valor > 0),
  fecha TEXT NOT NULL DEFAULT (date('now')),
  medio TEXT NOT NULL DEFAULT '',
  nota TEXT NOT NULL DEFAULT '',
  usuario_id INTEGER,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS pagos_retiro ON pagos(retiro_id, persona_id);
CREATE TABLE IF NOT EXISTS pedidos (
  id INTEGER PRIMARY KEY,
  retiro_id INTEGER NOT NULL REFERENCES retiros(id) ON DELETE CASCADE,
  persona_id INTEGER NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  prenda TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '',
  talla TEXT NOT NULL DEFAULT '',
  cantidad INTEGER NOT NULL DEFAULT 1 CHECK (cantidad > 0),
  precio INTEGER NOT NULL DEFAULT 0,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS pedidos_retiro ON pedidos(retiro_id, persona_id);
CREATE TABLE IF NOT EXISTS auditoria (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER,
  accion TEXT NOT NULL,
  entidad TEXT NOT NULL,
  entidad_id INTEGER,
  detalle TEXT NOT NULL DEFAULT '',
  fecha TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

const SEED = [
  { nombre: 'Sincelejo', moneda: 'COP', parroquias: ['Sincelejo'], config: {
    valorRetiro: 420000,
    prendas: [
      { nombre: 'Camiseta', colores: ['Azul', 'Verde'], tallas: ['S', 'M', 'L', 'XL'], precio: 30000 },
      { nombre: 'Canguro', colores: [], tallas: ['S', 'M', 'L', 'XL'], precio: 35000 },
    ] } },
  { nombre: 'Cúcuta', moneda: 'COP', parroquias: ['Cúcuta'] },
  { nombre: 'Guatemala', moneda: 'GTQ', parroquias: ['Guatemala'] },
  { nombre: 'Bogotá', moneda: 'COP', parroquias: ['Torcoroma', 'San Juan', 'Dei Verbum'] },
];

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  db.exec(SCHEMA);
  migrar(db);
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM ciudades').get();
  if (n === 0) seed(db);
  return db;
}

// Columnas agregadas después de la primera versión.
function migrar(db) {
  const cols = new Set(db.prepare('PRAGMA table_info(personas)').all().map((c) => c.name));
  if (!cols.has('miembro_desde')) db.exec("ALTER TABLE personas ADD COLUMN miembro_desde TEXT NOT NULL DEFAULT ''");
  const rcols = new Set(db.prepare('PRAGMA table_info(retiros)').all().map((c) => c.name));
  if (!rcols.has('codigo')) db.exec("ALTER TABLE retiros ADD COLUMN codigo TEXT NOT NULL DEFAULT ''");
  if (!rcols.has('inscripciones')) db.exec("ALTER TABLE retiros ADD COLUMN inscripciones INTEGER NOT NULL DEFAULT 0");
  if (!rcols.has('funciones_base')) db.exec("ALTER TABLE retiros ADD COLUMN funciones_base INTEGER NOT NULL DEFAULT 0");
  if (!rcols.has('pedidos_abiertos')) db.exec("ALTER TABLE retiros ADD COLUMN pedidos_abiertos INTEGER NOT NULL DEFAULT 0");
  // Asistencia con entrada y salida: las reuniones viejas (de antes del cambio) cuentan con una sola marca.
  const ucols = new Set(db.prepare('PRAGMA table_info(reuniones)').all().map((c) => c.name));
  if (!ucols.has('doble')) {
    db.exec("ALTER TABLE reuniones ADD COLUMN doble INTEGER NOT NULL DEFAULT 1");
    db.exec('UPDATE reuniones SET doble = 0');
  }
  if (!ucols.has('momento')) db.exec("ALTER TABLE reuniones ADD COLUMN momento TEXT NOT NULL DEFAULT 'entrada'");
  const acols = new Set(db.prepare('PRAGMA table_info(asistencias)').all().map((c) => c.name));
  if (!acols.has('entrada')) db.exec('ALTER TABLE asistencias ADD COLUMN entrada INTEGER NOT NULL DEFAULT 1');
  if (!acols.has('salida')) db.exec('ALTER TABLE asistencias ADD COLUMN salida TEXT');
  const ecols = new Set(db.prepare('PRAGMA table_info(pendientes)').all().map((c) => c.name));
  if (!ecols.has('momento')) db.exec("ALTER TABLE pendientes ADD COLUMN momento TEXT NOT NULL DEFAULT 'entrada'");
  const pcols = new Set(db.prepare('PRAGMA table_info(participaciones)').all().map((c) => c.name));
  if (!pcols.has('mesa')) db.exec('ALTER TABLE participaciones ADD COLUMN mesa INTEGER');
  if (!pcols.has('soporte')) db.exec('ALTER TABLE participaciones ADD COLUMN soporte INTEGER NOT NULL DEFAULT 0');
  // Asistió al retiro (lo prueban las mesas de un retiro ya realizado): cuenta aunque no estén registrados todos los pagos.
  if (!pcols.has('asistio')) db.exec('ALTER TABLE participaciones ADD COLUMN asistio INTEGER NOT NULL DEFAULT 0');
  if (!pcols.has('soporte_principal')) db.exec('ALTER TABLE participaciones ADD COLUMN soporte_principal INTEGER NOT NULL DEFAULT 0');
  // Historial de servicio de antes de la app.
  if (!cols.has('servicios_previos')) db.exec('ALTER TABLE personas ADD COLUMN servicios_previos INTEGER NOT NULL DEFAULT 0');
  if (!cols.has('mesas_previas')) db.exec('ALTER TABLE personas ADD COLUMN mesas_previas INTEGER NOT NULL DEFAULT 0');
  const fcols = new Set(db.prepare('PRAGMA table_info(funciones)').all().map((c) => c.name));
  if (!fcols.has('cupo')) db.exec('ALTER TABLE funciones ADD COLUMN cupo INTEGER NOT NULL DEFAULT 0');
  if (!pcols.has('habitacion_id')) db.exec('ALTER TABLE participaciones ADD COLUMN habitacion_id INTEGER REFERENCES habitaciones(id) ON DELETE SET NULL');
  // Código secreto del enlace de inscripción de cada retiro.
  for (const r of db.prepare("SELECT id FROM retiros WHERE codigo = ''").all()) {
    db.prepare('UPDATE retiros SET codigo = ? WHERE id = ?').run(randomBytes(9).toString('base64url'), r.id);
  }
  // Abonos que venían dentro de la inscripción importada pasan a la tabla de pagos.
  const viejos = db.prepare(`SELECT pa.id, pa.persona_id, pa.retiro_id, pa.datos FROM participaciones pa
    WHERE pa.datos LIKE '%abonosImportados%' AND NOT EXISTS (SELECT 1 FROM pagos x WHERE x.retiro_id = pa.retiro_id AND x.persona_id = pa.persona_id AND x.medio = 'formulario')`).all();
  for (const v of viejos) {
    (JSON.parse(v.datos).abonosImportados || []).forEach((valor, i) => {
      if (valor > 0) db.prepare(`INSERT INTO pagos (retiro_id, persona_id, concepto, valor, medio, nota) VALUES (?, ?, 'retiro', ?, 'formulario', ?)`).run(v.retiro_id, v.persona_id, valor, `Abono ${i + 1} del formulario`);
    });
  }
}

function seed(db) {
  const insC = db.prepare('INSERT INTO ciudades (nombre, moneda, config) VALUES (?, ?, ?)');
  const insP = db.prepare('INSERT INTO parroquias (ciudad_id, nombre) VALUES (?, ?)');
  tx(db, () => {
    for (const c of SEED) {
      const { lastInsertRowid } = insC.run(c.nombre, c.moneda, JSON.stringify({ ...DEFAULT_CONFIG, ...(c.config || {}) }));
      for (const p of c.parroquias) insP.run(lastInsertRowid, p);
    }
  });
}

export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
