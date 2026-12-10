// Historial de servicio de cada persona: cuántos retiros ha servido, cuántas veces ha sido soporte de mesa (y soporte 1)
// y qué funciones ha hecho (y de cuáles fue líder). Suma lo que está en la app (otros retiros) y lo anotado de antes de la app.
import { claveFuncion } from './programa.js';

// Retiros que cuentan como "anteriores" a este: ya realizados o con fecha anterior.
const anteriores = `r.id <> :rid AND (r.estado = 'realizado' OR (r.fecha_inicio <> '' AND :ini <> '' AND r.fecha_inicio < :ini))`;

export function historial(db, retiro, personaIds = null) {
  const params = { rid: retiro.id, ini: retiro.fecha_inicio || '' };
  const h = new Map();
  const de = (pid) => {
    if (!h.has(pid)) h.set(pid, { servicios: 0, mesas: 0, principal: 0, funciones: new Map(), serviciosPrevios: 0, mesasPrevias: 0 });
    return h.get(pid);
  };
  const filtro = personaIds ? new Set(personaIds) : null;
  const ok = (pid) => !filtro || filtro.has(pid);
  for (const x of db.prepare(`SELECT pa.persona_id, pa.soporte, pa.soporte_principal, pa.mesa FROM participaciones pa JOIN retiros r ON r.id = pa.retiro_id
      WHERE pa.rol = 'servidor' AND pa.estado <> 'retirado' AND ${anteriores}`).all(params)) {
    if (!ok(x.persona_id)) continue;
    const e = de(x.persona_id);
    e.servicios++;
    if (x.soporte && x.mesa) { e.mesas++; if (x.soporte_principal) e.principal++; }
  }
  const sumar = (pid, funcion, veces, lider) => {
    const e = de(pid);
    const k = claveFuncion(funcion);
    const v = e.funciones.get(k) || { veces: 0, lider: 0 };
    v.veces += veces; v.lider += lider;
    e.funciones.set(k, v);
  };
  for (const x of db.prepare(`SELECT pa.persona_id, f.nombre, fp.lider FROM funcion_personas fp JOIN funciones f ON f.id = fp.funcion_id
      JOIN participaciones pa ON pa.id = fp.participacion_id JOIN retiros r ON r.id = pa.retiro_id
      WHERE pa.estado <> 'retirado' AND ${anteriores}`).all(params)) {
    if (ok(x.persona_id)) sumar(x.persona_id, x.nombre, 1, x.lider ? 1 : 0);
  }
  for (const p of db.prepare('SELECT id, servicios_previos, mesas_previas FROM personas WHERE servicios_previos > 0 OR mesas_previas > 0').all()) {
    if (!ok(p.id)) continue;
    const e = de(p.id);
    e.servicios += p.servicios_previos; e.mesas += p.mesas_previas;
    e.serviciosPrevios = p.servicios_previos; e.mesasPrevias = p.mesas_previas;
  }
  for (const x of db.prepare('SELECT persona_id, funcion, veces, lider FROM experiencia_previa').all()) {
    if (ok(x.persona_id)) sumar(x.persona_id, x.funcion, x.veces, x.lider);
  }
  return { de: (pid) => h.get(pid) || { servicios: 0, mesas: 0, principal: 0, funciones: new Map(), serviciosPrevios: 0, mesasPrevias: 0 } };
}

// Experiencia en una función: veces que la ha hecho y veces que la lideró.
export const experienciaEn = (e, nombreFuncion) => e.funciones.get(claveFuncion(nombreFuncion)) || { veces: 0, lider: 0 };

// Puntaje para ser soporte 1 de mesa: retiros servidos y veces que ya ha sido soporte de mesa.
export const puntajeMesa = (e) => e.servicios + 2 * e.mesas + e.principal;
