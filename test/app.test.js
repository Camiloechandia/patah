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
    // Nadie pasa a "Pagó todo" a mano: solo con pagos que cubran el valor.
    assert.equal((await admin('PUT', `/api/participaciones/${pa16}`, { estado: 'confirmado' })).status, 400);
    assert.equal((await admin('POST', `/api/retiros/${r16}/pagos`, { persona_id: ana, valor: 200000 })).data.aviso, null);
    let est = (await admin('GET', `/api/retiros/${r16}`)).data.participantes.find((x) => x.id === pa16);
    assert.equal(est.estado, 'inscrito', 'un abono parcial no cuenta');
    assert.equal(est.abonado, 200000);
    await admin('POST', `/api/retiros/${r16}/pagos`, { persona_id: ana, valor: 220000 });
    assert.equal((await admin('GET', `/api/retiros/${r16}`)).data.participantes.find((x) => x.id === pa16).estado, 'confirmado');
    // Pagó todo también en Bogotá: queda inscrito allá, con aviso.
    await admin('PUT', `/api/retiros/${rB}`, { config: { valorRetiro: 100000, moneda: 'COP' } });
    assert.match((await admin('POST', `/api/retiros/${rB}/pagos`, { persona_id: ana, valor: 100000 })).data.aviso, /otro retiro/);
    assert.equal((await admin('GET', `/api/retiros/${rB}`)).data.participantes.find((x) => x.id === paB).estado, 'inscrito', 'nadie puede ser caminante dos veces, aunque sea en otra ciudad');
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

    // Al final de la reunión se vuelve a escanear: la asistencia cuenta solo con entrada y salida.
    await admin('PUT', `/api/reuniones/${rid}`, { momento: 'salida' });
    const t2 = (await admin('GET', `/api/reuniones/${rid}/qr`)).data;
    assert.equal(t2.asistentes, 0);
    const fin = await cel('GET', `/api/publico/reunion/${rid}/${t2.url.split('/').pop()}`);
    assert.equal(fin.data.persona.yaMarco, false);
    assert.equal(fin.data.reunion.momento, 'salida');
    const ms = await cel('POST', '/api/publico/marcar', { reunion: rid, pase: fin.data.pase });
    assert.equal(ms.data.sinEntrada, false);
    let lr = (await admin('GET', `/api/parroquias/${pq}/reuniones`)).data.reuniones[0];
    assert.equal(lr.asistentes, 1, 'Luis marcó entrada y salida');
    assert.equal(lr.incompletas, 1, 'Sofia solo marcó la entrada');
    let cic = (await admin('GET', `/api/parroquias/${pq}/ciclo`)).data.personas;
    assert.equal(cic.find((x) => x.nombres === 'Luis').asistencias, 1);
    assert.equal(cic.find((x) => x.nombres === 'Sofia').asistencias, 0);
    // Por la lista: marcar solo la salida de Sofia la completa; quitarla la deja incompleta otra vez.
    const sofia = cic.find((x) => x.nombres === 'Sofia').id;
    await admin('POST', `/api/reuniones/${rid}/asistencias`, { persona_id: sofia, momento: 'salida' });
    assert.equal((await admin('GET', `/api/parroquias/${pq}/reuniones`)).data.reuniones[0].asistentes, 2);
    await admin('DELETE', `/api/reuniones/${rid}/asistencias/${sofia}?momento=salida`);
    lr = (await admin('GET', `/api/parroquias/${pq}/reuniones`)).data.reuniones[0];
    assert.equal(lr.incompletas, 1);

    const lista = (await admin('GET', `/api/reuniones/${rid}/lista`)).data;
    assert.equal(lista.find((x) => x.nombres === 'Luis').salida, 1);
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

