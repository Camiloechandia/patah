// Funciones (equipos de servidores) y minuto a minuto del retiro.
import express from 'express';
import readXlsxFile, { readSheetNames } from 'read-excel-file/node';
import { limpiar, clave } from './normalizar.js';
import { tx } from './db.js';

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
// Cuenta un servidor si su primer nombre y alguno de sus apellidos aparecen en el pedazo de texto.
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
      if (!nom.length || !esta(nom[0]) || !ape.some(esta)) return null;
      return { s, puntos: nom.filter((x) => t.has(x)).length + ape.filter((x) => t.has(x)).length + 0.5 * (nom.filter(esta).length + ape.filter(esta).length) };
    }).filter(Boolean);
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

export function rutasPrograma(app, { db, ok, httpError, log, retiroVisible }) {
  const servidoresDe = (r) => db.prepare(`SELECT pa.id, p.nombres, p.apellidos, p.apodo, p.sexo FROM participaciones pa JOIN personas p ON p.id = pa.persona_id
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
    const servidores = servidoresDe(r);
    const nombre = new Map(servidores.map((s) => [s.id, `${s.nombres} ${s.apellidos}`]));
    const funciones = db.prepare('SELECT * FROM funciones WHERE retiro_id = ? ORDER BY dia, orden, id').all(r.id);
    const fp = db.prepare(`SELECT x.* FROM funcion_personas x JOIN funciones f ON f.id = x.funcion_id WHERE f.retiro_id = ? ORDER BY x.lider DESC, x.rowid`).all(r.id);
    for (const f of funciones) f.personas = fp.filter((x) => x.funcion_id === f.id && nombre.has(x.participacion_id)).map((x) => ({ id: x.participacion_id, nombre: nombre.get(x.participacion_id), lider: x.lider, nota: x.nota }));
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
      return { id: s.id, nombre: `${s.nombres} ${s.apellidos}`, funciones: fs.map((f) => f.nombre), lider: fs.filter((f) => f.personas.some((x) => x.id === s.id && x.lider)).length, actividades: acts.length };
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
    const id = Number(db.prepare('INSERT INTO funciones (retiro_id, nombre, dia, orden) VALUES (?, ?, ?, ?)').run(r.id, nombre, leerDia(req.body?.dia), orden).lastInsertRowid);
    res.json({ id });
  }));

  app.put('/api/funciones/:id', ok((req, res) => {
    const { f } = funcionVisible(req, req.params.id);
    const b = req.body || {};
    db.prepare('UPDATE funciones SET nombre = ?, dia = ?, notas = ? WHERE id = ?').run(
      b.nombre !== undefined ? limpiar(b.nombre, 80) || f.nombre : f.nombre,
      b.dia !== undefined ? leerDia(b.dia) : f.dia,
      b.notas !== undefined ? limpiar(b.notas, 500) : f.notas, f.id);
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
        return Number(db.prepare("INSERT INTO funciones (retiro_id, nombre, dia, orden, notas) SELECT ?, nombre, dia, orden, CASE WHEN notas LIKE 'Sin ficha%' THEN NULL ELSE notas END FROM funciones WHERE retiro_id = ?").run(r.id, desde.id).changes);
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

  // EQUIPOS: DÍA | ACTIVIDAD | LÍDER | APOYOS | (nota). Las filas sin actividad son más apoyos de la función de arriba.
  app.post('/api/retiros/:id/funciones/importar', express.raw({ type: () => true, limit: '10mb' }), ok(async (req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    if (!req.body?.length) throw httpError(400, 'Sube el Excel de equipos (.xlsx)');
    const libro = await leerLibro(req.body);
    const servidores = servidoresDe(r);
    const sinFicha = new Set();
    let creadas = 0; let asignados = 0;
    const vistos = new Map();
    tx(db, () => {
      if (req.query.reemplazar === '1') db.prepare('DELETE FROM funciones WHERE retiro_id = ?').run(r.id);
      let orden = db.prepare('SELECT COALESCE(MAX(orden), 0) AS o FROM funciones WHERE retiro_id = ?').get(r.id).o;
      const ins = db.prepare('INSERT INTO funciones (retiro_id, nombre, dia, orden, notas) VALUES (?, ?, ?, ?, ?)');
      const asignar = db.prepare(`INSERT INTO funcion_personas (funcion_id, participacion_id, lider, nota) VALUES (?, ?, ?, ?)
        ON CONFLICT(funcion_id, participacion_id) DO UPDATE SET lider = MAX(lider, excluded.lider)`);
      for (const hoja of libro) {
        const h = hoja.filas.findIndex((f) => f.some((c) => clave(texto(c)) === 'actividad') && f.some((c) => ['lider', 'lideres'].includes(clave(texto(c)))));
        if (h < 0) continue;
        const col = columnas(hoja.filas[h], { dia: ['dia', 'dias'], actividad: ['actividad', 'funcion'], lider: ['lider', 'lideres'], apoyos: ['apoyos', 'apoyo'] });
        let actual = null;
        for (const fila of hoja.filas.slice(h + 1)) {
          const act = texto(fila[col.actividad]);
          if (act) {
            const diaTxt = col.dia >= 0 ? texto(fila[col.dia]) : '';
            actual = { id: Number(ins.run(r.id, limpiar(act, 80), diaDesdeNombre(diaTxt, r, vistos), ++orden, '').lastInsertRowid), sin: [] };
            creadas++;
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
          if (actual.sin.length) db.prepare('UPDATE funciones SET notas = ? WHERE id = ?').run(`Sin ficha de servidor: ${actual.sin.join(', ')}`.slice(0, 500), actual.id);
        }
      }
    });
    if (!creadas) throw httpError(400, 'No encontré la tabla de equipos. Debe tener las columnas DÍA, ACTIVIDAD, LÍDER y APOYOS.');
    log(req, 'importar funciones', 'retiro', r.id, { creadas, asignados });
    res.json({ creadas, asignados, sinFicha: [...sinFicha] });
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
