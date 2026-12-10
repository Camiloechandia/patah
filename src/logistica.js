// Logística del retiro: mesas y habitaciones. La app propone y el coordinador ajusta a mano.
import { limpiar, clave, edadEn, sexoPorNombre } from './normalizar.js';
import { tx } from './db.js';
import { historial, puntajeMesa } from './historial.js';

const ROLES_HAB = ['', 'caminante', 'servidor'];

// Personas del retiro que entran en la logística: servidores que van y caminantes que pagaron todo.
// Con incluirInscritos también entran los caminantes que aún deben. Quien ya tiene mesa o cuarto siempre aparece.
function personasLogistica(db, retiro) {
  const ref = retiro.fecha_inicio ? new Date(`${retiro.fecha_inicio}T00:00:00Z`) : new Date();
  const filas = db.prepare(`SELECT pa.id, pa.persona_id, pa.rol, pa.estado, pa.mesa, pa.soporte, pa.soporte_principal, pa.habitacion_id, pa.sorpresa,
      p.nombres, p.apellidos, p.apodo, p.sexo, p.fecha_nac, p.alergias, p.medicamentos
    FROM participaciones pa JOIN personas p ON p.id = pa.persona_id
    WHERE pa.retiro_id = ? AND pa.estado <> 'retirado' ORDER BY p.nombres, p.apellidos`).all(retiro.id);
  for (const f of filas) {
    f.edad = edadEn(f.fecha_nac, ref);
    if (!f.sexo) f.sexoSugerido = sexoPorNombre(f.nombres);
  }
  return filas;
}
const entra = (f, incluirInscritos) => f.rol === 'servidor' || f.estado === 'confirmado' || incluirInscritos || f.mesa || f.habitacion_id;

