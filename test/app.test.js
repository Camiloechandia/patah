import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';

async function arrancar() {
  const { app } = createApp({ dbFile: ':memory:' });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const cliente = () => {
    let cookie = '';
    return async (method, url, body) => {
      const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
      const sc = res.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      return { status: res.status, data: await res.json() };
    };
  };
  return { server, cliente };
}

test('configuración inicial, permisos por parroquia y regla de un solo retiro como caminante', async () => {
  const { server, cliente } = await arrancar();
  try {
    const admin = cliente();
    assert.equal((await admin('GET', '/api/estado')).data.necesitaConfiguracion, true);
    assert.equal((await admin('POST', '/api/configuracion-inicial', { nombre: 'Admin', email: 'a@x.co', password: '12345678' })).status, 200);
    assert.equal((await admin('POST', '/api/configuracion-inicial', { nombre: 'B', email: 'b@x.co', password: '12345678' })).status, 409);

    const ciudades = (await admin('GET', '/api/ciudades')).data;
    assert.deepEqual(ciudades.map((c) => c.nombre).sort(), ['Bogotá', 'Cúcuta', 'Guatemala', 'Sincelejo']);
    assert.equal(ciudades.find((c) => c.nombre === 'Guatemala').moneda, 'GTQ');
    const sincelejo = ciudades.find((c) => c.nombre === 'Sincelejo');
    const bogota = ciudades.find((c) => c.nombre === 'Bogotá');
    assert.equal(bogota.parroquias.length, 3);
    const pqS = sincelejo.parroquias[0].id;
    const pqB = bogota.parroquias[0].id;

    const r16 = (await admin('POST', '/api/retiros', { parroquia_id: pqS, numero: 16 })).data.id;
    const rB = (await admin('POST', '/api/retiros', { parroquia_id: pqB })).data.id;
    const ana = (await admin('POST', '/api/personas', { nombres: 'ana maria', apellidos: 'perez', num_doc: '1.103.506.123', parroquia_id: pqS })).data.id;
    assert.equal((await admin('POST', '/api/personas', { nombres: 'Otra', num_doc: '1103506123' })).status, 409);

    const pa16 = (await admin('POST', `/api/retiros/${r16}/participantes`, { persona_id: ana, rol: 'caminante' })).data.id;
    // Solo llenó el formulario: puede inscribirse en otro retiro.
    const paB = (await admin('POST', `/api/retiros/${rB}/participantes`, { persona_id: ana, rol: 'caminante' })).data.id;
    assert.ok(paB);
    // Pagó en el 16: ya no puede quedar confirmada como caminante en otro.
    assert.equal((await admin('PUT', `/api/participaciones/${pa16}`, { estado: 'confirmado' })).status, 200);
    assert.equal((await admin('PUT', `/api/participaciones/${paB}`, { estado: 'confirmado' })).status, 409, 'nadie puede ser caminante dos veces, aunque sea en otra ciudad');
    assert.equal((await admin('DELETE', `/api/participaciones/${paB}`)).status, 200);
    assert.equal((await admin('POST', `/api/retiros/${rB}/participantes`, { persona_id: ana, rol: 'caminante' })).status, 409);
    assert.equal((await admin('POST', `/api/retiros/${rB}/participantes`, { persona_id: ana, rol: 'servidor' })).status, 200);

    const p = (await admin('GET', `/api/personas/${ana}`)).data;
    assert.equal(p.nombres, 'Ana Maria');
    assert.equal(p.num_doc, '1103506123');
    assert.equal(p.historial.length, 2);

    // Coordinador de Bogotá: ve la persona solo porque sirvió en un retiro de Bogotá; no ve el retiro de Sincelejo.
    assert.equal((await admin('POST', '/api/usuarios', { nombre: 'Coord', email: 'c@x.co', password: '12345678', rol: 'parroquia', parroquia_id: pqB })).status, 200);
    const coord = cliente();
    assert.equal((await coord('POST', '/api/ingresar', { email: 'c@x.co', password: 'mala-clave' })).status, 401);
    assert.equal((await coord('POST', '/api/ingresar', { email: 'c@x.co', password: '12345678' })).status, 200);
    assert.equal((await coord('GET', `/api/retiros/${r16}`)).status, 404);
    assert.equal((await coord('GET', `/api/retiros/${rB}`)).status, 200);
    assert.equal((await coord('GET', `/api/personas/${ana}`)).status, 200);
    const visibles = (await coord('GET', '/api/ciudades')).data;
    assert.equal(visibles.length, 1);
    assert.equal(visibles[0].parroquias.length, 1);
    assert.equal((await coord('GET', '/api/usuarios')).status, 403);
    assert.equal((await coord('PUT', `/api/ciudades/${sincelejo.id}`, { moneda: 'USD' })).status, 403);
    const solo = (await admin('POST', '/api/personas', { nombres: 'Solo Sincelejo', parroquia_id: pqS })).data.id;
    assert.equal((await coord('GET', `/api/personas/${solo}`)).status, 404);
    assert.equal((await cliente()('GET', '/api/personas')).status, 401);
  } finally {
    server.close();
  }
});

