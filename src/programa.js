// Funciones (equipos de servidores) y minuto a minuto del retiro.
import express from 'express';
import readXlsxFile, { readSheetNames } from 'read-excel-file/node';
import { limpiar, clave } from './normalizar.js';
import { createHash } from 'node:crypto';
import { tx } from './db.js';
import { historial, experienciaEn } from './historial.js';

const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const MAX_DIAS = 7;

// ---------- Utilidades ----------
// Hora a "HH:MM" (24 h). Acepta celdas de hora de Excel y textos como "5:00pm", "7:00a.m.", "05:00:00", "10:15 a.m".
// Sin a.m./p.m., si la hora queda antes que la anterior del mismo día, se asume de la tarde (en el Excel "07:30" después de "7:15pm").
export function normalizarHora(v, anterior = null) {
  let h; let m; let ampm = '';
  if (v instanceof Date) { h = v.getUTCHours(); m = v.getUTCMinutes(); }
  else if (typeof v === 'number') { const t = Math.round((v % 1) * 1440); h = Math.floor(t / 60); m = t % 60; }
  else {
    const s = String(v || '').toLowerCase().replace(/\s+/g, '');
    const x = s.match(/^(\d{1,2})(?:[:.h](\d{2}))?(?::\d{2})?(a|p)?\.?(m\.?)?$/);
    if (!x) return '';
    h = Number(x[1]); m = Number(x[2] || 0); ampm = x[3] || '';
    if (ampm === 'p' && h < 12) h += 12;
    if (ampm === 'a' && h === 12) h = 0;
  }
  if (!(h >= 0 && h < 24 && m >= 0 && m < 60)) return '';
  if (!ampm && anterior && h < 12) {
    const [ah, am] = anterior.split(':').map(Number);
    const ant = ah * 60 + am;
    if (h * 60 + m < ant && (h + 12) * 60 + m >= ant) h += 12;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
// Para ordenar dentro de un día: lo de la madrugada (antes de las 4) va al final.
const claveHora = (h) => { if (!h) return 9999; const [a, b] = h.split(':').map(Number); return (a < 4 ? a + 24 : a) * 60 + b; };

// Busca servidores nombrados en un texto como "LINA BUELVAS PABLO OSORIO" o "GERARDO NAVA / FAIRUZ DAJUD".
// Cuenta un servidor si alguno de sus nombres y alguno de sus apellidos aparecen en el pedazo de texto.
export function buscarNombres(texto, servidores) {
  const partes = String(texto || '').split(/\s*(?:\/|,|;|\n|\sy\s|\s-\s)\s*/i).map((x) => x.trim()).filter(Boolean);
  const encontrados = new Map();
  const sobrantes = [];
  for (const parte of partes) {
    const t = new Set(clave(parte).split(' ').filter(Boolean));
    const cands = servidores.map((s) => {
      const nom = clave(s.nombres).split(' ').filter(Boolean);
      const ape = clave(s.apellidos).split(' ').filter((x) => x.length > 2);
      const apodo = clave(s.apodo || '');
      if (apodo && apodo === clave(parte)) return { s, puntos: 10 };
      const esta = (x) => t.has(x) || (x.length >= 5 && [...t].some((y) => casiIgual(x, y)));
      if (!nom.length || !nom.some(esta) || !ape.some(esta)) return null;
      return { s, nivel: t.has(nom[0]) ? 2 : nom.some((x) => t.has(x)) ? 1 : 0, apes: ape.filter(esta), puntos: nom.filter((x) => t.has(x)).length + ape.filter((x) => t.has(x)).length + 0.5 * (nom.filter(esta).length + ape.filter(esta).length) };
    }).filter(Boolean)
      // Si otro coincide mejor por nombre con el mismo apellido ("Sofía Oviedo" frente a "Sara Sofía Oviedo"), gana ese.
      .filter((c, _, todos) => !todos.some((o) => o.nivel > c.nivel && o.apes.some((a) => c.apes.includes(a))));
    if (!cands.length) { sobrantes.push(parte); continue; }
    // Si dos personas encajan con el mismo nombre (dos "María Pérez"), se queda la que más coincide; si empatan, no se adivina.
    const porNombre = new Map();
    for (const c of cands) {
      const k = clave(c.s.nombres).split(' ')[0];
      const prev = porNombre.get(k);
      if (!prev || c.puntos > prev[0].puntos) porNombre.set(k, [c]);
      else if (c.puntos === prev[0].puntos) prev.push(c);
    }
    let alguno = false;
    for (const lista of porNombre.values()) {
      if (lista.length === 1) { encontrados.set(lista[0].s.id, lista[0].s); alguno = true; }
    }
    if (!alguno) sobrantes.push(parte);
  }
  return { personas: [...encontrados.values()], sobrantes };
}

// Una letra de más, de menos o cambiada ("MELANYE" / "Melannye").
function casiIgual(a, b) {
  if (Math.abs(a.length - b.length) > 1 || b.length < 4) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  const r = (x, y) => x === y;
  return r(a.slice(i + 1), b.slice(i + 1)) || r(a.slice(i + 1), b.slice(i)) || r(a.slice(i), b.slice(i + 1));
}

// Día del retiro (1, 2, 3…) para un nombre como "VIERNES"; 0 para "GENERAL".
function diaDesdeNombre(nombre, retiro, vistos) {
  const k = clave(nombre);
  if (!k || k === 'general' || k === 'todos') return 0;
  const idx = DIAS_SEMANA.findIndex((d) => k.startsWith(d.slice(0, 3)));
  if (idx >= 0 && retiro.fecha_inicio) {
    const ini = new Date(`${retiro.fecha_inicio}T12:00:00Z`).getUTCDay();
    return ((idx - ini + 7) % 7) + 1;
  }
  if (!vistos.has(k)) vistos.set(k, vistos.size + 1);
  return vistos.get(k);
}

// ---------- Funciones de siempre ----------
// Las mismas en cada retiro (tomadas de FUNCIONES y EQUIPOS del XVI). dia 0 = todo el retiro, 1 = primer día, etc.
// cupo = cuántas personas tuvo en el XVI (64 servidores); la asignación automática lo ajusta a los servidores que haya.
// Cada retiro arranca con esta lista; el coordinador puede agregar, quitar o renombrar.
export const FUNCIONES_BASE = [
  { nombre: 'Música', dia: 0, cupo: 2 }, { nombre: 'Compras', dia: 0, cupo: 2 }, { nombre: 'Campanero', dia: 0, cupo: 2, alias: ['campana', 'campanera'] },
  { nombre: 'Snacks', dia: 0, cupo: 3 }, { nombre: 'Kleenex y agua', dia: 0, cupo: 2, alias: ['kleenx', 'kleenex', 'kleenex agua', 'kleenex-agua'] },
  { nombre: 'Santísimo', dia: 0, cupo: 5 }, { nombre: 'Comedor', dia: 0, cupo: 15 }, { nombre: 'Médico', dia: 0, cupo: 2, alias: ['medica', 'salud'] },
  { nombre: 'Aseo y limpieza', dia: 0, cupo: 10, alias: ['limpieza', 'aseo'] }, { nombre: 'Buses', dia: 0, cupo: 12 },
  { nombre: 'Arreglo de la casa', dia: 0, cupo: 9, alias: ['casa retiro', 'arreglo casa', 'casa de retiro'] },
  { nombre: 'Lecturas', dia: 0, cupo: 2 }, { nombre: 'Tiempo', dia: 0, cupo: 1, alias: ['control del tiempo'] },
  { nombre: 'Recepción y registro', dia: 1, cupo: 7, alias: ['registro', 'recepcion'] }, { nombre: 'Palanquitas', dia: 1, cupo: 6 },
  { nombre: 'Rostro de Jesús', dia: 1, cupo: 11, alias: ['rostro jesus'] }, { nombre: 'Espejos', dia: 1, cupo: 19 }, { nombre: 'Fogata', dia: 1, cupo: 8 },
  { nombre: 'Despertar', dia: 2, cupo: 5 }, { nombre: 'Foto', dia: 2, cupo: 3, alias: ['fotos'] }, { nombre: 'Obra de teatro', dia: 2, cupo: 3, alias: ['obra teatro', 'teatro'] },
  { nombre: 'Ponchados', dia: 2, cupo: 6 }, { nombre: 'Lavatorio', dia: 2, cupo: 9 }, { nombre: 'Sexualidad', dia: 2, cupo: 5 }, { nombre: 'Encierro', dia: 2, cupo: 5 },
  { nombre: 'Papás', dia: 2, cupo: 7, alias: ['papas'] }, { nombre: 'Camino de honor', dia: 2, cupo: 4, alias: ['camino'] },
  { nombre: 'Oración del baúl', dia: 2, cupo: 4, alias: ['baul', 'oracion de baul'] }, { nombre: 'Confesiones', dia: 2, cupo: 2 },
  { nombre: 'Luz en el cielo', dia: 2, cupo: 5, alias: ['luz en cielo'] }, { nombre: 'Rumba', dia: 2, cupo: 3 }, { nombre: 'Hora santa', dia: 2, cupo: 2 },
  { nombre: 'Carta a Jesús', dia: 2, cupo: 9, alias: ['carta jesus'] }, { nombre: 'Sobres', dia: 2, cupo: 6, alias: ['sobre'] },
  { nombre: 'Despertar', dia: 3, cupo: 4 }, { nombre: 'Camisetas', dia: 3, cupo: 5 }, { nombre: 'Palancas', dia: 3, cupo: 4 }, { nombre: 'Manillas', dia: 3, cupo: 5, alias: ['manilla'] },
  { nombre: 'Cadena de deseos', dia: 3, cupo: 5 },
];
const ALIAS_FUNCION = new Map(FUNCIONES_BASE.flatMap((b) => [clave(b.nombre), ...(b.alias || []).map(clave)].map((a) => [a, clave(b.nombre)])));
// Nombre comparable: "KLEENEX-AGUA", "Kleenx" y "Kleenex y agua" son la misma función.
export const claveFuncion = (n) => { const k = clave(n); return ALIAS_FUNCION.get(k) || k; };

// Carga las funciones de siempre que le falten al retiro (sin duplicar por nombre y día).
export function cargarFuncionesBase(db, retiroId) {
  const ya = db.prepare('SELECT nombre, dia FROM funciones WHERE retiro_id = ?').all(retiroId);
  const tiene = (b) => ya.some((f) => claveFuncion(f.nombre) === claveFuncion(b.nombre) && (f.dia === b.dia || FUNCIONES_BASE.filter((x) => claveFuncion(x.nombre) === claveFuncion(b.nombre)).length === 1));
  let orden = db.prepare('SELECT COALESCE(MAX(orden), 0) AS o FROM funciones WHERE retiro_id = ?').get(retiroId).o;
  const ins = db.prepare('INSERT INTO funciones (retiro_id, nombre, dia, orden, cupo) VALUES (?, ?, ?, ?, ?)');
  let n = 0;
  for (const b of FUNCIONES_BASE) if (!tiene(b)) { ins.run(retiroId, b.nombre, b.dia, ++orden, b.cupo || 0); n++; }
  db.prepare('UPDATE retiros SET funciones_base = 1 WHERE id = ?').run(retiroId);
  return n;
}

// ---------- Asignación automática de funciones ----------
// Completa cada función hasta su cupo sin tocar lo que ya está asignado.
// Líder: quien más ha liderado y hecho esa función, y más retiros ha servido. Apoyos: se reparte la carga parejo,
// prefiriendo a quien ya tiene experiencia en esa función y evitando cargar a alguien con varias cosas el mismo día.
export function asignarFunciones(db, r, { rehacer = false } = {}) {
  const S = db.prepare(`SELECT pa.id, pa.persona_id, pa.soporte, pa.mesa FROM participaciones pa
    WHERE pa.retiro_id = ? AND pa.rol = 'servidor' AND pa.estado <> 'retirado'`).all(r.id);
  if (!S.length) return { asignados: 0, lideres: 0, faltan: 0, sinServidores: true };
  const h = historial(db, r, S.map((s) => s.persona_id));
  return tx(db, () => {
    if (!r.funciones_base) cargarFuncionesBase(db, r.id);
    if (rehacer) db.prepare('DELETE FROM funcion_personas WHERE funcion_id IN (SELECT id FROM funciones WHERE retiro_id = ?)').run(r.id);
    const fun = db.prepare('SELECT * FROM funciones WHERE retiro_id = ? ORDER BY dia, orden').all(r.id);
    const ids = new Set(S.map((s) => s.id));
    const miembros = new Map(fun.map((f) => [f.id, new Map()]));
    for (const x of db.prepare('SELECT fp.* FROM funcion_personas fp JOIN funciones f ON f.id = fp.funcion_id WHERE f.retiro_id = ?').all(r.id)) {
      if (ids.has(x.participacion_id)) miembros.get(x.funcion_id).set(x.participacion_id, x.lider);
    }
    const cupoDe = (f) => f.cupo || FUNCIONES_BASE.find((b) => claveFuncion(b.nombre) === claveFuncion(f.nombre))?.cupo || 2;
    const carga = new Map(S.map((s) => [s.id, s.soporte && s.mesa ? 1 : 0]));
    const lidera = new Map(S.map((s) => [s.id, 0]));
    const porDia = new Map(S.map((s) => [s.id, new Map()]));
    for (const f of fun) for (const [pid, lider] of miembros.get(f.id)) {
      carga.set(pid, carga.get(pid) + 1);
      if (lider) lidera.set(pid, lidera.get(pid) + 1);
      if (f.dia) porDia.get(pid).set(f.dia, (porDia.get(pid).get(f.dia) || 0) + 1);
    }
    const totalCupo = fun.reduce((a, f) => a + cupoDe(f), 0) + S.filter((s) => s.soporte).length;
    const maxCarga = Math.max(2, Math.ceil(totalCupo / S.length));
    const hist = new Map(S.map((s) => [s.id, h.de(s.persona_id)]));
    const desempate = (pid, fid) => ((pid * 31 + fid * 17) % 97) / 1000;
    const ins = db.prepare('INSERT INTO funcion_personas (funcion_id, participacion_id, lider, nota) VALUES (?, ?, ?, \'\') ON CONFLICT(funcion_id, participacion_id) DO UPDATE SET lider = excluded.lider');
    const poner = (f, pid, lider) => {
      const ya = miembros.get(f.id).has(pid);
      ins.run(f.id, pid, lider ? 1 : 0);
      miembros.get(f.id).set(pid, lider ? 1 : 0);
      if (lider) lidera.set(pid, lidera.get(pid) + 1);
      if (!ya) {
        carga.set(pid, carga.get(pid) + 1);
        if (f.dia) porDia.get(pid).set(f.dia, (porDia.get(pid).get(f.dia) || 0) + 1);
      }
    };
    let asignados = 0; let lideres = 0;
    // 1. Líderes, empezando por las funciones más grandes.
    for (const f of [...fun].sort((a, b) => cupoDe(b) - cupoDe(a))) {
      const m = miembros.get(f.id);
      if ([...m.values()].some(Boolean) || cupoDe(f) < 1) continue;
      let mejor = null;
      for (const s of S) {
        const dentro = m.has(s.id);
        if (!dentro && carga.get(s.id) >= maxCarga) continue;
        const e = hist.get(s.id);
        const x = experienciaEn(e, f.nombre);
        const p = 4 * Math.min(x.lider, 3) + 2 * Math.min(x.veces, 3) + 1.5 * Math.min(e.servicios, 6)
          - 4 * lidera.get(s.id) - 1.5 * (carga.get(s.id) - (dentro ? 1 : 0)) + (dentro ? 1 : 0) + desempate(s.id, f.id);
        if (!mejor || p > mejor.p) mejor = { s, p };
      }
      if (!mejor) continue;
      if (!m.has(mejor.s.id)) asignados++;
      poner(f, mejor.s.id, true);
      lideres++;
    }
    // 2. Apoyos: siempre a la función a la que proporcionalmente más le falta.
    const llenas = new Set();
    for (;;) {
      let f = null; let falta = 0;
      for (const x of fun) {
        if (llenas.has(x.id)) continue;
        const c = cupoDe(x);
        const fr = (c - miembros.get(x.id).size) / c;
        if (fr > falta) { falta = fr; f = x; }
      }
      if (!f) break;
      let mejor = null;
      for (const s of S) {
        if (miembros.get(f.id).has(s.id) || carga.get(s.id) >= maxCarga) continue;
        const e = hist.get(s.id);
        const x = experienciaEn(e, f.nombre);
        const p = -3 * carga.get(s.id) + 1.2 * Math.min(x.veces, 3) - 1 * (f.dia ? porDia.get(s.id).get(f.dia) || 0 : 0) + 0.2 * Math.min(e.servicios, 6) + desempate(s.id, f.id);
        if (!mejor || p > mejor.p) mejor = { s, p };
      }
      if (!mejor) { llenas.add(f.id); continue; }
      poner(f, mejor.s.id, false);
      asignados++;
    }
    const faltan = fun.reduce((a, x) => a + Math.max(0, cupoDe(x) - miembros.get(x.id).size), 0);
    return { asignados, lideres, faltan, maxCarga };
  });
}

export function rutasPrograma(app, { db, ok, httpError, log, retiroVisible }) {
  const servidoresDe = (r) => db.prepare(`SELECT pa.id, pa.persona_id, pa.soporte, pa.mesa, p.nombres, p.apellidos, p.apodo, p.sexo FROM participaciones pa JOIN personas p ON p.id = pa.persona_id
    WHERE pa.retiro_id = ? AND pa.rol = 'servidor' AND pa.estado <> 'retirado' ORDER BY p.nombres, p.apellidos`).all(r.id);
  const funcionVisible = (req, id) => {
    const f = db.prepare('SELECT * FROM funciones WHERE id = ?').get(Number(id));
    if (!f) throw httpError(404, 'Función no encontrada');
    return { f, r: retiroVisible(req, f.retiro_id) };
  };
  const itemVisible = (req, id) => {
    const p = db.prepare('SELECT * FROM programa WHERE id = ?').get(Number(id));
    if (!p) throw httpError(404, 'Actividad no encontrada');
    return { p, r: retiroVisible(req, p.retiro_id) };
  };
  const servidorDelRetiro = (r, pid) => db.prepare(`SELECT id FROM participaciones WHERE id = ? AND retiro_id = ? AND rol = 'servidor' AND estado <> 'retirado'`).get(Number(pid), r.id);
  const numDias = (r) => {
    if (r.fecha_inicio && r.fecha_fin && r.fecha_fin >= r.fecha_inicio) {
      return Math.min(MAX_DIAS, Math.round((Date.parse(r.fecha_fin) - Date.parse(r.fecha_inicio)) / 86400000) + 1);
    }
    return 3;
  };
  const leerDia = (v, r) => Math.max(0, Math.min(MAX_DIAS, Math.round(Number(v) || 0))) || (r ? 1 : 0);

  // Todo junto: funciones, minuto a minuto, días y carga de cada servidor.
  app.get('/api/retiros/:id/programa', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    // La primera vez, el retiro arranca con las funciones de siempre.
    if (!r.funciones_base) tx(db, () => cargarFuncionesBase(db, r.id));
    const servidores = servidoresDe(r);
    const nombre = new Map(servidores.map((s) => [s.id, `${s.nombres} ${s.apellidos}`]));
    const funciones = db.prepare('SELECT * FROM funciones WHERE retiro_id = ? ORDER BY dia, orden, id').all(r.id);
    const fp = db.prepare(`SELECT x.* FROM funcion_personas x JOIN funciones f ON f.id = x.funcion_id WHERE f.retiro_id = ? ORDER BY x.lider DESC, x.rowid`).all(r.id);
    const hist = historial(db, r, servidores.map((s) => s.persona_id));
    const histDe = new Map(servidores.map((s) => [s.id, hist.de(s.persona_id)]));
    for (const f of funciones) {
      f.cupo = f.cupo || FUNCIONES_BASE.find((b) => claveFuncion(b.nombre) === claveFuncion(f.nombre))?.cupo || 0;
      f.personas = fp.filter((x) => x.funcion_id === f.id && nombre.has(x.participacion_id))
        .map((x) => ({ id: x.participacion_id, nombre: nombre.get(x.participacion_id), lider: x.lider, nota: x.nota, exp: experienciaEn(histDe.get(x.participacion_id), f.nombre).veces }));
    }
    const items = db.prepare('SELECT * FROM programa WHERE retiro_id = ?').all(r.id).sort((a, b) => a.dia - b.dia || claveHora(a.hora) - claveHora(b.hora) || a.orden - b.orden);
    const pp = db.prepare('SELECT x.* FROM programa_personas x JOIN programa p ON p.id = x.programa_id WHERE p.retiro_id = ?').all(r.id);
    for (const it of items) it.personas = pp.filter((x) => x.programa_id === it.id && nombre.has(x.participacion_id)).map((x) => ({ id: x.participacion_id, nombre: nombre.get(x.participacion_id) }));
    const notas = new Map(db.prepare('SELECT dia, nota FROM programa_dias WHERE retiro_id = ?').all(r.id).map((x) => [x.dia, x.nota]));
    const n = Math.max(numDias(r), ...items.map((x) => x.dia), ...funciones.map((x) => x.dia));
    const dias = Array.from({ length: n }, (_, i) => {
      const f = r.fecha_inicio ? new Date(Date.parse(`${r.fecha_inicio}T12:00:00Z`) + i * 86400000).toISOString().slice(0, 10) : '';
      return { dia: i + 1, fecha: f, nota: notas.get(i + 1) || '' };
    });
    // Carga: en cuántas funciones está cada servidor (y de cuántas es líder) y de cuántas actividades del minuto a minuto es responsable.
    const carga = servidores.map((s) => {
      const fs = funciones.filter((f) => f.personas.some((x) => x.id === s.id));
      const acts = items.filter((it) => it.personas.some((x) => x.id === s.id));
      const e = histDe.get(s.id);
      return { id: s.id, nombre: `${s.nombres} ${s.apellidos}`, funciones: fs.map((f) => f.nombre), lider: fs.filter((f) => f.personas.some((x) => x.id === s.id && x.lider)).length, actividades: acts.length,
        soporte: !!(s.soporte && s.mesa), servicios: e.servicios, mesas: e.mesas };
    });
    const copiarDe = db.prepare(`SELECT r.id, r.numero, pq.nombre AS parroquia,
        (SELECT COUNT(*) FROM funciones f WHERE f.retiro_id = r.id) AS funciones, (SELECT COUNT(*) FROM programa p WHERE p.retiro_id = r.id) AS actividades
      FROM retiros r JOIN parroquias pq ON pq.id = r.parroquia_id WHERE r.ciudad_id = ? AND r.id <> ? ORDER BY r.numero DESC`).all(r.ciudad_id, r.id)
      .filter((x) => x.funciones || x.actividades);
    res.json({ dias, funciones, items, servidores, carga, copiarDe });
  }));

  // ---------- Funciones ----------
  app.post('/api/retiros/:id/funciones', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const nombre = limpiar(req.body?.nombre, 80);
    if (!nombre) throw httpError(400, 'Escribe el nombre de la función');
    const orden = db.prepare('SELECT COALESCE(MAX(orden), 0) + 1 AS o FROM funciones WHERE retiro_id = ?').get(r.id).o;
    const cupo = Math.max(0, Math.min(60, Math.round(Number(req.body?.cupo) || 0))) || FUNCIONES_BASE.find((b) => claveFuncion(b.nombre) === claveFuncion(nombre))?.cupo || 2;
    const id = Number(db.prepare('INSERT INTO funciones (retiro_id, nombre, dia, orden, cupo) VALUES (?, ?, ?, ?, ?)').run(r.id, nombre, leerDia(req.body?.dia), orden, cupo).lastInsertRowid);
    res.json({ id });
  }));

  app.post('/api/retiros/:id/funciones/base', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    res.json({ agregadas: tx(db, () => cargarFuncionesBase(db, r.id)) });
  }));

  app.put('/api/funciones/:id', ok((req, res) => {
    const { f } = funcionVisible(req, req.params.id);
    const b = req.body || {};
    db.prepare('UPDATE funciones SET nombre = ?, dia = ?, notas = ?, cupo = ? WHERE id = ?').run(
      b.nombre !== undefined ? limpiar(b.nombre, 80) || f.nombre : f.nombre,
      b.dia !== undefined ? leerDia(b.dia) : f.dia,
      b.notas !== undefined ? limpiar(b.notas, 500) : f.notas,
      b.cupo !== undefined ? Math.max(0, Math.min(60, Math.round(Number(b.cupo) || 0))) : f.cupo, f.id);
    res.json({ ok: true });
  }));

  app.delete('/api/funciones/:id', ok((req, res) => {
    const { f, r } = funcionVisible(req, req.params.id);
    db.prepare('DELETE FROM funciones WHERE id = ?').run(f.id);
    log(req, 'borrar funcion', 'retiro', r.id, f.nombre);
    res.json({ ok: true });
  }));

  // Agregar o actualizar a alguien en una función (líder o apoyo, con una nota como "mesa 1" o "lecturas").
  app.post('/api/funciones/:id/personas', ok((req, res) => {
    const { f, r } = funcionVisible(req, req.params.id);
    const b = req.body || {};
    if (!servidorDelRetiro(r, b.participacion_id)) throw httpError(400, 'Esa persona no es servidor de este retiro');
    const prev = db.prepare('SELECT * FROM funcion_personas WHERE funcion_id = ? AND participacion_id = ?').get(f.id, Number(b.participacion_id));
    db.prepare(`INSERT INTO funcion_personas (funcion_id, participacion_id, lider, nota) VALUES (?, ?, ?, ?)
      ON CONFLICT(funcion_id, participacion_id) DO UPDATE SET lider = excluded.lider, nota = excluded.nota`)
      .run(f.id, Number(b.participacion_id), b.lider !== undefined ? (b.lider ? 1 : 0) : prev?.lider ?? 0, b.nota !== undefined ? limpiar(b.nota, 60) : prev?.nota ?? '');
    res.json({ ok: true });
  }));

  app.delete('/api/funciones/:id/personas/:pid', ok((req, res) => {
    const { f } = funcionVisible(req, req.params.id);
    db.prepare('DELETE FROM funcion_personas WHERE funcion_id = ? AND participacion_id = ?').run(f.id, Number(req.params.pid));
    res.json({ ok: true });
  }));

  // ---------- Minuto a minuto ----------
  function guardarItem(r, b, previo = null) {
    const v = (k, max) => (b[k] !== undefined ? limpiar(b[k], max) : previo?.[k] ?? '');
    const actividad = v('actividad', 160);
    if (!actividad) throw httpError(400, 'Escribe la actividad');
    const hora = b.hora !== undefined ? normalizarHora(b.hora) : previo?.hora ?? '';
    const dia = b.dia !== undefined ? leerDia(b.dia, r) : previo?.dia ?? 1;
    let funcion = b.funcion_id !== undefined ? (Number(b.funcion_id) || null) : previo?.funcion_id ?? null;
    if (funcion && !db.prepare('SELECT 1 FROM funciones WHERE id = ? AND retiro_id = ?').get(funcion, r.id)) funcion = null;
    const datos = [dia, hora, actividad, v('descripcion', 2000), v('material', 300), v('lugar', 80), v('responsables', 200), funcion];
    return tx(db, () => {
      let id = previo?.id;
      if (id) db.prepare('UPDATE programa SET dia = ?, hora = ?, actividad = ?, descripcion = ?, material = ?, lugar = ?, responsables = ?, funcion_id = ? WHERE id = ?').run(...datos, id);
      else {
        const orden = db.prepare('SELECT COALESCE(MAX(orden), 0) + 1 AS o FROM programa WHERE retiro_id = ?').get(r.id).o;
        id = Number(db.prepare('INSERT INTO programa (retiro_id, dia, hora, actividad, descripcion, material, lugar, responsables, funcion_id, orden) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(r.id, ...datos, orden).lastInsertRowid);
      }
      if (Array.isArray(b.personas)) {
        db.prepare('DELETE FROM programa_personas WHERE programa_id = ?').run(id);
        const ins = db.prepare('INSERT OR IGNORE INTO programa_personas (programa_id, participacion_id) VALUES (?, ?)');
        for (const pid of b.personas.slice(0, 30)) if (servidorDelRetiro(r, pid)) ins.run(id, Number(pid));
      }
      return id;
    });
  }

  app.post('/api/retiros/:id/programa', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    res.json({ id: guardarItem(r, req.body || {}) });
  }));

  app.put('/api/programa/:id', ok((req, res) => {
    const { p, r } = itemVisible(req, req.params.id);
    guardarItem(r, req.body || {}, p);
    res.json({ ok: true });
  }));

  app.delete('/api/programa/:id', ok((req, res) => {
    const { p } = itemVisible(req, req.params.id);
    db.prepare('DELETE FROM programa WHERE id = ?').run(p.id);
    res.json({ ok: true });
  }));

  app.put('/api/retiros/:id/programa-dias/:dia', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const dia = leerDia(req.params.dia, r);
    db.prepare(`INSERT INTO programa_dias (retiro_id, dia, nota) VALUES (?, ?, ?) ON CONFLICT(retiro_id, dia) DO UPDATE SET nota = excluded.nota`)
      .run(r.id, dia, limpiar(req.body?.nota, 120));
    res.json({ ok: true });
  }));

  // Copiar funciones o minuto a minuto de otro retiro de la ciudad (sin las personas, que cambian de un retiro a otro).
  app.post('/api/retiros/:id/programa/copiar', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const desde = retiroVisible(req, Number(req.body?.desde));
    const que = req.body?.que === 'funciones' ? 'funciones' : 'programa';
    const n = tx(db, () => {
      if (que === 'funciones') {
        // Solo las que este retiro no tiene ya (por nombre y día), para no duplicar las de siempre.
        const ya = db.prepare('SELECT nombre, dia FROM funciones WHERE retiro_id = ?').all(r.id);
        let orden = db.prepare('SELECT COALESCE(MAX(orden), 0) AS o FROM funciones WHERE retiro_id = ?').get(r.id).o;
        const ins = db.prepare('INSERT INTO funciones (retiro_id, nombre, dia, orden, notas) VALUES (?, ?, ?, ?, ?)');
        let c = 0;
        for (const f of db.prepare('SELECT * FROM funciones WHERE retiro_id = ? ORDER BY orden').all(desde.id)) {
          if (ya.some((x) => claveFuncion(x.nombre) === claveFuncion(f.nombre) && x.dia === f.dia)) continue;
          ins.run(r.id, f.nombre, f.dia, ++orden, f.notas?.startsWith('Sin ficha') ? null : f.notas); c++;
        }
        db.prepare('UPDATE retiros SET funciones_base = 1 WHERE id = ?').run(r.id);
        return c;
      }
      db.prepare(`INSERT OR IGNORE INTO programa_dias (retiro_id, dia, nota) SELECT ?, dia, nota FROM programa_dias WHERE retiro_id = ?`).run(r.id, desde.id);
      return Number(db.prepare(`INSERT INTO programa (retiro_id, dia, hora, actividad, descripcion, material, lugar, responsables, orden)
        SELECT ?, dia, hora, actividad, descripcion, material, lugar, responsables, orden FROM programa WHERE retiro_id = ?`).run(r.id, desde.id).changes);
    });
    log(req, `copiar ${que}`, 'retiro', r.id, { desde: desde.id, n });
    res.json({ copiadas: n });
  }));

  // ---------- Importar los Excel de siempre ----------
  const leerLibro = async (buffer) => {
    try {
      const hojas = await readSheetNames(buffer);
      return await Promise.all(hojas.map(async (nombre) => ({ nombre, filas: await readXlsxFile(buffer, { sheet: nombre }) })));
    } catch { throw httpError(400, 'No pude leer el archivo. Debe ser un Excel (.xlsx).'); }
  };
  const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());
  const columnas = (fila, nombres) => Object.fromEntries(Object.entries(nombres).map(([k, alias]) => [k, fila.findIndex((c) => alias.includes(clave(texto(c))))]));

  // Dos formatos:
  // - EQUIPOS: DÍA | ACTIVIDAD | LÍDER | APOYOS | (nota). Las filas sin actividad son más apoyos de la función de arriba.
  // - FUNCIONES (matriz): una fila por servidor y una columna por función, con 1 donde participa. La columna "Mesa" marca soportes.
  // Las funciones que ya existen (las de siempre) se reutilizan por nombre; no se duplican.
  app.post('/api/retiros/:id/funciones/importar', express.raw({ type: () => true, limit: '10mb' }), ok(async (req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    if (!req.body?.length) throw httpError(400, 'Sube el Excel de funciones o de equipos (.xlsx)');
    const libro = await leerLibro(req.body);
    const servidores = servidoresDe(r);
    const sinFicha = new Set();
    let creadas = 0; let asignados = 0; let soportes = 0; let formato = '';
    const vistos = new Map();
    tx(db, () => {
      if (req.query.reemplazar === '1') db.prepare('DELETE FROM funciones WHERE retiro_id = ?').run(r.id);
      if (!r.funciones_base || req.query.reemplazar === '1') cargarFuncionesBase(db, r.id);
      let orden = db.prepare('SELECT COALESCE(MAX(orden), 0) AS o FROM funciones WHERE retiro_id = ?').get(r.id).o;
      const existentes = db.prepare('SELECT id, nombre, dia FROM funciones WHERE retiro_id = ? ORDER BY dia, orden').all(r.id);
      const usadas = new Set();
      // Busca la función por nombre (o alias); si se repite el nombre (Despertar sábado y domingo), toma la del día pedido o la siguiente sin usar.
      const funcionPara = (nombre, dia = null) => {
        const k = claveFuncion(nombre);
        const iguales = existentes.filter((f) => claveFuncion(f.nombre) === k);
        let f = (dia !== null && iguales.find((x) => x.dia === dia)) || iguales.find((x) => !usadas.has(x.id)) || (dia === null ? iguales[0] : null);
        if (!f) {
          const base = FUNCIONES_BASE.find((b) => claveFuncion(b.nombre) === k);
          const d = dia ?? base?.dia ?? 0;
          f = { id: Number(db.prepare('INSERT INTO funciones (retiro_id, nombre, dia, orden, notas, cupo) VALUES (?, ?, ?, ?, ?, ?)').run(r.id, base?.nombre || limpiar(nombre, 80), d, ++orden, '', base?.cupo || 0).lastInsertRowid), nombre, dia: d };
          existentes.push(f);
          creadas++;
        }
        usadas.add(f.id);
        return f;
      };
      const asignar = db.prepare(`INSERT INTO funcion_personas (funcion_id, participacion_id, lider, nota) VALUES (?, ?, ?, ?)
        ON CONFLICT(funcion_id, participacion_id) DO UPDATE SET lider = MAX(lider, excluded.lider)`);
      const anotarSinFicha = (fid, nombres) => {
        if (!nombres.length) return;
        const prev = db.prepare('SELECT notas FROM funciones WHERE id = ?').get(fid).notas || '';
        const ya = prev.startsWith('Sin ficha de servidor: ') ? prev.slice(23).split(', ') : [];
        const todos = [...new Set([...ya, ...nombres])];
        db.prepare('UPDATE funciones SET notas = ? WHERE id = ?').run(`Sin ficha de servidor: ${todos.join(', ')}`.slice(0, 500), fid);
      };
      for (const hoja of libro) {
        // Formato EQUIPOS.
        const h = hoja.filas.findIndex((f) => f.some((c) => clave(texto(c)) === 'actividad') && f.some((c) => ['lider', 'lideres'].includes(clave(texto(c)))));
        if (h >= 0) {
          formato = formato || 'equipos';
          const col = columnas(hoja.filas[h], { dia: ['dia', 'dias'], actividad: ['actividad', 'funcion'], lider: ['lider', 'lideres'], apoyos: ['apoyos', 'apoyo'] });
          let actual = null;
          for (const fila of hoja.filas.slice(h + 1)) {
            const act = texto(fila[col.actividad]);
            if (act) {
              const diaTxt = col.dia >= 0 ? texto(fila[col.dia]) : '';
              actual = { ...funcionPara(act, diaTxt ? diaDesdeNombre(diaTxt, r, vistos) : null), sin: [] };
            }
            if (!actual) continue;
            const nota = fila.slice(Math.max(col.apoyos, col.lider) + 1).map(texto).filter(Boolean).join(' · ').slice(0, 60);
            for (const [k, lider] of [['lider', 1], ['apoyos', 0]]) {
              const nombre = col[k] >= 0 ? texto(fila[col[k]]) : '';
              if (!nombre) continue;
              const { personas, sobrantes } = buscarNombres(nombre, servidores);
              for (const p of personas) { asignar.run(actual.id, p.id, lider, lider ? '' : nota); asignados++; }
              for (const s of sobrantes) { sinFicha.add(s); actual.sin.push(s); }
            }
            anotarSinFicha(actual.id, actual.sin);
          }
          continue;
        }
        // Formato FUNCIONES (matriz).
        const hm = hoja.filas.findIndex((f) => clave(texto(f[0])).startsWith('nombre') && f.filter((c) => FUNCIONES_BASE.some((b) => claveFuncion(b.nombre) === claveFuncion(texto(c)))).length >= 3);
        if (hm < 0) continue;
        formato = formato || 'matriz';
        const cab = hoja.filas[hm];
        const cols = [];
        const repetidas = new Map();
        cab.forEach((c, i) => {
          const t = texto(c);
          const k = clave(t);
          if (!i || !t || k === 'total' || k === 'tiempo') return;
          if (k === 'mesa' || k === 'mesas' || k === 'soporte') { cols.push({ i, soporte: true }); return; }
          // Si la misma función aparece dos veces (Despertar), cada columna es un día distinto según la lista de siempre.
          const n = repetidas.get(claveFuncion(t)) || 0;
          repetidas.set(claveFuncion(t), n + 1);
          const bases = FUNCIONES_BASE.filter((b) => claveFuncion(b.nombre) === claveFuncion(t));
          const dia = bases.length > 1 ? bases[Math.min(n, bases.length - 1)].dia : null;
          cols.push({ i, nombre: t, dia });
        });
        const marcarSoporte = db.prepare("UPDATE participaciones SET soporte = 1 WHERE id = ? AND rol = 'servidor'");
        const sinPorFuncion = new Map();
        const fDe = new Map();
        for (const fila of hoja.filas.slice(hm + 1)) {
          const nombre = texto(fila[0]);
          if (!nombre || clave(nombre) === 'total') continue;
          const marcadas = cols.filter((c) => { const v = fila[c.i]; return v === 1 || v === true || ['1', 'x', 'si'].includes(clave(texto(v))); });
          if (!marcadas.length) continue;
          const { personas } = buscarNombres(nombre, servidores);
          const p = personas.length === 1 ? personas[0] : null;
          if (!p) sinFicha.add(nombre);
          for (const c of marcadas) {
            if (c.soporte) { if (p && Number(marcarSoporte.run(p.id).changes)) soportes++; continue; }
            if (!fDe.has(c.i)) fDe.set(c.i, funcionPara(c.nombre, c.dia));
            const f = fDe.get(c.i);
            if (p) { asignar.run(f.id, p.id, 0, ''); asignados++; } else { if (!sinPorFuncion.has(f.id)) sinPorFuncion.set(f.id, []); sinPorFuncion.get(f.id).push(nombre); }
          }
        }
        for (const [fid, l] of sinPorFuncion) anotarSinFicha(fid, l);
      }
    });
    if (!formato) throw httpError(400, 'No reconocí el archivo. Sube el Excel de FUNCIONES (una columna por función) o el de EQUIPOS (DÍA, ACTIVIDAD, LÍDER, APOYOS).');
    log(req, 'importar funciones', 'retiro', r.id, { formato, creadas, asignados, soportes });
    res.json({ formato, creadas, asignados, soportes, sinFicha: [...sinFicha] });
  }));

  // ---------- Asignación automática e historial ----------
  app.post('/api/retiros/:id/funciones/auto', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const out = asignarFunciones(db, r, { rehacer: !!req.body?.rehacer });
    if (out.sinServidores) throw httpError(400, 'Este retiro aún no tiene servidores inscritos');
    log(req, 'asignar funciones', 'retiro', r.id, out);
    res.json(out);
  }));

  // Historial de los servidores del retiro: lo de la app más lo anotado de antes.
  app.get('/api/retiros/:id/historial', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const S = db.prepare(`SELECT pa.id, pa.persona_id, p.nombres, p.apellidos FROM participaciones pa JOIN personas p ON p.id = pa.persona_id
      WHERE pa.retiro_id = ? AND pa.rol = 'servidor' AND pa.estado <> 'retirado' ORDER BY p.nombres, p.apellidos`).all(r.id);
    const h = historial(db, r, S.map((s) => s.persona_id));
    const nombreBase = new Map(FUNCIONES_BASE.map((b) => [claveFuncion(b.nombre), b.nombre]));
    res.json(S.map((s) => {
      const e = h.de(s.persona_id);
      return { id: s.id, persona_id: s.persona_id, nombre: `${s.nombres} ${s.apellidos}`, servicios: e.servicios, mesas: e.mesas, principal: e.principal,
        serviciosPrevios: e.serviciosPrevios, mesasPrevias: e.mesasPrevias,
        funciones: [...e.funciones].map(([k, v]) => ({ nombre: nombreBase.get(k) || k, ...v })).sort((a, b) => b.veces - a.veces) };
    }));
  }));

  app.put('/api/retiros/:id/historial/:personaId', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const pid = Number(req.params.personaId);
    if (!db.prepare('SELECT 1 FROM participaciones WHERE retiro_id = ? AND persona_id = ?').get(r.id, pid)) throw httpError(404, 'Esa persona no está en este retiro');
    const n = (v) => Math.max(0, Math.min(99, Math.round(Number(v) || 0)));
    const b = req.body || {};
    if (b.servicios_previos !== undefined) db.prepare('UPDATE personas SET servicios_previos = ? WHERE id = ?').run(n(b.servicios_previos), pid);
    if (b.mesas_previas !== undefined) db.prepare('UPDATE personas SET mesas_previas = ? WHERE id = ?').run(n(b.mesas_previas), pid);
    if (Array.isArray(b.funciones)) {
      tx(db, () => {
        db.prepare('DELETE FROM experiencia_previa WHERE persona_id = ?').run(pid);
        const ins = db.prepare('INSERT INTO experiencia_previa (persona_id, funcion, veces, lider) VALUES (?, ?, ?, ?) ON CONFLICT(persona_id, funcion) DO UPDATE SET veces = veces + excluded.veces, lider = lider + excluded.lider');
        for (const x of b.funciones.slice(0, 60)) {
          const k = claveFuncion(limpiar(x.nombre, 80));
          if (k && n(x.veces)) ins.run(pid, k, n(x.veces), Math.min(n(x.lider), n(x.veces)));
        }
      });
    }
    res.json({ ok: true });
  }));

  // Importar el Excel de FUNCIONES o EQUIPOS de un retiro de antes de la app como historial:
  // a cada servidor de este retiro que aparezca le suma un retiro servido, la mesa y las funciones que hizo.
  app.post('/api/retiros/:id/historial/importar', express.raw({ type: () => true, limit: '10mb' }), ok(async (req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    if (!req.body?.length) throw httpError(400, 'Sube el Excel de funciones de un retiro anterior (.xlsx)');
    const huella = createHash('sha1').update(req.body).digest('hex');
    if (db.prepare('SELECT 1 FROM historial_importes WHERE huella = ?').get(huella)) throw httpError(409, 'Ese archivo ya se importó como historial');
    const libro = await leerLibro(req.body);
    const servidores = servidoresDe(r);
    const personaDe = new Map(db.prepare("SELECT id, persona_id FROM participaciones WHERE retiro_id = ? AND rol = 'servidor'").all(r.id).map((x) => [x.id, x.persona_id]));
    const sirvio = new Set(); const mesa = new Set(); const exp = new Map(); const sinFicha = new Set();
    const anotar = (pid, funcion, lider) => {
      const k = `${pid}|${claveFuncion(funcion)}`;
      const v = exp.get(k) || { pid, funcion: claveFuncion(funcion), lider: 0 };
      if (lider) v.lider = 1;
      exp.set(k, v);
      sirvio.add(pid);
    };
    let formato = '';
    for (const hoja of libro) {
      const h = hoja.filas.findIndex((f) => f.some((c) => clave(texto(c)) === 'actividad') && f.some((c) => ['lider', 'lideres'].includes(clave(texto(c)))));
      if (h >= 0) {
        formato = formato || 'equipos';
        const col = columnas(hoja.filas[h], { actividad: ['actividad', 'funcion'], lider: ['lider', 'lideres'], apoyos: ['apoyos', 'apoyo'] });
        let actual = '';
        for (const fila of hoja.filas.slice(h + 1)) {
          actual = texto(fila[col.actividad]) || actual;
          if (!actual) continue;
          for (const [k, lider] of [['lider', 1], ['apoyos', 0]]) {
            const { personas, sobrantes } = buscarNombres(col[k] >= 0 ? texto(fila[col[k]]) : '', servidores);
            for (const p of personas) anotar(personaDe.get(p.id), actual, lider);
            for (const s of sobrantes) sinFicha.add(s);
          }
        }
        continue;
      }
      const hm = hoja.filas.findIndex((f) => clave(texto(f[0])).startsWith('nombre') && f.filter((c) => FUNCIONES_BASE.some((b) => claveFuncion(b.nombre) === claveFuncion(texto(c)))).length >= 3);
      if (hm < 0) continue;
      formato = formato || 'matriz';
      const cab = hoja.filas[hm];
      for (const fila of hoja.filas.slice(hm + 1)) {
        const nombre = texto(fila[0]);
        if (!nombre || clave(nombre) === 'total') continue;
        const { personas } = buscarNombres(nombre, servidores);
        if (personas.length !== 1) { sinFicha.add(nombre); continue; }
        const pid = personaDe.get(personas[0].id);
        sirvio.add(pid);
        cab.forEach((c, i) => {
          const k = clave(texto(c));
          const v = fila[i];
          if (!i || !k || k === 'total' || k === 'tiempo' || !(v === 1 || v === true || ['1', 'x', 'si'].includes(clave(texto(v))))) return;
          if (['mesa', 'mesas', 'soporte'].includes(k)) mesa.add(pid); else anotar(pid, texto(c), 0);
        });
      }
    }
    if (!formato) throw httpError(400, 'No reconocí el archivo. Sube el Excel de FUNCIONES (una columna por función) o el de EQUIPOS (ACTIVIDAD, LÍDER, APOYOS).');
    tx(db, () => {
      const s = db.prepare('UPDATE personas SET servicios_previos = servicios_previos + 1 WHERE id = ?');
      const m = db.prepare('UPDATE personas SET mesas_previas = mesas_previas + 1 WHERE id = ?');
      // Se sube un solo archivo por retiro (FUNCIONES o EQUIPOS): cada archivo cuenta como un retiro servido.
      const e = db.prepare('INSERT INTO experiencia_previa (persona_id, funcion, veces, lider) VALUES (?, ?, 1, ?) ON CONFLICT(persona_id, funcion) DO UPDATE SET veces = veces + 1, lider = lider + excluded.lider');
      for (const pid of sirvio) s.run(pid);
      for (const pid of mesa) m.run(pid);
      for (const v of exp.values()) e.run(v.pid, v.funcion, v.lider);
      db.prepare('INSERT INTO historial_importes (huella, nombre, usuario_id) VALUES (?, ?, ?)').run(huella, limpiar(req.query.nombre, 120), req.user?.id ?? null);
    });
    log(req, 'importar historial', 'retiro', r.id, { formato, personas: sirvio.size });
    res.json({ formato, personas: sirvio.size, mesas: mesa.size, funciones: exp.size, sinFicha: [...sinFicha] });
  }));

  // MINUTO A MINUTO: una hoja por día con HORA | ACTIVIDAD | MATERIAL | LUGAR | RESPONSABLE.
  // Una fila con hora o con responsable es una actividad nueva; las demás completan la descripción de la de arriba.
  app.post('/api/retiros/:id/programa/importar', express.raw({ type: () => true, limit: '10mb' }), ok(async (req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    if (!req.body?.length) throw httpError(400, 'Sube el Excel del minuto a minuto (.xlsx)');
    const libro = await leerLibro(req.body);
    const servidores = servidoresDe(r);
    const sinFicha = new Set();
    let actividades = 0; let dias = 0;
    const vistos = new Map();
    tx(db, () => {
      if (req.query.reemplazar === '1') { db.prepare('DELETE FROM programa WHERE retiro_id = ?').run(r.id); db.prepare('DELETE FROM programa_dias WHERE retiro_id = ?').run(r.id); }
      let orden = db.prepare('SELECT COALESCE(MAX(orden), 0) AS o FROM programa WHERE retiro_id = ?').get(r.id).o;
      const ins = db.prepare('INSERT INTO programa (retiro_id, dia, hora, actividad, descripcion, material, lugar, responsables, orden) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      const upd = db.prepare('UPDATE programa SET descripcion = ?, material = ?, lugar = ? WHERE id = ?');
      const asignar = db.prepare('INSERT OR IGNORE INTO programa_personas (programa_id, participacion_id) VALUES (?, ?)');
      libro.forEach((hoja, i) => {
        const h = hoja.filas.findIndex((f) => f.some((c) => clave(texto(c)) === 'hora') && f.some((c) => clave(texto(c)) === 'actividad'));
        if (h < 0) return;
        const col = columnas(hoja.filas[h], { hora: ['hora'], actividad: ['actividad'], material: ['material', 'materiales'], lugar: ['lugar'], resp: ['responsable', 'responsables'] });
        const dia = Math.max(1, diaDesdeNombre(hoja.nombre, r, vistos) || i + 1);
        dias++;
        const nota = hoja.filas.slice(0, h).flat().map(texto).filter((x) => x && !/minuto a minuto/i.test(x)).join(' · ');
        if (nota) db.prepare('INSERT INTO programa_dias (retiro_id, dia, nota) VALUES (?, ?, ?) ON CONFLICT(retiro_id, dia) DO UPDATE SET nota = excluded.nota').run(r.id, dia, limpiar(nota, 120));
        let hora = ''; let actual = null;
        for (const fila of hoja.filas.slice(h + 1)) {
          const t = (k) => (col[k] >= 0 ? texto(fila[col[k]]) : '');
          const crudo = col.hora >= 0 ? fila[col.hora] : null;
          const nuevaHora = crudo !== null && crudo !== '' ? normalizarHora(crudo, hora || null) : '';
          if (nuevaHora) hora = nuevaHora;
          const act = t('actividad'); const resp = t('resp');
          if ((nuevaHora || resp || !actual) && act) {
            const { personas, sobrantes } = buscarNombres(resp, servidores);
            sobrantes.forEach((s) => { if (!/^(s\.?c\.?|sorpresa|todos|caminantes)$/i.test(s)) sinFicha.add(s); });
            actual = { id: Number(ins.run(r.id, dia, hora, limpiar(act, 160), '', limpiar(t('material'), 300), limpiar(t('lugar'), 80), limpiar(sobrantes.join(', '), 200), ++orden).lastInsertRowid), desc: [], mat: t('material'), lug: t('lugar') };
            for (const p of personas) asignar.run(actual.id, p.id);
            actividades++;
          } else if (actual && (act || t('material') || t('lugar'))) {
            if (act) actual.desc.push(act);
            if (t('material')) actual.mat = [actual.mat, t('material')].filter(Boolean).join(', ');
            if (t('lugar') && !actual.lug) actual.lug = t('lugar');
            upd.run(limpiar(actual.desc.join('\n'), 2000), limpiar(actual.mat, 300), limpiar(actual.lug, 80), actual.id);
          }
        }
      });
    });
    if (!actividades) throw httpError(400, 'No encontré el minuto a minuto. Cada hoja debe tener las columnas HORA, ACTIVIDAD, MATERIAL, LUGAR y RESPONSABLE.');
    log(req, 'importar minuto a minuto', 'retiro', r.id, { actividades, dias });
    res.json({ actividades, dias, sinFicha: [...sinFicha] });
  }));
}
