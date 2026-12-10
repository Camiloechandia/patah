// Cargar los Excel de un retiro (también de retiros anteriores, para tener la base histórica completa).
// Reconoce cada archivo y lo importa: formularios, funciones/equipos, minuto a minuto, mesas y habitaciones.
import express from 'express';
import readXlsxFile, { readSheetNames } from 'read-excel-file/node';
import { clave, limpiar } from './normalizar.js';
import { tx } from './db.js';
import { leerExcel, vistaPrevia } from './importar.js';
import { buscarNombres, claveFuncion, FUNCIONES_BASE } from './programa.js';
import { recalcularEstados } from './pagos.js';

const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());

async function leerLibro(buffer) {
  const hojas = await readSheetNames(buffer);
  return Promise.all(hojas.map(async (nombre) => ({ nombre, filas: await readXlsxFile(buffer, { sheet: nombre }) })));
}

// Qué tipo de Excel es.
export async function detectarTipo(db, retiro, buffer) {
  let libro;
  try { libro = await leerLibro(buffer); } catch { return { tipo: 'ilegible' }; }
  const celdas = (h) => h.filas.flatMap((f) => f.map((c) => clave(texto(c))));
  for (const h of libro) {
    const cs = celdas(h);
    if (cs.some((c) => /^mesa \d+$/.test(c)) && cs.some((c) => /^soporte( \d+)?$/.test(c) || /^c\d+$/.test(c))) return { tipo: 'mesas' };
    if (h.filas.some((f) => f.some((c) => clave(texto(c)) === 'actividad') && f.some((c) => ['lider', 'lideres'].includes(clave(texto(c)))))) return { tipo: 'funciones', detalle: 'EQUIPOS' };
    if (h.filas.some((f) => clave(texto(f[0])).startsWith('nombre') && f.filter((c) => FUNCIONES_BASE.some((b) => claveFuncion(b.nombre) === claveFuncion(texto(c)))).length >= 3)) return { tipo: 'funciones', detalle: 'FUNCIONES' };
    if (h.filas.some((f) => f.some((c) => clave(texto(c)) === 'hora') && f.some((c) => clave(texto(c)) === 'actividad'))) return { tipo: 'programa' };
    if (cs.some((c) => c === 'hab' || c.startsWith('ala ')) && h.filas.some((f) => f.some((c) => typeof c === 'number' && c >= 100 && c < 10000))) return { tipo: 'habitaciones' };
  }
  // Formulario de inscripción: debe traer documento y fecha de nacimiento (las listas sueltas de nombres no cuentan).
  try {
    const excel = await leerExcel(buffer);
    const hs = excel.headers.map((x) => clave(texto(x)));
    if (hs.some((x) => x.includes('documento') && !x.startsWith('tipo')) && hs.some((x) => x.includes('nacimiento'))) {
      return { tipo: 'formulario', detalle: vistaPrevia(db, excel, retiro).tipo };
    }
  } catch { /* no es un formulario */ }
  return { tipo: 'desconocido' };
}

// Todas las personas del retiro (caminantes y servidores), para buscar los nombres de los Excel.
const participantes = (db, r) => db.prepare(`SELECT pa.id, pa.rol, pa.estado, p.nombres, p.apellidos, p.apodo FROM participaciones pa JOIN personas p ON p.id = pa.persona_id
  WHERE pa.retiro_id = ? AND pa.estado <> 'retirado'`).all(r.id);
function buscarUno(nombre, apodo, lista) {
  const { personas } = buscarNombres(nombre, lista);
  if (personas.length === 1) return personas[0];
  if (apodo) {
    const conApodo = personas.filter((p) => clave(p.apodo) === clave(apodo));
    if (conApodo.length === 1) return conApodo[0];
  }
  return null;
}

// MESAS: bloques "MESA n" con filas SOPORTE 1..n y C1..Cn (NOMBRE, APODO, EDAD).
// En un retiro ya realizado, los caminantes que aparecen en las mesas asistieron: cuentan aunque falte registrar pagos.
export function importarMesas(db, r, libro) {
  const lista = participantes(db, r);
  const asignar = [];
  const sinFicha = [];
  let maxMesa = 0;
  for (const h of libro) {
    h.filas.forEach((fila, i) => fila.forEach((c, j) => {
      const m = clave(texto(c)).match(/^mesa (\d+)$/);
      if (!m) return;
      const mesa = Number(m[1]);
      maxMesa = Math.max(maxMesa, mesa);
      for (let k = i + 1; k < h.filas.length; k++) {
        const et = clave(texto(h.filas[k][j]));
        if (/^mesa \d+$/.test(et)) break;
        const nombre = texto(h.filas[k][j + 1]);
        const sop = et.match(/^soporte ?(\d*)$/);
        if (!nombre || !(sop || /^c\d+$/.test(et))) continue;
        const p = buscarUno(nombre, texto(h.filas[k][j + 2]), lista);
        if (!p) { sinFicha.push(nombre); continue; }
        asignar.push({ p, mesa, soporte: !!sop && p.rol === 'servidor', principal: !!sop && sop[1] === '1' });
      }
    }));
  }
  if (!maxMesa) throw new Error('No encontré bloques "MESA 1", "MESA 2"… en el archivo');
  const realizado = r.estado === 'realizado';
  let asistieron = 0;
  tx(db, () => {
    const cfg = typeof r.config === 'string' ? JSON.parse(r.config) : r.config;
    db.prepare('UPDATE retiros SET config = ? WHERE id = ?').run(JSON.stringify({ ...cfg, numMesas: Math.max(maxMesa, cfg.numMesas || 0) }), r.id);
    const upd = db.prepare('UPDATE participaciones SET mesa = ?, soporte = CASE WHEN ? THEN 1 ELSE soporte END, soporte_principal = ? WHERE id = ?');
    for (const a of asignar) {
      if (a.principal) db.prepare('UPDATE participaciones SET soporte_principal = 0 WHERE retiro_id = ? AND mesa = ?').run(r.id, a.mesa);
      upd.run(a.mesa, a.soporte ? 1 : 0, a.principal ? 1 : 0, a.p.id);
      if (realizado && a.p.rol === 'caminante') { db.prepare('UPDATE participaciones SET asistio = 1 WHERE id = ?').run(a.p.id); asistieron++; }
    }
    if (realizado) recalcularEstados(db, r);
  });
  return { mesas: maxMesa, ubicados: asignar.length, soportes: asignar.filter((a) => a.soporte).length, asistieron, sinFicha };
}