test('reunión: QR, pase, marcar por documento, primera vez y lista de respaldo', async () => {
  const { server, cliente } = await arrancar();
  try {
    const admin = cliente();
    await admin('POST', '/api/configuracion-inicial', { nombre: 'Admin', email: 'a@x.co', password: '12345678' });
    const pq = (await admin('GET', '/api/ciudades')).data.find((c) => c.nombre === 'Sincelejo').parroquias[0].id;
    const miembro = (await admin('POST', '/api/personas', { nombres: 'Luis', apellidos: 'Q', num_doc: '555', parroquia_id: pq, miembro_desde: 'Retiro X' })).data.id;
    await admin('POST', '/api/personas', { nombres: 'No Miembro', num_doc: '777', parroquia_id: pq });
    const rid = (await admin('POST', `/api/parroquias/${pq}/reuniones`, { tema: 'Prueba' })).data.id;
    const qr = (await admin('GET', `/api/reuniones/${rid}/qr`)).data;
    const token = qr.url.split('/').pop();

    const cel = cliente();
    assert.equal((await cel('GET', `/api/publico/reunion/${rid}/codigo-falso-1234`)).status, 403);
    const ini = await cel('GET', `/api/publico/reunion/${rid}/${token}`);
    assert.equal(ini.status, 200);
    assert.equal(ini.data.persona, null);
    const pase = ini.data.pase;
    assert.equal((await cel('POST', '/api/publico/marcar', { reunion: rid, pase: 'malo.x', documento: '555' })).status, 403);
    assert.deepEqual((await cel('POST', '/api/publico/marcar', { reunion: rid, pase, documento: '777' })).data, { encontrado: false });
    const m = await cel('POST', '/api/publico/marcar', { reunion: rid, pase, documento: '555' });
    assert.equal(m.data.encontrado, true);
    // El celular queda recordado: la próxima vez un toque.
    const otra = await cel('GET', `/api/publico/reunion/${rid}/${token}`);
    assert.equal(otra.data.persona.yaMarco, true);

    const nuevo = cliente();
    const p2 = (await nuevo('GET', `/api/publico/reunion/${rid}/${token}`)).data.pase;
    assert.equal((await nuevo('POST', '/api/publico/registro', { reunion: rid, pase: p2, nombres: 'sofia', apellidos: 'ruiz', documento: '999', retiro_texto: 'XII' })).status, 200);
    const r = (await admin('GET', `/api/reuniones/${rid}`)).data;
    assert.equal(r.presentes.length, 1);
    assert.equal(r.pendientes.length, 1);
    assert.equal(r.secreto, undefined);
    const ap = await admin('POST', `/api/pendientes/${r.pendientes[0].id}/aprobar`, {});
    assert.equal(ap.status, 200);
    assert.equal((await admin('GET', `/api/reuniones/${rid}`)).data.presentes.length, 2);
    assert.equal((await nuevo('GET', `/api/publico/reunion/${rid}/${token}`)).data.persona.nombre, 'Sofia');

    const lista = (await admin('GET', `/api/reuniones/${rid}/lista`)).data;
    assert.deepEqual(lista.map((x) => x.nombres).sort(), ['Luis', 'Sofia'], 'la lista de respaldo solo muestra miembros');
    assert.equal((await admin('DELETE', `/api/reuniones/${rid}/asistencias/${miembro}`)).status, 200);
    const ciclo = (await admin('GET', `/api/parroquias/${pq}/ciclo`)).data;
    assert.equal(ciclo.total, 1);
    assert.equal(ciclo.personas.length, 1);

    await admin('PUT', `/api/reuniones/${rid}`, { abierta: false });
    assert.equal((await cel('GET', `/api/publico/reunion/${rid}/${token}`)).status, 410);
  } finally {
    server.close();
  }
});