// ---------- Mesas ----------
const apellidosDe = (f) => clave(f.apellidos);
// Costo de una mesa: un solo hombre o una sola mujer es casi prohibido; hermanos juntos, muy malo; y luego la edad:
// cada mesa tiene una edad objetivo (la de su franja: la mesa 1 los mayores) y, a igual costo, el mayor va en la mesa de número menor.
function costoMesa(lista, mesa = 0, objetivo = null) {
  let c = 0;
  const F = lista.filter((x) => x.sexo === 'F').length;
  const M = lista.filter((x) => x.sexo === 'M').length;
  if (F === 1) c += 1000;
  if (M === 1) c += 1000;
  const vistos = new Set();
  for (const x of lista) {
    const k = apellidosDe(x);
    if (k.split(' ').length < 2) continue;
    if (vistos.has(k)) c += 400; else vistos.add(k);
  }
  const e = lista.map((x) => x.edad).filter((v) => v !== null && v !== undefined);
  if (e.length) {
    const mu = objetivo ?? e.reduce((a, v) => a + v, 0) / e.length;
    c += e.reduce((a, v) => a + (v - mu) ** 2, 0) + 0.05 * mesa * e.reduce((a, v) => a + v, 0);
  }
  return c;
}
// Mejora por cambios (dos personas de mesas cercanas intercambian) y movimientos que no descuadren el tamaño de las mesas.
function optimizarMesas(cam, mesaDe, N, movible) {
  const total = cam.filter((f) => mesaDe.has(f.id)).length;
  // Edad objetivo de cada mesa: el promedio de su franja si todos se ordenaran por edad.
  const edades = cam.filter((f) => mesaDe.has(f.id) && f.edad !== null && f.edad !== undefined).map((f) => f.edad).sort((a, b) => b - a);
  const objetivo = [null];
  for (let i = 0, k = 0; i < N; i++) {
    const n = Math.floor(edades.length / N) + (i < edades.length % N ? 1 : 0);
    const franja = edades.slice(k, k + n); k += n;
    objetivo.push(franja.length ? franja.reduce((a, v) => a + v, 0) / franja.length : null);
  }
  const costoMesaN = (lista, i) => costoMesa(lista, i, objetivo[i]);
  const [tMin, tMax] = [Math.floor(total / N), Math.ceil(total / N)];
  const mesas = () => { const m = Array.from({ length: N + 1 }, () => []); for (const f of cam) if (mesaDe.has(f.id)) m[mesaDe.get(f.id)].push(f); return m; };
  for (let vuelta = 0; vuelta < 400; vuelta++) {
    let mejoro = false;
    const m = mesas();
    const costo = m.map((l, i) => costoMesaN(l, i));
    for (let i = 1; i <= N && !mejoro; i++) {
      for (let j = i + 1; j <= N && !mejoro; j++) {
        const base = costo[i] + costo[j];
        let mejor = null;
        for (const a of m[i]) {
          if (!movible(a)) continue;
          for (const b of m[j]) {
            if (!movible(b)) continue;
            const d = costoMesaN([...m[i].filter((x) => x !== a), b], i) + costoMesaN([...m[j].filter((x) => x !== b), a], j) - base;
            if (d < -0.01 && (!mejor || d < mejor.d)) mejor = { d, a, b };
          }
        }
        // Mover a una sola persona (si los tamaños lo permiten).
        for (const [o, dst] of [[i, j], [j, i]]) {
          if (m[o].length - 1 < tMin || m[dst].length + 1 > tMax) continue;
          for (const a of m[o]) {
            if (!movible(a)) continue;
            const d = costoMesaN(m[o].filter((x) => x !== a), o) + costoMesaN([...m[dst], a], dst) - base;
            if (d < -0.01 && (!mejor || d < mejor.d)) mejor = { d, a, a2: dst, o };
          }
        }
        if (mejor) {
          if (mejor.b) { mesaDe.set(mejor.a.id, j); mesaDe.set(mejor.b.id, i); } else mesaDe.set(mejor.a.id, mejor.a2);
          mejoro = true;
        }
      }
    }
    if (!mejoro) break;
  }
}
// Caminantes: por edad (la mesa 1 los mayores), sin dejar a un solo hombre o una sola mujer en una mesa, y hermanos separados.
// Soportes: los servidores marcados como soporte, repartidos para que cada mesa tenga hombres y mujeres.
export function proponerMesas(db, retiro, { rehacer = false, incluirInscritos = false } = {}) {
  const N = Math.max(1, Number(retiro.config.numMesas) || 10);
  const todos = personasLogistica(db, retiro).filter((f) => entra(f, incluirInscritos));
  const cam = todos.filter((f) => f.rol === 'caminante');
  const sop = todos.filter((f) => f.rol === 'servidor' && f.soporte);
  const mesaDe = new Map();
  if (!rehacer) for (const f of todos) if (f.mesa && f.mesa <= N) mesaDe.set(f.id, f.mesa);
  const porMesa = (lista) => {
    const m = Array.from({ length: N + 1 }, () => []);
    for (const f of lista) if (mesaDe.has(f.id)) m[mesaDe.get(f.id)].push(f);
    return m;
  };
  const porEdad = (a, b) => (b.edad ?? -1) - (a.edad ?? -1) || a.nombres.localeCompare(b.nombres);

  // Manda la edad: franjas de edad del mismo tamaño (la mesa 1 los mayores). Después se hacen cambios entre mesas
  // cercanas para que ninguna quede con un solo hombre o una sola mujer (mejor ninguno que uno solo) y para separar hermanos.
  const fijos = new Set(rehacer ? [] : cam.filter((f) => mesaDe.has(f.id)).map((f) => f.id));
  if (rehacer) {
    const orden = [...cam].sort(porEdad);
    let k = 0;
    for (let i = 0; i < N; i++) {
      const n = Math.floor(orden.length / N) + (i < orden.length % N ? 1 : 0);
      for (let j = 0; j < n; j++) mesaDe.set(orden[k++].id, i + 1);
    }
  } else {
    const libres = cam.filter((f) => !mesaDe.has(f.id)).sort(porEdad);
    const cap = Math.ceil(cam.length / N);
    for (const f of libres) {
      const m = porMesa(cam);
      let mejor = null;
      for (let i = 1; i <= N; i++) {
        const edades = m[i].map((x) => x.edad).filter((e) => e !== null);
        const dEdad = edades.length && f.edad !== null ? Math.abs(edades.reduce((a, e) => a + e, 0) / edades.length - f.edad) : 0;
        const puntaje = (m[i].length >= cap ? 1000 : 0) + m[i].length * 3 + dEdad * 4;
        if (!mejor || puntaje < mejor.p) mejor = { i, p: puntaje };
      }
      mesaDe.set(f.id, mejor.i);
    }
  }
  optimizarMesas(cam, mesaDe, N, (f) => !fijos.has(f.id));

  // Soportes. Primero el soporte 1 de cada mesa: quien más retiros ha servido y más veces ha sido soporte de mesa.
  if (rehacer) for (const f of sop) { mesaDe.delete(f.id); f.soporte_principal = 0; }
  const hist = historial(db, retiro, sop.map((f) => f.persona_id));
  const pts = (f) => puntajeMesa(hist.de(f.persona_id));
  const principal = new Map();
  for (const f of sop) {
    if (!f.soporte_principal) continue;
    if (mesaDe.has(f.id) && !principal.has(mesaDe.get(f.id))) principal.set(mesaDe.get(f.id), f.id); else f.soporte_principal = 0;
  }
  for (let i = 1; i <= N; i++) {
    if (principal.has(i)) continue;
    const enMesa = sop.filter((f) => mesaDe.get(f.id) === i);
    const libre = sop.filter((f) => !mesaDe.has(f.id)).sort((a, b) => pts(b) - pts(a))[0];
    const elegido = [...enMesa, libre].filter(Boolean).sort((a, b) => pts(b) - pts(a) || (enMesa.includes(b) - enMesa.includes(a)))[0];
    if (!elegido) continue;
    mesaDe.set(elegido.id, i);
    elegido.soporte_principal = 1;
    principal.set(i, elegido.id);
  }
  const libresS = sop.filter((f) => !mesaDe.has(f.id)).sort((a, b) => (a.sexo || 'Z').localeCompare(b.sexo || 'Z') || porEdad(a, b));
  for (const f of libresS) {
    const m = porMesa(sop);
    let mejor = null;
    for (let i = 1; i <= N; i++) {
      const p = m[i].length * 3 + m[i].filter((x) => x.sexo === f.sexo).length * 2;
      if (!mejor || p < mejor.p) mejor = { i, p };
    }
    mesaDe.set(f.id, mejor.i);
  }

  const upd = db.prepare('UPDATE participaciones SET mesa = ? WHERE id = ?');
  const updP = db.prepare('UPDATE participaciones SET soporte_principal = ? WHERE id = ?');
  tx(db, () => {
    if (rehacer) db.prepare("UPDATE participaciones SET mesa = NULL, soporte_principal = 0 WHERE retiro_id = ? AND (rol = 'caminante' OR soporte = 1)").run(retiro.id);
    for (const [id, mesa] of mesaDe) upd.run(mesa, id);
    for (const f of sop) updP.run(f.soporte_principal ? 1 : 0, f.id);
  });
  return { caminantes: cam.length, soportes: sop.length, sinSexo: cam.filter((f) => !f.sexo).length };
}

