// Importa las respuestas de los Google Forms (caminantes o servidores) exportadas a Excel.
import readXlsxFile from 'read-excel-file/node';
import {
  clave, limpiar, nombrePropio, telefono, documento, tipoDocumento, fecha, edadEn,
  textoSalud, siNo, ciudadResidencia, partirNombreCompleto,
} from './normalizar.js';
import { tx } from './db.js';
import { recalcularEstados } from './pagos.js';

// Decide qué columna es qué a partir de los encabezados del formulario.
export function mapearEncabezados(headers) {
  const map = { contactos: [], abonos: [] };
  let enContactos = false;
  let contacto = null;
  headers.forEach((raw, i) => {
    const h = clave(raw);
    if (!h) return;
    const esNombreCompleto = /^nombre s y apellidos?|^nombres? y apellidos?/.test(h);
    if (h.startsWith('marca temporal')) map.registro = i;
    else if (esNombreCompleto && enContactos) {
      contacto = { nombre: i };
      map.contactos.push(contacto);
    } else if (esNombreCompleto && map.nombres === undefined) map.nombreCompleto = i;
    else if (/^nombre s$|^nombres?$/.test(h)) map.nombres = i;
    else if (h.startsWith('apellido')) map.apellidos = i;
    else if (h.startsWith('apodo')) map.apodo = i;
    else if (h === 'edad' || h.startsWith('edad ')) map.edad = i;
    else if (h.startsWith('fecha de nacimiento')) map.fechaNac = i;
    else if (h.startsWith('el celular que ingreso')) map.celularPropio = i;
    else if (h.startsWith('celular')) {
      if (contacto && contacto.celular === undefined) contacto.celular = i;
      else if (map.celular === undefined) map.celular = i;
    } else if (h.startsWith('parentesco') || h.startsWith('parentezco')) {
      if (contacto && contacto.parentesco === undefined) contacto.parentesco = i;
    } else if (h.startsWith('direccion')) map.direccion = i;
    else if (h === 'ciudad' || h.startsWith('ciudad ')) map.ciudad = i;
    else if (h.startsWith('correo')) map.correo = i;
    else if (h.startsWith('tipo de documento')) map.tipoDoc = i;
    else if (/^(numero|n) de documento|^n de documento|documento/.test(h)) map.numDoc = i;
    else if (h.startsWith('talla')) map.talla = i;
    else if (h.startsWith('eres alergico')) map.alergico = i;
    else if (h.startsWith('a que')) map.alergias = i;
    else if (h.startsWith('consumes')) map.tomaMed = i;
    else if (h.startsWith('cual')) { map.medicamentos = i; enContactos = true; }
    else if (h.startsWith('padres separados')) map.padresSeparados = i;
    else if (h.includes('sorpresa')) map.sorpresa = i;
    else if (h.startsWith('abono')) map.abonos.push(i);
    else if (h === 'total') map.total = i;
  });
  map.tipo = map.padresSeparados !== undefined || map.sorpresa !== undefined || map.apellidos !== undefined
    ? 'caminantes' : 'servidores';
  return map;
}

const v = (row, i) => (i === undefined ? null : row[i]);

