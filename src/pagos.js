// Pagos del retiro, cobros y pedidos de prendas.
import { limpiar, fecha } from './normalizar.js';
import { tx } from './db.js';

const cfg = (r) => (typeof r.config === 'string' ? JSON.parse(r.config) : r.config || {});

// Un caminante cuenta ("confirmado") solo cuando sus pagos del retiro cubren el valor completo.
// Quien consta que asistió (mesas de un retiro realizado) también cuenta. No toca a quien se marcó que no va. Si ya está confirmado como caminante en otro retiro, queda inscrito.
export function recalcularEstados(db, retiro, personaId = null) {
  const valor = Number(cfg(retiro).valorRetiro) || 0;
  const filas = db.prepare(`SELECT pa.id, pa.persona_id, pa.estado, pa.asistio,
      COALESCE((SELECT SUM(valor) FROM pagos g WHERE g.retiro_id = pa.retiro_id AND g.persona_id = pa.persona_id AND g.concepto = 'retiro'), 0) AS pagado
    FROM participaciones pa WHERE pa.retiro_id = ? AND pa.rol = 'caminante' AND pa.estado <> 'retirado'
    ${personaId ? 'AND pa.persona_id = ?' : ''}`).all(...(personaId ? [retiro.id, personaId] : [retiro.id]));
  const upd = db.prepare('UPDATE participaciones SET estado = ? WHERE id = ?');
  const conflictos = [];
  for (const f of filas) {
    const nuevo = f.asistio || (valor > 0 && f.pagado >= valor) ? 'confirmado' : 'inscrito';
    if (nuevo === f.estado) continue;
    try { upd.run(nuevo, f.id); } catch { conflictos.push(f.persona_id); }
  }
  return conflictos;
}