test('inscripción en línea, cobros y prendas', async () => {
  const { server, cliente } = await arrancar();
  try {
    const admin = cliente();
    await admin('POST', '/api/configuracion-inicial', { nombre: 'Admin', email: 'a@x.co', password: '12345678' });
    const sincelejo = (await admin('GET', '/api/ciudades')).data.find((c) => c.nombre === 'Sincelejo');
    const rid = (await admin('POST', '/api/retiros', { parroquia_id: sincelejo.parroquias[0].id, numero: 17, fecha_inicio: '2027-06-10' })).data.id;
    const r = (await admin('GET', `/api/retiros/${rid}`)).data;
    assert.ok(r.codigo && r.codigo.length >= 6);
    const publico = cliente();
    const url = (rol) => `/api/publico/inscripcion/${r.codigo}/${rol}`;

    assert.equal((await publico('GET', url('c'))).status, 410, 'cerradas hasta que el coordinador las abra');
    await admin('PUT', `/api/retiros/${rid}`, { inscripciones: true });
    assert.equal((await publico('GET', '/api/publico/inscripcion/nope/c')).status, 404);
    const info = (await publico('GET', url('s'))).data;
    assert.equal(info.rol, 'servidor');
    assert.equal(info.retiro.numero, 17);
    assert.ok(info.prendas.length > 0);
    assert.equal((await publico('GET', url('c'))).data.valorRetiro, 420000);

    const base = { nombres: 'luis', apellidos: 'gomez', sexo: 'M', fecha_nac: '2009-03-01', num_doc: '1.100.200.300', celular: '300 123 4567',
      contactos: [{ nombre: 'marta gomez', celular: '3001112233', parentesco: 'mamá' }], autorizaDatos: true };
    assert.equal((await publico('POST', url('c'), { ...base, autorizaDatos: false })).status, 400);
    assert.equal((await publico('POST', url('c'), { ...base, contactos: [] })).status, 400);
    assert.equal((await publico('POST', url('c'), { ...base, fecha_nac: '1980-01-01' })).status, 400, 'fuera del rango de edad');
    const ok = await publico('POST', url('c'), { ...base, sorpresa: true });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.nombre, 'Luis');
    assert.equal(ok.data.nuevo, true);

    // Otra vez con datos distintos: no cambia lo que ya existe, lo deja para revisar.
    const otra = await publico('POST', url('c'), { ...base, nombres: 'Pedro', celular: '3110000000', talla: 'M' });
    assert.equal(otra.data.nuevo, false);
    let ret = (await admin('GET', `/api/retiros/${rid}`)).data;
    assert.equal(ret.participantes.length, 1);
    const luis = ret.participantes[0];
    assert.equal(luis.nombres, 'Luis');
    assert.equal(luis.talla, 'M', 'sí llena lo que estaba vacío');
    assert.equal(luis.estado, 'inscrito');
    assert.ok(luis.enLinea && luis.datosNuevos);
    const ficha = (await admin('GET', `/api/personas/${luis.persona_id}`)).data;
    assert.equal(ficha.historial[0].datosEnviados.nombres, 'Pedro');
    assert.equal(ficha.historial[0].datos, undefined);
    assert.equal((await publico('POST', url('s'), base)).status, 409, 'ya inscrito como caminante');

    // Servidor con prendas.
    const s = await publico('POST', url('s'), { ...base, num_doc: '55', fecha_nac: '2000-05-05', nombres: 'Sara', sexo: 'F',
      pedidos: [{ prenda: 'Camiseta', color: 'Azul', talla: 'm', cantidad: 2 }, { prenda: 'Inventada', cantidad: 1 }] });
    assert.equal(s.status, 200);
    assert.equal(s.data.totalPrendas, 60000);
    const ped = (await admin('GET', `/api/retiros/${rid}/pedidos`)).data;
    assert.deepEqual(ped.totales.map((x) => [x.prenda, x.color, x.talla, x.cantidad]), [['Camiseta', 'Azul', 'M', 2]]);

    // Cobros: el caminante sorpresa no muestra su celular, se cobra al acudiente.
    let c = (await admin('GET', `/api/retiros/${rid}/cuentas`)).data;
    const cl = c.personas.find((x) => x.id === luis.persona_id);
    assert.equal(cl.celular, '');
    assert.equal(cl.acudiente.nombre, 'Marta Gomez');
    assert.equal(cl.debe_retiro, 420000);
    assert.equal(c.resumen.porCobrarPrendas, 60000);
    const sara = c.personas.find((x) => x.nombres === 'Sara').id;
    const g = (await admin('POST', `/api/retiros/${rid}/pagos`, { persona_id: sara, valor: 60000, concepto: 'prendas' })).data.id;
    await admin('POST', `/api/retiros/${rid}/pagos`, { persona_id: luis.persona_id, valor: 420000 });
    c = (await admin('GET', `/api/retiros/${rid}/cuentas`)).data;
    assert.equal(c.resumen.porCobrarPrendas, 0);
    assert.equal(c.resumen.porCobrarRetiro, 0);
    assert.equal((await admin('GET', `/api/retiros/${rid}`)).data.participantes.find((x) => x.persona_id === luis.persona_id).estado, 'confirmado');
    assert.equal((await admin('DELETE', `/api/pagos/${g}`)).status, 200);
    assert.equal((await admin('GET', `/api/retiros/${rid}/cuentas`)).data.resumen.porCobrarPrendas, 60000);

    // Cerrar inscripciones.
    await admin('PUT', `/api/retiros/${rid}`, { inscripciones: false });
    assert.equal((await publico('GET', url('c'))).status, 410);
  } finally { server.close(); }
});