// HABITACIONES: cuadrícula con el número del cuarto y los nombres debajo, en la columna de al lado.
export function importarHabitaciones(db, r, libro) {
  const lista = participantes(db, r);
  const cuartos = [];
  for (const h of libro) {
    const F = h.filas;
    // Columnas de cuartos: donde hay números de cuarto con un nombre al lado.
    const esNumero = (v) => typeof v === 'number' ? v >= 100 && v < 10000 : /^\d{3,4}[a-z]?$/i.test(texto(v));
    const colsCuarto = new Set();
    F.forEach((f) => f.forEach((c, j) => { if (esNumero(c) && texto(f[j + 1])) colsCuarto.add(j); }));
    // Ala: el letrero "ALA …" más cercano arriba, en esa columna o unas a la izquierda.
    const alaDe = (i, j) => {
      for (let k = i; k >= 0; k--) for (let jj = j; jj >= Math.max(0, j - 3); jj--) { const t = texto(F[k]?.[jj]); if (/^ala /i.test(t)) return limpiar(t.replace(/^ala /i, ''), 40); }
      return '';
    };
    F.forEach((f, i) => f.forEach((c, j) => {
      if (!colsCuarto.has(j) || !texto(c) || !texto(f[j + 1])) return;
      if (!esNumero(c) && !/^[A-ZÁÉÍÓÚÑ ]{3,20}$/.test(texto(c))) return;
      if (['hab', 'derecha', 'izquierda'].includes(clave(texto(c)))) return;
      const nombres = [];
      for (let k = i; k < F.length; k++) {
        if (k > i && texto(F[k][j])) break;
        const n = texto(F[k][j + 1]);
        if (!n) break;
        nombres.push(n);
      }
      cuartos.push({ nombre: limpiar(texto(c), 30), ala: alaDe(i, j), nombres });
    }));
  }
  if (!cuartos.length) throw new Error('No encontré cuartos con nombres en el archivo');
  const sinFicha = [];
  let creadas = 0; let ubicados = 0;
  tx(db, () => {
    let orden = db.prepare('SELECT COALESCE(MAX(orden), 0) AS o FROM habitaciones WHERE retiro_id = ?').get(r.id).o;
    for (const c of cuartos) {
      let h = db.prepare('SELECT * FROM habitaciones WHERE retiro_id = ? AND nombre = ?').get(r.id, c.nombre);
      if (!h) {
        const id = Number(db.prepare('INSERT INTO habitaciones (retiro_id, nombre, ala, capacidad, orden) VALUES (?, ?, ?, ?, ?)').run(r.id, c.nombre, c.ala, Math.max(3, c.nombres.length), ++orden).lastInsertRowid);
        h = { id };
        creadas++;
      } else if (h.capacidad < c.nombres.length) db.prepare('UPDATE habitaciones SET capacidad = ? WHERE id = ?').run(c.nombres.length, h.id);
      for (const n of c.nombres) {
        const p = buscarUno(n, '', lista);
        if (!p) { sinFicha.push(n); continue; }
        db.prepare('UPDATE participaciones SET habitacion_id = ? WHERE id = ?').run(h.id, p.id);
        ubicados++;
      }
    }
  });
  return { cuartos: cuartos.length, creadas, ubicados, sinFicha };
}

export function rutasCargar(app, { db, ok, httpError, log, retiroVisible }) {
  const raw = express.raw({ type: () => true, limit: '15mb' });
  app.post('/api/retiros/:id/excel/tipo', raw, ok(async (req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    if (!req.body?.length) throw httpError(400, 'Archivo vacío');
    res.json(await detectarTipo(db, r, req.body));
  }));
  for (const [ruta, fn, nombre] of [['mesas', importarMesas, 'mesas'], ['habitaciones', importarHabitaciones, 'habitaciones']]) {
    app.post(`/api/retiros/:id/${ruta}/importar`, raw, ok(async (req, res) => {
      const r = retiroVisible(req, Number(req.params.id));
      if (!req.body?.length) throw httpError(400, 'Sube el Excel (.xlsx)');
      let libro;
      try { libro = await leerLibro(req.body); } catch { throw httpError(400, 'No pude leer el archivo. Debe ser un Excel (.xlsx).'); }
      let out;
      try { out = fn(db, r, libro); } catch (e) { throw httpError(400, e.message); }
      log(req, `importar ${nombre}`, 'retiro', r.id, { ...out, sinFicha: out.sinFicha.length });
      res.json(out);
    }));
  }
}