// ---------- Habitaciones ----------
// Nunca mezcla hombres con mujeres ni caminantes con servidores, y procura que quienes comparten mesa no compartan cuarto. Primero usa los cuartos marcados para cada grupo y luego los libres.
export function proponerHabitaciones(db, retiro, { rehacer = false, incluirInscritos = false } = {}) {
  const habs = db.prepare('SELECT * FROM habitaciones WHERE retiro_id = ? ORDER BY orden, id').all(retiro.id);
  const todos = personasLogistica(db, retiro).filter((f) => entra(f, incluirInscritos));
  const cuarto = new Map();
  if (!rehacer) for (const f of todos) if (f.habitacion_id) cuarto.set(f.id, f.habitacion_id);
  const ocupantes = (h) => todos.filter((f) => cuarto.get(f.id) === h.id);
  const grupoDe = (h) => {
    const o = ocupantes(h)[0];
    return o ? { rol: o.rol, sexo: o.sexo } : null;
  };
  const sinCupo = [];
  const sinSexo = todos.filter((f) => !f.sexo && !cuarto.has(f.id));
  // Por edad: así los compañeros de cuarto tienen edades parecidas.
  const orden = (a, b) => (b.edad ?? 0) - (a.edad ?? 0) || a.nombres.localeCompare(b.nombres);
  const grupos = [['caminante', 'F'], ['caminante', 'M'], ['servidor', 'F'], ['servidor', 'M']];
  const pendientes = new Map(grupos.map(([rol, sexo]) => [`${rol}${sexo}`, todos.filter((f) => f.rol === rol && f.sexo === sexo && !cuarto.has(f.id)).sort(orden)]));

  const llenar = (lista, rol, sexo, soloExactos) => {
    const apto = (h) => {
      if (soloExactos ? (h.rol !== rol || h.sexo !== sexo) : ((h.rol && h.rol !== rol) || (h.sexo && h.sexo !== sexo))) return false;
      if (ocupantes(h).length >= h.capacidad) return false;
      const g = grupoDe(h);
      return !g || (g.rol === rol && g.sexo === sexo);
    };
    while (lista.length) {
      const aptos = habs.filter(apto);
      if (!aptos.length) return;
      // Se llena cuarto por cuarto. Entre los siguientes de edad parecida, se escoge a alguien que no sea de la mesa
      // de quienes ya están en el cuarto (preferible que los de la misma mesa no compartan cuarto).
      const h = aptos.find((x) => ocupantes(x).length > 0) || aptos[0];
      const dentro = ocupantes(h);
      // Compartir mesa "cuesta" como 2 años de diferencia: así gana la edad parecida, y entre iguales, otra mesa.
      const edades = dentro.map((y) => y.edad).filter((e) => e !== null);
      const media = edades.length ? edades.reduce((x, e) => x + e, 0) / edades.length : null;
      const costo = (x) => (media === null || x.edad === null ? 0 : Math.abs(x.edad - media)) + (x.mesa && dentro.some((y) => y.mesa === x.mesa) ? 2 : 0);
      const f = lista.slice(0, 8).reduce((m, x) => (costo(x) < costo(m) ? x : m), lista[0]);
      cuarto.set(f.id, h.id);
      lista.splice(lista.indexOf(f), 1);
    }
  };
  for (const exactos of [true, false]) for (const [rol, sexo] of grupos) llenar(pendientes.get(`${rol}${sexo}`), rol, sexo, exactos);
  for (const l of pendientes.values()) sinCupo.push(...l.map((f) => `${f.nombres} ${f.apellidos}`));

  const upd = db.prepare('UPDATE participaciones SET habitacion_id = ? WHERE id = ?');
  tx(db, () => {
    if (rehacer) db.prepare('UPDATE participaciones SET habitacion_id = NULL WHERE retiro_id = ?').run(retiro.id);
    for (const [id, h] of cuarto) upd.run(h, id);
  });
  return { asignados: cuarto.size, sinCupo, sinSexo: sinSexo.length };
}