test('mesas y habitaciones: propuesta sin mezclar sexo ni rol, y ajustes a mano', async () => {
  const { server, cliente } = await arrancar();
  try {
    const admin = cliente();
    await admin('POST', '/api/configuracion-inicial', { nombre: 'Admin', email: 'a@x.co', password: '12345678' });
    const pq = (await admin('GET', '/api/ciudades')).data.find((c) => c.nombre === 'Cúcuta').parroquias[0].id;
    const rid = (await admin('POST', '/api/retiros', { parroquia_id: pq, numero: 3, fecha_inicio: '2027-03-01' })).data.id;
    await admin('PUT', `/api/retiros/${rid}`, { config: { valorRetiro: 100, moneda: 'COP' } });
    const personas = [];
    for (let i = 0; i < 24; i++) {
      const sexo = i % 3 === 0 ? 'M' : 'F';
      const rol = i < 16 ? 'caminante' : 'servidor';
      const id = (await admin('POST', '/api/personas', { nombres: `P${i}`, apellidos: i === 1 || i === 2 ? 'Diaz Rojas' : `A${i} B`, sexo, num_doc: `9${i}`, fecha_nac: `${2005 + (i % 8)}-01-01`, parroquia_id: pq })).data.id;
      await admin('POST', `/api/retiros/${rid}/participantes`, { persona_id: id, rol });
      if (rol === 'caminante' && i !== 15) await admin('POST', `/api/retiros/${rid}/pagos`, { persona_id: id, valor: 100 });
      personas.push({ id, sexo, rol });
    }
    // Sin sexo: no se mete a un cuarto.
    const sinSexo = (await admin('POST', '/api/personas', { nombres: 'Andrea', num_doc: '777', parroquia_id: pq })).data.id;
    await admin('POST', `/api/retiros/${rid}/participantes`, { persona_id: sinSexo, rol: 'servidor' });

    await admin('PUT', `/api/retiros/${rid}/mesas`, { numMesas: 3, soportesPorMesa: 2 });
    let d = (await admin('GET', `/api/retiros/${rid}/logistica`)).data;
    assert.equal(d.personas.find((x) => x.persona_id === sinSexo).sexoSugerido, 'F');
    for (const x of d.personas.filter((y) => y.rol === 'servidor').slice(0, 6)) await admin('PUT', `/api/participaciones/${x.id}/logistica`, { soporte: true });
    const m = (await admin('POST', `/api/retiros/${rid}/mesas/proponer`, { rehacer: true })).data;
    assert.equal(m.caminantes, 15, 'el que no ha pagado todo no entra');
    d = (await admin('GET', `/api/retiros/${rid}/logistica`)).data;
    const cam = d.personas.filter((x) => x.rol === 'caminante' && x.mesa);
    for (let i = 1; i <= 3; i++) {
      const enMesa = cam.filter((x) => x.mesa === i);
      assert.ok(enMesa.length === 5, `mesa ${i} con 5 caminantes`);
      const H = enMesa.filter((x) => x.sexo === 'M').length;
      assert.ok(H !== 1 && H !== enMesa.length - 1, `mesa ${i}: nunca un solo hombre o una sola mujer`);
      assert.equal(d.personas.filter((x) => x.rol === 'servidor' && x.mesa === i).length, 2);
    }
    const hermanos = cam.filter((x) => x.apellidos === 'Diaz Rojas');
    assert.notEqual(hermanos[0].mesa, hermanos[1].mesa, 'hermanos en mesas distintas');
    // Entre personas del mismo sexo (y que no sean hermanos), el mayor nunca queda en una mesa de número más alto.
    for (const a of cam) for (const b of cam) {
      if (a.sexo === b.sexo && a.mesa < b.mesa && a.apellidos !== 'Diaz Rojas' && b.apellidos !== 'Diaz Rojas') assert.ok(a.edad >= b.edad, `${a.edad} en mesa ${a.mesa} y ${b.edad} en mesa ${b.mesa}`);
    }
    assert.equal((await admin('PUT', `/api/participaciones/${cam[0].id}/logistica`, { mesa: 9 })).status, 400);

    // Habitaciones.
    assert.equal((await admin('POST', `/api/retiros/${rid}/habitaciones`, { nombres: '101-104', ala: 'Norte', capacidad: 3, rol: 'caminante', sexo: 'F' })).data.creadas, 4);
    assert.equal((await admin('POST', `/api/retiros/${rid}/habitaciones`, { nombres: '201-204, Obispo, 101', capacidad: 3 })).data.creadas, 5);
    const h = (await admin('POST', `/api/retiros/${rid}/habitaciones/proponer`, {})).data;
    assert.equal(h.sinSexo, 1);
    d = (await admin('GET', `/api/retiros/${rid}/logistica`)).data;
    for (const hab of d.habitaciones) {
      const o = d.personas.filter((x) => x.habitacion_id === hab.id);
      assert.ok(o.length <= hab.capacidad);
      assert.ok(new Set(o.map((x) => x.sexo)).size <= 1, `sin mezclar sexo en ${hab.nombre}`);
      assert.ok(new Set(o.map((x) => x.rol)).size <= 1, `sin mezclar rol en ${hab.nombre}`);
      if (hab.rol) assert.ok(o.every((x) => x.rol === hab.rol && x.sexo === hab.sexo));
      // Caminantes con compañeros de edad parecida (compartir mesa se evita solo si no aleja las edades).
      const edades = o.filter((x) => x.rol === 'caminante').map((x) => x.edad);
      if (edades.length > 1) assert.ok(Math.max(...edades) - Math.min(...edades) <= 3, `edades parecidas en ${hab.nombre}: ${edades}`);
    }
    assert.equal(d.personas.filter((x) => x.habitacion_id).length + h.sinCupo.length + h.sinSexo, 24, 'todos menos el que debe');
    // Copiar a otro retiro.
    const rid2 = (await admin('POST', '/api/retiros', { parroquia_id: pq, numero: 4 })).data.id;
    assert.equal((await admin('POST', `/api/retiros/${rid2}/habitaciones/copiar`, { desde: rid })).data.creadas, 9);
    // Quien no va pierde mesa y cuarto.
    const pa = d.personas.find((x) => x.habitacion_id && x.mesa);
    await admin('PUT', `/api/participaciones/${pa.id}`, { estado: 'retirado' });
    d = (await admin('GET', `/api/retiros/${rid}/logistica`)).data;
    assert.equal(d.personas.find((x) => x.id === pa.id), undefined);
    // Completar sexo.
    assert.equal((await admin('PUT', '/api/personas-sexo', { lista: [{ id: sinSexo, sexo: 'F' }, { id: 99999, sexo: 'M' }] })).data.actualizadas, 1);
  } finally { server.close(); }
});