export function filaAPersona(row, map, refFecha) {
  const avisos = [];
  let nombres; let apellidos;
  if (map.nombreCompleto !== undefined) ({ nombres, apellidos } = partirNombreCompleto(v(row, map.nombreCompleto)));
  else { nombres = nombrePropio(v(row, map.nombres)); apellidos = nombrePropio(v(row, map.apellidos)); }

  const fechaNac = fecha(v(row, map.fechaNac));
  const edadForm = Number(v(row, map.edad)) || null;
  const edadCalc = edadEn(fechaNac, refFecha);
  if (fechaNac && edadForm && edadCalc !== null && Math.abs(edadCalc - edadForm) > 1) {
    avisos.push(`La fecha de nacimiento (${fechaNac}) no coincide con la edad escrita (${edadForm})`);
  }
  if (map.nombreCompleto !== undefined) avisos.push('Revisa la separación entre nombres y apellidos');

  const alergico = siNo(v(row, map.alergico));
  const tomaMed = siNo(v(row, map.tomaMed));
  const persona = {
    nombres,
    apellidos,
    apodo: limpiar(v(row, map.apodo), 60),
    fecha_nac: fechaNac,
    celular: telefono(v(row, map.celular)),
    celular_propio: map.celularPropio === undefined ? 1 : (siNo(v(row, map.celularPropio)) ?? 1),
    correo: limpiar(v(row, map.correo), 120).toLowerCase(),
    direccion: limpiar(v(row, map.direccion), 200),
    ciudad_residencia: ciudadResidencia(v(row, map.ciudad)),
    tipo_doc: tipoDocumento(v(row, map.tipoDoc)),
    num_doc: documento(v(row, map.numDoc)),
    talla: limpiar(v(row, map.talla), 10).toUpperCase(),
    alergias: alergico === 0 ? '' : textoSalud(v(row, map.alergias)),
    medicamentos: tomaMed === 0 && !textoSalud(v(row, map.medicamentos)) ? '' : textoSalud(v(row, map.medicamentos)),
    padres_separados: map.padresSeparados === undefined ? null : siNo(v(row, map.padresSeparados)),
  };
  const contactos = map.contactos
    .map((c, orden) => ({
      nombre: nombrePropio(v(row, c.nombre)),
      celular: telefono(v(row, c.celular)),
      parentesco: nombrePropio(v(row, c.parentesco)),
      orden,
    }))
    .filter((c) => c.nombre || c.celular);
  // Quita contactos repetidos (mismo celular).
  const vistos = new Set();
  const contactosUnicos = contactos.filter((c) => {
    const k = c.celular || c.nombre;
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
  const abonos = map.abonos.map((i) => Number(row[i]) || 0).filter((n) => n > 0);
  const registro = v(row, map.registro);
  const participacion = {
    sorpresa: map.sorpresa === undefined ? 0 : (siNo(v(row, map.sorpresa)) ? 1 : 0),
    datos: {
      registro: registro instanceof Date ? registro.toISOString() : limpiar(registro, 40),
      ...(abonos.length ? { abonosImportados: abonos } : {}),
    },
  };
  if (!persona.num_doc) avisos.push('Sin número de documento');
  if (!persona.fecha_nac) avisos.push('Sin fecha de nacimiento');
  return { persona, contactos: contactosUnicos, participacion, avisos };
}

export async function leerExcel(buffer) {
  const rows = await readXlsxFile(buffer);
  const headerIdx = rows.findIndex((r) => r.filter((c) => c !== null && c !== '').length >= 5);
  if (headerIdx < 0) throw new Error('No encontré los encabezados del formulario');
  const headers = rows[headerIdx];
  const datos = rows.slice(headerIdx + 1)
    .map((r, i) => ({ fila: headerIdx + i + 2, r }))
    .filter(({ r }) => r.some((c) => c !== null && c !== ''));
  return { headers, datos };
}

const claveNombre = (p) => clave(`${p.nombres} ${p.apellidos} ${p.fecha_nac}`);

// Arma la vista previa: qué personas son nuevas, cuáles ya existen y qué errores hay.
export function vistaPrevia(db, { headers, datos }, retiro, tipoForzado) {
  const map = mapearEncabezados(headers);
  const tipo = tipoForzado || map.tipo;
  const rol = tipo === 'caminantes' ? 'caminante' : 'servidor';
  if (map.nombres === undefined && map.nombreCompleto === undefined) {
    throw new Error('El archivo no tiene una columna de nombres reconocible');
  }
  const porDoc = db.prepare('SELECT id, nombres, apellidos FROM personas WHERE num_doc = ?');
  const porNombre = db.prepare(`SELECT id, nombres, apellidos, fecha_nac FROM personas WHERE fecha_nac = ? AND fecha_nac <> ''`);
  const caminanteEn = db.prepare(`
    SELECT r.numero, c.nombre AS ciudad, r.id AS retiro_id FROM participaciones pa
    JOIN retiros r ON r.id = pa.retiro_id JOIN ciudades c ON c.id = r.ciudad_id
    WHERE pa.persona_id = ? AND pa.rol = 'caminante' AND pa.estado = 'confirmado'`);
  const refFecha = retiro.fecha_inicio ? new Date(`${retiro.fecha_inicio}T00:00:00Z`) : new Date();
  const enArchivo = new Map();
  const filas = datos.map(({ fila, r }) => {
    const out = { fila, ...filaAPersona(r, map, refFecha), rol, existente: null, error: null };
    const p = out.persona;
    if (!p.nombres) { out.error = 'Fila sin nombre'; return out; }
    const k = p.num_doc || claveNombre(p);
    if (enArchivo.has(k)) { out.error = `Repetido en el archivo (igual a la fila ${enArchivo.get(k)})`; return out; }
    enArchivo.set(k, fila);
    let ex = p.num_doc ? porDoc.get(p.num_doc) : null;
    if (ex) out.existente = { id: ex.id, nombre: `${ex.nombres} ${ex.apellidos}`, por: 'documento' };
    else if (p.fecha_nac) {
      ex = porNombre.all(p.fecha_nac).find((x) => claveNombre(x) === claveNombre(p));
      if (ex) out.existente = { id: ex.id, nombre: `${ex.nombres} ${ex.apellidos}`, por: 'nombre y fecha de nacimiento' };
    }
    if (out.existente && rol === 'caminante') {
      const previo = caminanteEn.get(out.existente.id);
      if (previo && previo.retiro_id !== retiro.id) {
        out.error = `Ya fue caminante en el retiro ${previo.numero} de ${previo.ciudad}`;
      }
    }
    return out;
  });
  const valorRetiro = Number((typeof retiro.config === 'string' ? JSON.parse(retiro.config) : retiro.config || {}).valorRetiro) || 0;
  for (const f of filas) { f.abonado = abonado(f); f.pagoCompleto = rol === 'caminante' && !f.error && pagoCompleto(f, retiro); }
  return {
    tipo,
    rol,
    valorRetiro,
    pagaronTodo: filas.filter((f) => f.pagoCompleto).length,
    total: filas.length,
    nuevas: filas.filter((f) => !f.error && !f.existente).length,
    existentes: filas.filter((f) => !f.error && f.existente).length,
    conError: filas.filter((f) => f.error).length,
    filas,
  };
}

const CAMPOS = ['nombres', 'apellidos', 'apodo', 'fecha_nac', 'celular', 'celular_propio', 'correo', 'direccion',
  'ciudad_residencia', 'tipo_doc', 'num_doc', 'talla', 'alergias', 'medicamentos', 'padres_separados'];

export const abonado = (f) => (f.participacion?.datos?.abonosImportados || []).reduce((a, b) => a + b, 0);
export const pagoCompleto = (f, retiro) => {
  const valor = Number(JSON.parse(typeof retiro.config === 'string' ? retiro.config : JSON.stringify(retiro.config || {})).valorRetiro) || 0;
  return valor > 0 && abonado(f) >= valor;
};

// Guarda las filas aprobadas de la vista previa.
export function confirmarImportacion(db, retiro, filas, usuarioId) {
  const insP = db.prepare(`INSERT INTO personas (${CAMPOS.join(', ')}, parroquia_id) VALUES (${CAMPOS.map(() => '?').join(', ')}, ?)`);
  const delC = db.prepare('DELETE FROM contactos WHERE persona_id = ?');
  const insC = db.prepare('INSERT INTO contactos (persona_id, nombre, celular, parentesco, orden) VALUES (?, ?, ?, ?, ?)');
  const getPa = db.prepare('SELECT id, datos, estado FROM participaciones WHERE persona_id = ? AND retiro_id = ?');
  const insPa = db.prepare('INSERT INTO participaciones (persona_id, retiro_id, rol, estado, sorpresa, datos) VALUES (?, ?, ?, ?, ?, ?)');
  const updPa = db.prepare('UPDATE participaciones SET sorpresa = ?, datos = ?, estado = ? WHERE id = ?');
  const log = db.prepare('INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle) VALUES (?, ?, ?, ?, ?)');
  const delPagosForm = db.prepare(`DELETE FROM pagos WHERE retiro_id = ? AND persona_id = ? AND concepto = 'retiro' AND medio = 'formulario'`);
  const insPago = db.prepare(`INSERT INTO pagos (retiro_id, persona_id, concepto, valor, medio, nota, usuario_id) VALUES (?, ?, 'retiro', ?, 'formulario', ?, ?)`);
  let creadas = 0; let actualizadas = 0; let confirmados = 0;
  tx(db, () => {
    for (const f of filas) {
      if (f.error) continue;
      const p = { ...f.persona, num_doc: f.persona.num_doc || null };
      let id = f.existente?.id;
      if (id) {
        // Lo que trae el formulario es más reciente: actualiza los campos que vienen con dato.
        const cambios = CAMPOS.filter((c) => p[c] !== '' && p[c] !== null && p[c] !== undefined);
        if (cambios.length) {
          db.prepare(`UPDATE personas SET ${cambios.map((c) => `${c} = ?`).join(', ')}, parroquia_id = COALESCE(parroquia_id, ?), actualizado = datetime('now') WHERE id = ?`)
            .run(...cambios.map((c) => p[c]), retiro.parroquia_id, id);
        }
        actualizadas++;
      } else {
        id = Number(insP.run(...CAMPOS.map((c) => p[c] ?? null), retiro.parroquia_id).lastInsertRowid);
        creadas++;
      }
      if (f.contactos?.length) {
        delC.run(id);
        f.contactos.forEach((c, i) => insC.run(id, c.nombre, c.celular, c.parentesco, i));
      }
      const { abonosImportados = [], ...datos } = f.participacion.datos;
      const pa = getPa.get(id, retiro.id);
      if (pa) {
        updPa.run(f.participacion.sorpresa, JSON.stringify({ ...JSON.parse(pa.datos), ...datos }), pa.estado, pa.id);
      } else {
        insPa.run(id, retiro.id, f.rol, 'inscrito', f.participacion.sorpresa, JSON.stringify(datos));
      }
      // Los abonos del formulario pasan a pagos (medio "formulario"); al reimportar se reemplazan, los pagos registrados a mano se quedan.
      if (f.rol === 'caminante') {
        delPagosForm.run(retiro.id, id);
        abonosImportados.forEach((valor, k) => insPago.run(retiro.id, id, valor, `Abono ${k + 1} del formulario`, usuarioId));
      }
    }
    recalcularEstados(db, retiro);
    confirmados = db.prepare(`SELECT COUNT(*) AS n FROM participaciones WHERE retiro_id = ? AND rol = 'caminante' AND estado = 'confirmado'`).get(retiro.id).n;
    log.run(usuarioId, 'importar', 'retiro', retiro.id, JSON.stringify({ creadas, actualizadas, confirmados }));
  });
  return { creadas, actualizadas, confirmados };
}
