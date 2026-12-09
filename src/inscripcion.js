// Inscripción en línea (reemplaza los Google Forms): un enlace por retiro, con rol caminante o servidor.
import { limpiar, nombrePropio, telefono, documento, tipoDocumento, fecha, edadEn, siNo } from './normalizar.js';
import { tx } from './db.js';
import { recalcularEstados } from './pagos.js';

const ROLES = { c: 'caminante', s: 'servidor' };
const cfg = (r) => (typeof r.config === 'string' ? JSON.parse(r.config) : r.config || {});

export function rutasInscripcion(app, { db, ok, httpError, limiter }) {
  function retiroPorCodigo(codigo, rolCorto) {
    const rol = ROLES[rolCorto];
    const r = codigo && db.prepare(`SELECT r.*, c.nombre AS ciudad, c.moneda AS moneda_ciudad, pq.nombre AS parroquia FROM retiros r
      JOIN ciudades c ON c.id = r.ciudad_id JOIN parroquias pq ON pq.id = r.parroquia_id WHERE r.codigo = ?`).get(String(codigo));
    if (!r || !rol) throw httpError(404, 'Este enlace de inscripción no existe');
    if (!r.inscripciones) throw httpError(410, 'Las inscripciones para este retiro están cerradas');
    return { r: { ...r, config: cfg(r) }, rol };
  }

  app.get('/api/publico/inscripcion/:codigo/:rol', limiter, ok((req, res) => {
    const { r, rol } = retiroPorCodigo(req.params.codigo, req.params.rol);
    const c = r.config;
    res.json({
      rol,
      retiro: { numero: r.numero, ciudad: r.ciudad, parroquia: r.parroquia, fecha_inicio: r.fecha_inicio, fecha_fin: r.fecha_fin, lugar: r.lugar },
      valorRetiro: rol === 'caminante' ? c.valorRetiro : null,
      moneda: c.moneda || r.moneda_ciudad,
      edadMin: rol === 'caminante' ? c.edadCaminanteMin : c.edadServidorMin,
      edadMax: rol === 'caminante' ? c.edadCaminanteMax : c.edadServidorMax,
      tallas: [...new Set((c.prendas || []).flatMap((p) => p.tallas || []))],
      prendas: rol === 'servidor' ? (c.prendas || []) : [],
      pedidosAbiertos: !!r.pedidos_abiertos && (c.prendas || []).length > 0,
    });
  }));

  // ---------- Enlace aparte para pedir prendas ----------
  // La persona se identifica con documento y fecha de nacimiento, y debe estar inscrita en el retiro.
  function retiroPrendas(codigo) {
    const r = codigo && db.prepare(`SELECT r.*, c.nombre AS ciudad, c.moneda AS moneda_ciudad, pq.nombre AS parroquia FROM retiros r
      JOIN ciudades c ON c.id = r.ciudad_id JOIN parroquias pq ON pq.id = r.parroquia_id WHERE r.codigo = ?`).get(String(codigo));
    if (!r) throw httpError(404, 'Este enlace no existe');
    if (!r.pedidos_abiertos) throw httpError(410, 'Los pedidos de prendas para este retiro están cerrados');
    return { ...r, config: cfg(r) };
  }
  function quien(r, b) {
    const doc = documento(b.num_doc);
    const nac = fecha(b.fecha_nac);
    if (!doc || !nac) throw httpError(400, 'Escribe tu documento y tu fecha de nacimiento');
    const p = db.prepare(`SELECT p.id, p.nombres, p.apodo FROM personas p JOIN participaciones pa ON pa.persona_id = p.id
      WHERE p.num_doc = ? AND p.fecha_nac = ? AND pa.retiro_id = ? AND pa.estado <> 'retirado'`).get(doc, nac, r.id);
    if (!p) throw httpError(404, 'No te encontramos en este retiro. Revisa los datos o inscríbete primero.');
    return p;
  }
  const misPedidos = (r, pid) => db.prepare('SELECT prenda, color, talla, cantidad, precio FROM pedidos WHERE retiro_id = ? AND persona_id = ? ORDER BY id').all(r.id, pid);

  app.get('/api/publico/prendas/:codigo', limiter, ok((req, res) => {
    const r = retiroPrendas(req.params.codigo);
    res.json({ retiro: { numero: r.numero, ciudad: r.ciudad, parroquia: r.parroquia, fecha_inicio: r.fecha_inicio },
      moneda: r.config.moneda || r.moneda_ciudad, prendas: r.config.prendas || [] });
  }));

  app.post('/api/publico/prendas/:codigo/consultar', limiter, ok((req, res) => {
    const r = retiroPrendas(req.params.codigo);
    const p = quien(r, req.body || {});
    res.json({ nombre: p.apodo || p.nombres.split(' ')[0], pedidos: misPedidos(r, p.id) });
  }));

  app.post('/api/publico/prendas/:codigo', limiter, ok((req, res) => {
    const r = retiroPrendas(req.params.codigo);
    const b = req.body || {};
    const p = quien(r, b);
    const pedidos = (Array.isArray(b.pedidos) ? b.pedidos : []).slice(0, 10).map((x) => {
      const prenda = (r.config.prendas || []).find((y) => y.nombre === x.prenda);
      const cantidad = Math.round(Number(x.cantidad) || 0);
      return prenda && cantidad > 0 ? { prenda: prenda.nombre, color: limpiar(x.color, 30), talla: limpiar(x.talla, 10).toUpperCase(), cantidad: Math.min(cantidad, 10), precio: prenda.precio || 0 } : null;
    }).filter(Boolean);
    tx(db, () => {
      db.prepare('DELETE FROM pedidos WHERE retiro_id = ? AND persona_id = ?').run(r.id, p.id);
      const ins = db.prepare('INSERT INTO pedidos (retiro_id, persona_id, prenda, color, talla, cantidad, precio) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const x of pedidos) ins.run(r.id, p.id, x.prenda, x.color, x.talla, x.cantidad, x.precio);
      db.prepare('INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle) VALUES (NULL, ?, ?, ?, ?)')
        .run('pedido en linea', 'retiro', r.id, JSON.stringify({ persona: p.id, n: pedidos.length }));
    });
    res.json({ ok: true, nombre: p.apodo || p.nombres.split(' ')[0], total: pedidos.reduce((a, x) => a + x.cantidad * x.precio, 0), pedidos: misPedidos(r, p.id) });
  }));

  app.post('/api/publico/inscripcion/:codigo/:rol', limiter, ok((req, res) => {
    const { r, rol } = retiroPorCodigo(req.params.codigo, req.params.rol);
    const b = req.body || {};
    if (!b.autorizaDatos) throw httpError(400, 'Debes autorizar el tratamiento de datos para inscribirte');
    const p = {
      nombres: nombrePropio(b.nombres),
      apellidos: nombrePropio(b.apellidos),
      apodo: limpiar(b.apodo, 60),
      sexo: ['F', 'M'].includes(b.sexo) ? b.sexo : '',
      fecha_nac: fecha(b.fecha_nac),
      celular: telefono(b.celular),
      celular_propio: b.celular_propio === false || b.celular_propio === 'no' ? 0 : 1,
      correo: limpiar(b.correo, 120).toLowerCase(),
      direccion: limpiar(b.direccion, 200),
      ciudad_residencia: nombrePropio(b.ciudad_residencia),
      tipo_doc: tipoDocumento(b.tipo_doc),
      num_doc: documento(b.num_doc),
      talla: limpiar(b.talla, 10).toUpperCase(),
      alergias: limpiar(b.alergias, 300),
      medicamentos: limpiar(b.medicamentos, 300),
      padres_separados: rol === 'caminante' ? siNo(b.padres_separados) : null,
    };
    if (!p.nombres || !p.apellidos) throw httpError(400, 'Escribe tus nombres y apellidos');
    if (!p.num_doc) throw httpError(400, 'Escribe tu número de documento');
    if (!p.fecha_nac) throw httpError(400, 'Escribe tu fecha de nacimiento');
    if (!p.sexo) throw httpError(400, 'Escoge si eres hombre o mujer');
    if (!p.celular) throw httpError(400, 'Escribe un número de celular');
    const ref = r.fecha_inicio ? new Date(`${r.fecha_inicio}T00:00:00Z`) : new Date();
    const edad = edadEn(p.fecha_nac, ref);
    const c = r.config;
    const [min, max] = rol === 'caminante' ? [c.edadCaminanteMin, c.edadCaminanteMax] : [c.edadServidorMin, c.edadServidorMax];
    if (edad === null || edad < 5 || edad > 100) throw httpError(400, 'Revisa la fecha de nacimiento');
    if ((min && edad < min) || (max && edad > max)) {
      throw httpError(400, `La edad para ${rol === 'caminante' ? 'caminantes' : 'servidores'} de este retiro es de ${min} a ${max} años. Habla con un coordinador.`);
    }
    const contactos = (Array.isArray(b.contactos) ? b.contactos : []).slice(0, 3)
      .map((x, orden) => ({ nombre: nombrePropio(x.nombre), celular: telefono(x.celular), parentesco: nombrePropio(x.parentesco), orden }))
      .filter((x) => x.nombre && x.celular);
    if (!contactos.length) throw httpError(400, 'Escribe al menos un contacto de emergencia con su celular');
    const sorpresa = rol === 'caminante' && (b.sorpresa === true || b.sorpresa === 'si') ? 1 : 0;
    const pedidos = rol === 'servidor' ? (Array.isArray(b.pedidos) ? b.pedidos : []).slice(0, 10).map((x) => {
      const prenda = (c.prendas || []).find((y) => y.nombre === x.prenda);
      const cantidad = Math.round(Number(x.cantidad) || 0);
      return prenda && cantidad > 0 ? { prenda: prenda.nombre, color: limpiar(x.color, 30), talla: limpiar(x.talla, 10).toUpperCase(), cantidad: Math.min(cantidad, 10), precio: prenda.precio || 0 } : null;
    }).filter(Boolean) : [];

    const resultado = tx(db, () => {
      const existente = db.prepare('SELECT id FROM personas WHERE num_doc = ?').get(p.num_doc);
      let id = existente?.id;
      if (rol === 'caminante' && id) {
        const previo = db.prepare(`SELECT pa.retiro_id FROM participaciones pa WHERE pa.persona_id = ? AND pa.rol = 'caminante' AND pa.estado = 'confirmado'`).get(id);
        if (previo && previo.retiro_id !== r.id) throw httpError(409, 'Según nuestros registros ya hiciste el retiro. Si crees que es un error, habla con un coordinador.');
      }
      const cols = Object.keys(p);
      if (id) {
        // Por seguridad, un enlace público solo llena datos que estaban vacíos: no cambia lo que ya existe
        // (cualquiera que sepa un documento podría intentarlo). Lo que escribió queda en la inscripción para que el coordinador lo revise.
        const cambios = cols.filter((k) => p[k] !== '' && p[k] !== null);
        db.prepare(`UPDATE personas SET ${cambios.map((k) => `${k} = CASE WHEN ${k} IS NULL OR ${k} = '' THEN ? ELSE ${k} END`).join(', ')},
          parroquia_id = COALESCE(parroquia_id, ?), actualizado = datetime('now') WHERE id = ?`)
          .run(...cambios.map((k) => p[k]), r.parroquia_id, id);
      } else {
        id = Number(db.prepare(`INSERT INTO personas (${cols.join(', ')}, parroquia_id) VALUES (${cols.map(() => '?').join(', ')}, ?)`)
          .run(...cols.map((k) => p[k]), r.parroquia_id).lastInsertRowid);
      }
      const tieneContactos = db.prepare('SELECT COUNT(*) AS n FROM contactos WHERE persona_id = ?').get(id).n > 0;
      if (!tieneContactos) for (const x of contactos) db.prepare('INSERT INTO contactos (persona_id, nombre, celular, parentesco, orden) VALUES (?, ?, ?, ?, ?)').run(id, x.nombre, x.celular, x.parentesco, x.orden);
      const pa = db.prepare('SELECT * FROM participaciones WHERE persona_id = ? AND retiro_id = ?').get(id, r.id);
      const datos = { inscripcionEnLinea: new Date().toISOString(), autorizaDatos: true,
        ...(existente ? { datosEnviados: { ...p, contactos } } : {}), ...(limpiar(b.mensaje, 300) ? { mensaje: limpiar(b.mensaje, 300) } : {}) };
      if (pa) {
        if (pa.rol !== rol) throw httpError(409, `Ya estás inscrito en este retiro como ${pa.rol}. Habla con un coordinador.`);
        db.prepare('UPDATE participaciones SET sorpresa = MAX(sorpresa, ?), datos = ?, estado = CASE WHEN estado = \'retirado\' THEN \'inscrito\' ELSE estado END WHERE id = ?')
          .run(sorpresa, JSON.stringify({ ...JSON.parse(pa.datos), ...datos }), pa.id);
      } else {
        db.prepare(`INSERT INTO participaciones (persona_id, retiro_id, rol, estado, sorpresa, datos) VALUES (?, ?, ?, 'inscrito', ?, ?)`)
          .run(id, r.id, rol, sorpresa, JSON.stringify(datos));
      }
      if (rol === 'servidor' && pedidos.length) {
        db.prepare('DELETE FROM pedidos WHERE retiro_id = ? AND persona_id = ?').run(r.id, id);
        for (const x of pedidos) db.prepare('INSERT INTO pedidos (retiro_id, persona_id, prenda, color, talla, cantidad, precio) VALUES (?, ?, ?, ?, ?, ?, ?)').run(r.id, id, x.prenda, x.color, x.talla, x.cantidad, x.precio);
      }
      if (rol === 'caminante') recalcularEstados(db, r, id);
      db.prepare('INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle) VALUES (NULL, ?, ?, ?, ?)')
        .run('inscripcion en linea', 'retiro', r.id, JSON.stringify({ persona: id, rol }));
      return { nuevo: !existente };
    });
    res.json({
      ok: true,
      nombre: p.apodo || p.nombres.split(' ')[0],
      totalPrendas: pedidos.reduce((a, x) => a + x.cantidad * x.precio, 0),
      ...resultado,
    });
  }));
}