// "202-221, 233, Obispo" → ['202', …, '221', '233', 'Obispo']
export function expandirNombres(texto) {
  const out = [];
  for (const parte of String(texto || '').split(/[,;\n]+/)) {
    const t = limpiar(parte, 40);
    const m = t.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      const [a, b] = [Number(m[1]), Number(m[2])];
      if (Math.abs(b - a) > 200) continue;
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.push(String(i));
    } else if (t) out.push(t);
  }
  return [...new Set(out)].slice(0, 300);
}

export function rutasLogistica(app, { db, ok, httpError, log, retiroVisible, filtroPersonas }) {
  const habitacionVisible = (req, id) => {
    const h = db.prepare('SELECT * FROM habitaciones WHERE id = ?').get(id);
    if (!h) throw httpError(404, 'Habitación no encontrada');
    retiroVisible(req, h.retiro_id);
    return h;
  };
  const leerHab = (b, h = {}) => ({
    ala: b.ala !== undefined ? limpiar(b.ala, 40) : h.ala ?? '',
    capacidad: b.capacidad !== undefined ? Math.max(1, Math.min(30, Math.round(Number(b.capacidad) || 3))) : h.capacidad ?? 3,
    rol: b.rol !== undefined ? (ROLES_HAB.includes(b.rol) ? b.rol : '') : h.rol ?? '',
    sexo: b.sexo !== undefined ? (['F', 'M'].includes(b.sexo) ? b.sexo : '') : h.sexo ?? '',
  });

  app.get('/api/retiros/:id/logistica', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const habitaciones = db.prepare('SELECT * FROM habitaciones WHERE retiro_id = ? ORDER BY orden, id').all(r.id);
    // Retiros de la misma ciudad con habitaciones, para copiarlas (la casa de retiro suele repetirse).
    const otros = db.prepare(`SELECT r.id, r.numero, r.lugar, pq.nombre AS parroquia, (SELECT COUNT(*) FROM habitaciones h WHERE h.retiro_id = r.id) AS n
      FROM retiros r JOIN parroquias pq ON pq.id = r.parroquia_id WHERE r.ciudad_id = ? AND r.id <> ? ORDER BY r.numero DESC`).all(r.ciudad_id, r.id).filter((x) => x.n > 0);
    const personas = personasLogistica(db, r);
    const hist = historial(db, r, personas.filter((x) => x.rol === 'servidor').map((x) => x.persona_id));
    for (const x of personas) if (x.rol === 'servidor') { const e = hist.de(x.persona_id); x.servicios = e.servicios; x.mesas = e.mesas; }
    res.json({ numMesas: r.config.numMesas || 10, soportesPorMesa: r.config.soportesPorMesa ?? 3, personas, habitaciones, copiarDe: otros });
  }));

  app.put('/api/retiros/:id/mesas', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const b = req.body || {};
    const numMesas = Math.max(1, Math.min(40, Math.round(Number(b.numMesas) || r.config.numMesas || 10)));
    const soportesPorMesa = Math.max(0, Math.min(10, Math.round(Number(b.soportesPorMesa ?? r.config.soportesPorMesa ?? 3))));
    db.prepare('UPDATE retiros SET config = ? WHERE id = ?').run(JSON.stringify({ ...r.config, numMesas, soportesPorMesa }), r.id);
    // Si se quitaron mesas, quienes estaban en ellas quedan sin mesa.
    db.prepare('UPDATE participaciones SET mesa = NULL WHERE retiro_id = ? AND mesa > ?').run(r.id, numMesas);
    res.json({ ok: true });
  }));

  app.post('/api/retiros/:id/mesas/proponer', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const out = proponerMesas(db, r, { rehacer: !!req.body?.rehacer, incluirInscritos: !!req.body?.incluirInscritos });
    log(req, 'proponer mesas', 'retiro', r.id, out);
    res.json(out);
  }));

  // Mover a alguien de mesa o de cuarto, o marcar un servidor como soporte.
  app.put('/api/participaciones/:id/logistica', ok((req, res) => {
    const pa = db.prepare('SELECT * FROM participaciones WHERE id = ?').get(Number(req.params.id));
    if (!pa) throw httpError(404, 'Inscripción no encontrada');
    const r = retiroVisible(req, pa.retiro_id);
    const b = req.body || {};
    let { mesa, soporte, habitacion_id: hab, soporte_principal: principal } = pa;
    if (b.mesa !== undefined) {
      mesa = b.mesa === null || b.mesa === '' ? null : Math.round(Number(b.mesa));
      if (mesa !== null && !(mesa >= 1 && mesa <= (r.config.numMesas || 10))) throw httpError(400, 'Esa mesa no existe');
    }
    if (b.soporte !== undefined) {
      soporte = b.soporte ? 1 : 0;
      if (!soporte && pa.rol === 'servidor' && b.mesa === undefined) mesa = null;
    }
    if (b.habitacion_id !== undefined) {
      hab = b.habitacion_id === null || b.habitacion_id === '' ? null : Number(b.habitacion_id);
      if (hab !== null) {
        const h = db.prepare('SELECT * FROM habitaciones WHERE id = ? AND retiro_id = ?').get(hab, r.id);
        if (!h) throw httpError(400, 'Esa habitación no es de este retiro');
      }
    }
    if (b.soporte_principal !== undefined) principal = b.soporte_principal ? 1 : 0;
    if (!soporte || !mesa || mesa !== pa.mesa && b.soporte_principal === undefined) principal = 0;
    tx(db, () => {
      // Un solo soporte 1 por mesa.
      if (principal) db.prepare('UPDATE participaciones SET soporte_principal = 0 WHERE retiro_id = ? AND mesa = ? AND id <> ?').run(r.id, mesa, pa.id);
      db.prepare('UPDATE participaciones SET mesa = ?, soporte = ?, habitacion_id = ?, soporte_principal = ? WHERE id = ?').run(mesa, soporte, hab, principal, pa.id);
    });
    res.json({ ok: true });
  }));

  // Completar el sexo de varias personas a la vez (los formularios viejos no lo preguntaban).
  app.put('/api/personas-sexo', ok((req, res) => {
    const lista = Array.isArray(req.body?.lista) ? req.body.lista.slice(0, 500) : [];
    const f = filtroPersonas(req);
    const visible = db.prepare(`SELECT p.id FROM personas p WHERE p.id = ? AND ${f.sql}`);
    const upd = db.prepare("UPDATE personas SET sexo = ?, actualizado = datetime('now') WHERE id = ?");
    let n = 0;
    tx(db, () => {
      for (const x of lista) {
        if (!['F', 'M'].includes(x.sexo) || !visible.get(Number(x.id), ...f.args)) continue;
        upd.run(x.sexo, Number(x.id)); n++;
      }
    });
    log(req, 'completar sexo', 'personas', null, { n });
    res.json({ actualizadas: n });
  }));

  app.post('/api/retiros/:id/habitaciones', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const nombres = expandirNombres(req.body?.nombres);
    if (!nombres.length) throw httpError(400, 'Escribe los números o nombres de las habitaciones, por ejemplo 202-221, 233');
    const d = leerHab(req.body || {});
    let orden = db.prepare('SELECT COALESCE(MAX(orden), 0) AS o FROM habitaciones WHERE retiro_id = ?').get(r.id).o;
    const ins = db.prepare('INSERT OR IGNORE INTO habitaciones (retiro_id, nombre, ala, capacidad, rol, sexo, orden) VALUES (?, ?, ?, ?, ?, ?, ?)');
    let n = 0;
    tx(db, () => { for (const nombre of nombres) n += Number(ins.run(r.id, nombre, d.ala, d.capacidad, d.rol, d.sexo, ++orden).changes); });
    log(req, 'agregar habitaciones', 'retiro', r.id, { n });
    res.json({ creadas: n, repetidas: nombres.length - n });
  }));

  app.post('/api/retiros/:id/habitaciones/copiar', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const desde = retiroVisible(req, Number(req.body?.desde));
    const n = Number(db.prepare(`INSERT OR IGNORE INTO habitaciones (retiro_id, nombre, ala, capacidad, rol, sexo, orden)
      SELECT ?, nombre, ala, capacidad, rol, sexo, orden FROM habitaciones WHERE retiro_id = ?`).run(r.id, desde.id).changes);
    res.json({ creadas: n });
  }));

  app.post('/api/retiros/:id/habitaciones/proponer', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const out = proponerHabitaciones(db, r, { rehacer: !!req.body?.rehacer, incluirInscritos: !!req.body?.incluirInscritos });
    log(req, 'proponer habitaciones', 'retiro', r.id, { asignados: out.asignados, sinCupo: out.sinCupo.length });
    res.json(out);
  }));

  app.put('/api/habitaciones/:id', ok((req, res) => {
    const h = habitacionVisible(req, Number(req.params.id));
    const d = leerHab(req.body || {}, h);
    const nombre = req.body?.nombre !== undefined ? limpiar(req.body.nombre, 40) || h.nombre : h.nombre;
    try {
      db.prepare('UPDATE habitaciones SET nombre = ?, ala = ?, capacidad = ?, rol = ?, sexo = ? WHERE id = ?').run(nombre, d.ala, d.capacidad, d.rol, d.sexo, h.id);
    } catch { throw httpError(409, `Ya hay una habitación llamada ${nombre}`); }
    res.json({ ok: true });
  }));

  app.delete('/api/habitaciones/:id', ok((req, res) => {
    const h = habitacionVisible(req, Number(req.params.id));
    db.prepare('UPDATE participaciones SET habitacion_id = NULL WHERE habitacion_id = ?').run(h.id);
    db.prepare('DELETE FROM habitaciones WHERE id = ?').run(h.id);
    res.json({ ok: true });
  }));
}