export function rutasPagos(app, { db, ok, httpError, log, retiroVisible }) {
  const enRetiro = (retiroId, personaId) => db.prepare('SELECT * FROM participaciones WHERE retiro_id = ? AND persona_id = ?').get(retiroId, personaId);

  // Estado de cuenta del retiro: cada persona con lo que debe del retiro y de prendas.
  app.get('/api/retiros/:id/cuentas', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const valor = Number(r.config.valorRetiro) || 0;
    const personas = db.prepare(`SELECT pa.id AS participacion_id, pa.rol, pa.estado, pa.sorpresa, p.id, p.nombres, p.apellidos, p.apodo, p.celular,
        COALESCE((SELECT SUM(valor) FROM pagos g WHERE g.retiro_id = pa.retiro_id AND g.persona_id = p.id AND g.concepto = 'retiro'), 0) AS pagado_retiro,
        COALESCE((SELECT SUM(valor) FROM pagos g WHERE g.retiro_id = pa.retiro_id AND g.persona_id = p.id AND g.concepto = 'prendas'), 0) AS pagado_prendas,
        COALESCE((SELECT SUM(cantidad * precio) FROM pedidos d WHERE d.retiro_id = pa.retiro_id AND d.persona_id = p.id), 0) AS total_prendas
      FROM participaciones pa JOIN personas p ON p.id = pa.persona_id
      WHERE pa.retiro_id = ? AND pa.estado <> 'retirado' ORDER BY p.nombres, p.apellidos`).all(r.id);
    const contacto = db.prepare('SELECT nombre, celular, parentesco FROM contactos WHERE persona_id = ? ORDER BY orden LIMIT 1');
    for (const x of personas) {
      x.debe_retiro = x.rol === 'caminante' ? Math.max(0, valor - x.pagado_retiro) : 0;
      x.debe_prendas = Math.max(0, x.total_prendas - x.pagado_prendas);
      x.acudiente = contacto.get(x.id) || null;
      // Retiro sorpresa: no se muestra el celular del caminante para que nadie lo llame por error.
      if (x.sorpresa) x.celular = '';
    }
    const total = (k) => personas.reduce((a, x) => a + x[k], 0);
    res.json({
      valorRetiro: valor,
      moneda: r.config.moneda || r.moneda,
      personas,
      resumen: {
        recaudadoRetiro: total('pagado_retiro'),
        esperadoRetiro: personas.filter((x) => x.rol === 'caminante').length * valor,
        porCobrarRetiro: total('debe_retiro'),
        recaudadoPrendas: total('pagado_prendas'),
        totalPrendas: total('total_prendas'),
        porCobrarPrendas: total('debe_prendas'),
      },
    });
  }));

  app.get('/api/retiros/:id/pagos', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const pid = Number(req.query.persona);
    res.json(db.prepare(`SELECT g.*, u.nombre AS registro FROM pagos g LEFT JOIN usuarios u ON u.id = g.usuario_id
      WHERE g.retiro_id = ? ${pid ? 'AND g.persona_id = ?' : ''} ORDER BY g.fecha DESC, g.id DESC`).all(...(pid ? [r.id, pid] : [r.id])));
  }));

  app.post('/api/retiros/:id/pagos', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const b = req.body || {};
    const pid = Number(b.persona_id);
    if (!enRetiro(r.id, pid)) throw httpError(400, 'Esa persona no está inscrita en este retiro');
    const valor = Math.round(Number(b.valor));
    if (!(valor > 0)) throw httpError(400, 'Escribe un valor mayor que cero');
    const concepto = b.concepto === 'prendas' ? 'prendas' : 'retiro';
    const out = tx(db, () => {
      const id = Number(db.prepare('INSERT INTO pagos (retiro_id, persona_id, concepto, valor, fecha, medio, nota, usuario_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(r.id, pid, concepto, valor, fecha(b.fecha) || new Date().toISOString().slice(0, 10), limpiar(b.medio, 40), limpiar(b.nota, 200), req.user.id).lastInsertRowid);
      return { id, conflictos: recalcularEstados(db, r, pid) };
    });
    log(req, 'pago', 'retiro', r.id, { persona: pid, valor, concepto });
    res.json({ id: out.id, aviso: out.conflictos.length ? 'Pagó todo, pero ya está confirmado como caminante en otro retiro, así que queda inscrito aquí.' : null });
  }));

  app.delete('/api/pagos/:id', ok((req, res) => {
    const g = db.prepare('SELECT * FROM pagos WHERE id = ?').get(Number(req.params.id));
    if (!g) throw httpError(404, 'Pago no encontrado');
    const r = retiroVisible(req, g.retiro_id);
    tx(db, () => { db.prepare('DELETE FROM pagos WHERE id = ?').run(g.id); recalcularEstados(db, r, g.persona_id); });
    log(req, 'borrar pago', 'retiro', r.id, { persona: g.persona_id, valor: g.valor, concepto: g.concepto });
    res.json({ ok: true });
  }));

  // ---------- Prendas ----------
  app.get('/api/retiros/:id/pedidos', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const pedidos = db.prepare(`SELECT d.*, p.nombres, p.apellidos FROM pedidos d JOIN personas p ON p.id = d.persona_id
      WHERE d.retiro_id = ? ORDER BY p.nombres, p.apellidos, d.id`).all(r.id);
    // Totales para mandar a hacer: por prenda, color y talla.
    const totales = db.prepare(`SELECT prenda, color, talla, SUM(cantidad) AS cantidad, SUM(cantidad * precio) AS valor FROM pedidos
      WHERE retiro_id = ? GROUP BY prenda, color, talla ORDER BY prenda, color, talla`).all(r.id);
    res.json({ prendas: r.config.prendas || [], moneda: r.config.moneda || r.moneda, pedidos, totales });
  }));

  app.post('/api/retiros/:id/pedidos', ok((req, res) => {
    const r = retiroVisible(req, Number(req.params.id));
    const b = req.body || {};
    const pid = Number(b.persona_id);
    if (!enRetiro(r.id, pid)) throw httpError(400, 'Esa persona no está inscrita en este retiro');
    const prenda = (r.config.prendas || []).find((x) => x.nombre === b.prenda);
    if (!prenda) throw httpError(400, 'Escoge una prenda del catálogo del retiro');
    const cantidad = Math.max(1, Math.min(20, Math.round(Number(b.cantidad) || 1)));
    const id = Number(db.prepare('INSERT INTO pedidos (retiro_id, persona_id, prenda, color, talla, cantidad, precio) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(r.id, pid, prenda.nombre, limpiar(b.color, 30), limpiar(b.talla, 10).toUpperCase(), cantidad, prenda.precio || 0).lastInsertRowid);
    log(req, 'pedido', 'retiro', r.id, { persona: pid, prenda: prenda.nombre, cantidad });
    res.json({ id });
  }));

  app.delete('/api/pedidos/:id', ok((req, res) => {
    const d = db.prepare('SELECT * FROM pedidos WHERE id = ?').get(Number(req.params.id));
    if (!d) throw httpError(404, 'Pedido no encontrado');
    retiroVisible(req, d.retiro_id);
    db.prepare('DELETE FROM pedidos WHERE id = ?').run(d.id);
    res.json({ ok: true });
  }));

}