test('enlace de prendas, funciones y minuto a minuto', async () => {
  const { server, cliente } = await arrancar();
  try {
    const admin = cliente();
    const pub = cliente();
    await admin('POST', '/api/configuracion-inicial', { nombre: 'Admin', email: 'a@x.co', password: '12345678' });
    const pq = (await admin('GET', '/api/ciudades')).data.find((c) => c.nombre === 'Sincelejo').parroquias[0].id;
    const rid = (await admin('POST', '/api/retiros', { parroquia_id: pq, numero: 17 })).data.id;
    await admin('PUT', `/api/retiros/${rid}`, { fecha_inicio: '2027-05-07', fecha_fin: '2027-05-09' });
    const nueva = async (nombres, apellidos, num_doc) => (await admin('POST', '/api/personas', { nombres, apellidos, num_doc, fecha_nac: '2000-01-02', parroquia_id: pq })).data.id;
    const lina = (await admin('POST', `/api/retiros/${rid}/participantes`, { persona_id: await nueva('Lina María', 'Buelvas Díaz', '111'), rol: 'servidor' })).data.id;
    const pablo = (await admin('POST', `/api/retiros/${rid}/participantes`, { persona_id: await nueva('Pablo Emilio', 'Osorio', '222'), rol: 'servidor' })).data.id;
    const { codigo } = (await admin('GET', `/api/retiros/${rid}`)).data;

    // Prendas: enlace cerrado por defecto; abierto, pide documento y fecha.
    assert.equal((await pub('GET', `/api/publico/prendas/${codigo}`)).status, 410);
    await admin('PUT', `/api/retiros/${rid}`, { pedidos_abiertos: true });
    assert.ok((await pub('GET', `/api/publico/prendas/${codigo}`)).data.prendas.length);
    assert.equal((await pub('POST', `/api/publico/prendas/${codigo}/consultar`, { num_doc: '999', fecha_nac: '2000-01-02' })).status, 404);
    const ped = (await pub('POST', `/api/publico/prendas/${codigo}`, { num_doc: '111', fecha_nac: '2000-01-02', pedidos: [{ prenda: 'Camiseta', color: 'Azul', talla: 'm', cantidad: 2 }, { prenda: 'Inventada', cantidad: 1 }] })).data;
    assert.equal(ped.total, 60000);
    assert.equal(ped.pedidos.length, 1);

    // Funciones: el retiro arranca con las de siempre; líder y apoyos; solo servidores del retiro.
    let base = (await admin('GET', `/api/retiros/${rid}/programa`)).data.funciones;
    assert.ok(base.length >= 35);
    assert.equal(base.filter((f) => f.nombre === 'Despertar').map((f) => f.dia).join(), '2,3');
    assert.equal((await admin('POST', `/api/retiros/${rid}/funciones/base`)).data.agregadas, 0, 'no duplica');
    const fid = base.find((f) => f.nombre === 'Comedor').id;
    assert.equal((await admin('POST', `/api/funciones/${fid}/personas`, { participacion_id: lina, lider: true })).status, 200);
    await admin('POST', `/api/funciones/${fid}/personas`, { participacion_id: pablo, nota: 'mesa 1' });
    assert.equal((await admin('POST', `/api/funciones/${fid}/personas`, { participacion_id: 99999 })).status, 400);

    // Minuto a minuto: horas normalizadas y orden por hora.
    await admin('POST', `/api/retiros/${rid}/programa`, { dia: 1, hora: '7:30pm', actividad: 'Comida', personas: [lina] });
    await admin('POST', `/api/retiros/${rid}/programa`, { dia: 1, hora: '17:00', actividad: 'Recepción', responsables: 'Padre Gabriel' });
    await admin('PUT', `/api/retiros/${rid}/programa-dias/1`, { nota: 'Camiseta verde' });
    let d = (await admin('GET', `/api/retiros/${rid}/programa`)).data;
    assert.equal(d.dias.length, 3);
    assert.equal(d.dias[0].nota, 'Camiseta verde');
    assert.deepEqual(d.items.map((x) => `${x.hora} ${x.actividad}`), ['17:00 Recepción', '19:30 Comida']);
    assert.equal(d.funciones.find((f) => f.id === fid).personas.find((p) => p.lider).id, lina);
    const cargaLina = d.carga.find((c) => c.id === lina);
    assert.deepEqual([cargaLina.funciones.length, cargaLina.lider, cargaLina.actividades], [1, 1, 1]);

    // Copiar a otro retiro sin las personas.
    const rid2 = (await admin('POST', '/api/retiros', { parroquia_id: pq, numero: 18 })).data.id;
    assert.equal((await admin('POST', `/api/retiros/${rid2}/programa/copiar`, { desde: rid, que: 'funciones' })).data.copiadas, base.length);
    assert.equal((await admin('POST', `/api/retiros/${rid2}/programa/copiar`, { desde: rid, que: 'funciones' })).data.copiadas, 0, 'copiar dos veces no duplica');
    assert.equal((await admin('POST', `/api/retiros/${rid2}/programa/copiar`, { desde: rid, que: 'programa' })).data.copiadas, 2);
    const d2 = (await admin('GET', `/api/retiros/${rid2}/programa`)).data;
    assert.equal(d2.funciones.length, base.length);
    assert.ok(d2.funciones.every((f) => !f.personas.length));

    // Historial y asignación automática: el líder sale de la experiencia; nadie queda sin función.
    for (let i = 0; i < 6; i++) await admin('POST', `/api/retiros/${rid}/participantes`, { persona_id: await nueva(`Serv${i}`, `Apellido${i} Otro`, `50${i}`), rol: 'servidor' });
    const pabloPersona = (await admin('GET', `/api/retiros/${rid}/historial`)).data.find((x) => x.id === pablo).persona_id;
    assert.equal((await admin('PUT', `/api/retiros/${rid}/historial/${pabloPersona}`, { servicios_previos: 3, mesas_previas: 2, funciones: [{ nombre: 'Kleenx', veces: 2, lider: 2 }] })).status, 200);
    const hp = (await admin('GET', `/api/retiros/${rid}/historial`)).data.find((x) => x.id === pablo);
    assert.deepEqual([hp.servicios, hp.mesas, hp.funciones[0].nombre, hp.funciones[0].lider], [3, 2, 'Kleenex y agua', 2]);
    const auto = (await admin('POST', `/api/retiros/${rid}/funciones/auto`, { rehacer: true })).data;
    assert.ok(auto.asignados > 0 && auto.lideres > 0);
    d = (await admin('GET', `/api/retiros/${rid}/programa`)).data;
    assert.equal(d.funciones.find((f) => f.nombre === 'Kleenex y agua').personas.find((p) => p.lider).id, pablo, 'lidera quien tiene experiencia');
    assert.ok(d.carga.every((c) => c.funciones.length > 0), 'todos tienen al menos una función');
    assert.ok(Math.max(...d.carga.map((c) => c.funciones.length)) <= auto.maxCarga);
    // Soporte 1 de mesa: el más experimentado.
    for (const id of [lina, pablo]) await admin('PUT', `/api/participaciones/${id}/logistica`, { soporte: true });
    await admin('PUT', `/api/retiros/${rid}/mesas`, { numMesas: 1, soportesPorMesa: 2 });
    await admin('POST', `/api/retiros/${rid}/mesas/proponer`, { rehacer: true });
    let lg = (await admin('GET', `/api/retiros/${rid}/logistica`)).data.personas;
    assert.equal(lg.find((x) => x.soporte_principal).id, pablo);
    await admin('PUT', `/api/participaciones/${lina}/logistica`, { soporte_principal: true });
    lg = (await admin('GET', `/api/retiros/${rid}/logistica`)).data.personas;
    assert.deepEqual(lg.filter((x) => x.soporte_principal).map((x) => x.id), [lina], 'un solo soporte 1 por mesa');

    // Quien se retira sale de sus funciones y actividades.
    await admin('PUT', `/api/participaciones/${lina}`, { estado: 'retirado' });
    d = (await admin('GET', `/api/retiros/${rid}/programa`)).data;
    assert.ok(d.funciones.every((f) => !f.personas.some((p) => p.id === lina)), 'quien se retira sale de sus funciones');
    assert.equal(d.items.find((x) => x.actividad === 'Comida').personas.length, 0);
  } finally { server.close(); }
});
