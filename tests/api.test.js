'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { start, client, today, addDays, dbm } = require('./helpers');
const publicRoutes = require('../server/routes/public');
const adminCore = require('../server/routes/admin-core');

let ctx;
let admin;
let anon;
const D = (n) => addDays(today(), n);

before(async () => {
  ctx = await start();
  admin = client(ctx.base);
  anon = client(ctx.base);
  const r = await admin.login();
  assert.equal(r.status, 200);
});
after(() => ctx.server.close());
beforeEach(async () => { await publicRoutes.requestLimiter.clear(); await adminCore.sessionRouter.loginLimiter.clear(); });

async function newClient(name = 'Cliente Prueba', phone = '381 400-0000') {
  const r = await admin.post('/api/admin/clients', { full_name: name, phone });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.client.id;
}
async function newEvent(fields) {
  return admin.post('/api/admin/events', {
    client_id: fields.client_id, event_type: 'Cumpleaños', guests: 50, total_price: 100000, status: 'confirmada', ...fields,
  });
}

/* ---------------------------- Seguridad ---------------------------- */

test('las rutas administrativas exigen sesión', async () => {
  for (const url of ['/api/admin/dashboard', '/api/admin/clients', '/api/admin/events', '/api/admin/payments', '/api/admin/requests']) {
    const r = await anon.get(url);
    assert.equal(r.status, 401, url);
  }
});

test('login: credenciales incorrectas, contraseña hasheada y cookie segura', async () => {
  const bad = await client(ctx.base).login({ username: 'propietario', password: 'incorrecta1234' });
  assert.equal(bad.status, 401);
  const row = await ctx.db.get('SELECT password_hash FROM users WHERE username = ?', 'propietario');
  assert.match(row.password_hash, /^\$2[aby]\$12\$/);
  const c = client(ctx.base);
  const ok = await c.login();
  assert.equal(ok.status, 200);
  const setCookie = ok.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  // El token no se guarda en texto plano
  const token = c.cookie.split('=')[1];
  assert.equal((await ctx.db.get('SELECT COUNT(*) n FROM sessions WHERE token_hash = ?', token)).n, 0);
  // Cerrar sesión invalida el token
  await c.post('/api/auth/logout');
  assert.equal((await c.get('/api/admin/me')).status, 401);
});

test('límite de intentos de inicio de sesión', async () => {
  const c = client(ctx.base);
  let last;
  for (let i = 0; i < 11; i++) last = await c.login({ username: 'x', password: 'y' });
  assert.equal(last.status, 429);
});

test('protección CSRF: sin encabezado X-Requested-With se rechaza la escritura', async () => {
  const r = await admin.post('/api/admin/clients', { full_name: 'Sin CSRF', phone: '3815550000' }, { csrf: false });
  assert.equal(r.status, 403);
  const r2 = await anon.post('/api/public/requests', {}, { csrf: false });
  assert.equal(r2.status, 403);
});

test('cabeceras de seguridad presentes', async () => {
  const r = await anon.get('/');
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-powered-by'), null);
});

/* ---------------------- 1-3. Solicitudes públicas ---------------------- */

const validRequest = () => ({
  full_name: 'Ana Gómez', phone: '381 555-1234', email: 'ana@example.com', event_type: 'Cumpleaños',
  event_date: D(60), start_time: '21:00', duration_hours: 6, guests: 80, services: [1, 2], comments: 'Temática de jardín',
});

test('1. se registra una solicitud desde la página pública y 2. aparece en el panel', async () => {
  const r = await anon.post('/api/public/requests', validRequest());
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.ok(r.data.reference);
  const list = await admin.get('/api/admin/requests?status=pendiente');
  const found = list.data.requests.find((x) => x.id === r.data.reference);
  assert.ok(found, 'la solicitud debe aparecer en el panel');
  assert.equal(found.full_name, 'Ana Gómez');
  assert.equal(found.services_count, 2);
  const detail = await admin.get(`/api/admin/requests/${r.data.reference}`);
  assert.equal(detail.data.request.end_time, '03:00');
});

test('validación de la solicitud pública en el servidor', async () => {
  const cases = [
    [{ phone: '' }, 'phone'],
    [{ phone: 'abc' }, 'phone'],
    [{ full_name: 'A' }, 'full_name'],
    [{ email: 'no-es-correo' }, 'email'],
    [{ event_date: today() }, 'event_date'],
    [{ event_date: D(-3) }, 'event_date'],
    [{ event_date: '2026-02-31' }, 'event_date'],
    [{ guests: 0 }, 'guests'],
    [{ guests: 'muchos' }, 'guests'],
    [{ event_type: 'Inventado' }, 'event_type'],
    [{ start_time: '25:00' }, 'start_time'],
    [{ services: [9999] }, 'services'],
  ];
  for (const [patch, fieldName] of cases) {
    await publicRoutes.requestLimiter.clear();
    const r = await anon.post('/api/public/requests', { ...validRequest(), ...patch });
    assert.equal(r.status, 400, `${JSON.stringify(patch)} → ${JSON.stringify(r.data)}`);
    assert.equal(r.data.field, fieldName, JSON.stringify(patch));
  }
});

test('una solicitud NO bloquea la fecha; el campo trampa descarta bots', async () => {
  const date = D(70);
  await anon.post('/api/public/requests', { ...validRequest(), event_date: date });
  const av = await anon.get(`/api/public/availability?month=${date.slice(0, 7)}`);
  assert.equal(av.data.occupied[date], undefined);
  const before = (await ctx.db.get('SELECT COUNT(*) n FROM requests')).n;
  const bot = await anon.post('/api/public/requests', { ...validRequest(), website: 'http://spam' });
  assert.equal(bot.status, 201);
  assert.equal((await ctx.db.get('SELECT COUNT(*) n FROM requests')).n, before);
});

test('3. aprobar una solicitud crea cliente y reserva; rechazar otra', async () => {
  const r1 = await anon.post('/api/public/requests', { ...validRequest(), full_name: 'Pedro Aprobado', phone: '381 600-0001', event_date: D(80) });
  const r2 = await anon.post('/api/public/requests', { ...validRequest(), full_name: 'Rita Rechazada', phone: '381 600-0002', event_date: D(81) });
  const ap = await admin.post(`/api/admin/requests/${r1.data.reference}/approve`, { status: 'presupuesto_enviado', total_price: 350000 });
  assert.equal(ap.status, 201, JSON.stringify(ap.data));
  assert.equal(ap.data.event.client_name, 'Pedro Aprobado');
  assert.equal(ap.data.event.status, 'presupuesto_enviado');
  assert.equal(ap.data.event.total_cents, 35000000);
  assert.equal(ap.data.event.services.length, 2);
  // No se puede procesar dos veces
  assert.equal((await admin.post(`/api/admin/requests/${r1.data.reference}/approve`, {})).status, 409);
  const rj = await admin.post(`/api/admin/requests/${r2.data.reference}/reject`, { reason: 'Sin disponibilidad' });
  assert.equal(rj.status, 200);
  const d = await admin.get(`/api/admin/requests/${r2.data.reference}`);
  assert.equal(d.data.request.status, 'rechazada');
  // El presupuesto enviado no bloquea la fecha pública
  const av = await anon.get(`/api/public/availability?month=${D(80).slice(0, 7)}`);
  assert.equal(av.data.occupied[D(80)], undefined);
});

/* ---------------------- 4. Superposiciones ---------------------- */

test('4. no se permiten reservas confirmadas superpuestas', async () => {
  const c1 = await newClient('Uno', '381 700-0001');
  const c2 = await newClient('Dos', '381 700-0002');
  const date = D(100);
  const a = await newEvent({ client_id: c1, event_date: date, start_time: '21:00', end_time: '05:00' });
  assert.equal(a.status, 201, JSON.stringify(a.data));
  assert.equal(a.data.event.end_at, `${D(101)} 05:00`, 'cruza la medianoche');

  // Misma franja → rechazada
  let r = await newEvent({ client_id: c2, event_date: date, start_time: '22:00', end_time: '02:00' });
  assert.equal(r.status, 409);
  assert.ok(r.data.conflicts.length);
  // Se superpone con la madrugada del día siguiente
  r = await newEvent({ client_id: c2, event_date: D(101), start_time: '03:00', end_time: '08:00' });
  assert.equal(r.status, 409);
  // Tampoco como reserva en trámite sobre una fecha ya confirmada
  r = await newEvent({ client_id: c2, event_date: date, start_time: '20:00', end_time: '23:00', status: 'sena_pendiente' });
  assert.equal(r.status, 409);
  // Contiguo (empieza cuando termina el otro) → permitido
  r = await newEvent({ client_id: c2, event_date: D(101), start_time: '05:00', end_time: '09:00' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
});

test('4b. dos reservas en trámite pueden coexistir, pero solo una se confirma', async () => {
  const c1 = await newClient('Tres', '381 700-0003');
  const c2 = await newClient('Cuatro', '381 700-0004');
  const date = D(110);
  const a = await newEvent({ client_id: c1, event_date: date, start_time: '20:00', end_time: '02:00', status: 'presupuesto_enviado' });
  const b = await newEvent({ client_id: c2, event_date: date, start_time: '21:00', end_time: '03:00', status: 'sena_pendiente' });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  const detail = await admin.get(`/api/admin/events/${a.data.event.id}`);
  assert.equal(detail.data.event.tentative_overlaps.length, 1);
  assert.equal((await admin.post(`/api/admin/events/${a.data.event.id}/status`, { status: 'confirmada' })).status, 200);
  const second = await admin.post(`/api/admin/events/${b.data.event.id}/status`, { status: 'confirmada' });
  assert.equal(second.status, 409);
  // Editar la reserva confirmada sobre otra confirmada también se bloquea
  const c3 = await newClient('Cinco', '381 700-0005');
  const other = await newEvent({ client_id: c3, event_date: D(111), start_time: '21:00', end_time: '23:00' });
  const ed = await admin.put(`/api/admin/events/${other.data.event.id}`, { ...other.data.event, total_price: 1000, event_date: date, start_time: '22:00', end_time: '23:30' });
  assert.equal(ed.status, 409);
});

test('4c. la base de datos rechaza superposiciones aunque se salteen las validaciones', async () => {
  const c = await newClient('Directo', '381 700-0006');
  const date = D(120);
  const sql = `INSERT INTO events (client_id, event_type, event_date, start_time, end_time, start_at, end_at, guests, status)
    VALUES (?, 'X', ?, '10:00', '12:00', ?, ?, 10, 'confirmada')`;
  await ctx.db.run(sql, c, date, `${date} 10:00`, `${date} 12:00`);
  await assert.rejects(() => ctx.db.run(sql, c, date, `${date} 11:00`, `${date} 13:00`), /SOLAPAMIENTO_EVENTOS/);
});

test('4d. margen configurable entre eventos', async () => {
  await admin.put('/api/admin/settings', { min_gap_hours: '2' });
  const c = await newClient('Margen', '381 700-0007');
  const date = D(130);
  assert.equal((await newEvent({ client_id: c, event_date: date, start_time: '12:00', end_time: '16:00' })).status, 201);
  assert.equal((await newEvent({ client_id: c, event_date: date, start_time: '17:00', end_time: '20:00' })).status, 409);
  assert.equal((await newEvent({ client_id: c, event_date: date, start_time: '18:00', end_time: '21:00' })).status, 201);
  await admin.put('/api/admin/settings', { min_gap_hours: '0' });
});

test('una solicitud pública para un horario ya confirmado se rechaza', async () => {
  const c = await newClient('Ocupa', '381 700-0008');
  const date = D(140);
  await newEvent({ client_id: c, event_date: date, start_time: '20:00', end_time: '04:00' });
  const r = await anon.post('/api/public/requests', { ...validRequest(), event_date: date, start_time: '22:00' });
  assert.equal(r.status, 409);
});

/* ---------------------- 5. Calendario ---------------------- */

test('5. el calendario refleja los eventos y la disponibilidad pública no expone datos privados', async () => {
  const c = await newClient('Privado Pérez', '381 799-9999');
  const date = D(150);
  const ev = await newEvent({ client_id: c, event_date: date, start_time: '13:00', end_time: '17:00', total_price: 777777 });
  const tentative = await newEvent({ client_id: c, event_date: D(151), start_time: '13:00', end_time: '17:00', status: 'presupuesto_enviado' });
  const cal = await admin.get(`/api/admin/calendar?from=${date}&to=${D(152)}`);
  assert.ok(cal.data.events.some((e) => e.id === ev.data.event.id));
  assert.ok(cal.data.events.some((e) => e.id === tentative.data.event.id));
  const month = await anon.get(`/api/public/availability?month=${date.slice(0, 7)}`);
  assert.deepEqual(month.data.occupied[date], [{ desde: '13:00', hasta: '17:00' }]);
  if (D(151).slice(0, 7) === date.slice(0, 7)) assert.equal(month.data.occupied[D(151)], undefined);
  const raw = JSON.stringify(month.data) + JSON.stringify((await anon.get('/api/public/info')).data);
  for (const secret of ['Privado', '799-9999', '777777', 'Cumpleaños de', 'total', 'client']) {
    assert.ok(!raw.includes(secret), `no debe exponer "${secret}"`);
  }
  // Cancelar libera la fecha
  await admin.post(`/api/admin/events/${ev.data.event.id}/status`, { status: 'cancelada', reason: 'Prueba' });
  const after2 = await anon.get(`/api/public/availability?month=${date.slice(0, 7)}`);
  assert.equal(after2.data.occupied[date], undefined);
});

/* ---------------------- 6-7. Pagos y saldos ---------------------- */

test('6-7. pagos parciales y cálculo automático del saldo', async () => {
  const c = await newClient('Pagador', '381 700-0010');
  const ev = (await newEvent({ client_id: c, event_date: D(160), start_time: '21:00', end_time: '04:00', total_price: '1000000' })).data.event;
  const pay = (body) => admin.post(`/api/admin/events/${ev.id}/payments`, { payment_date: today(), method: 'efectivo', ...body });

  let r = await pay({ amount: '250000', kind: 'sena' });
  assert.equal(r.status, 201);
  r = await pay({ amount: '150000.50', kind: 'cuota', method: 'transferencia' });
  assert.equal(r.data.event.paid_cents, 40000050);
  assert.equal(r.data.event.balance_cents, 100000000 - 40000050);

  // Validaciones
  assert.equal((await pay({ amount: '-100', kind: 'parcial' })).status, 400, 'negativo');
  assert.equal((await pay({ amount: '0', kind: 'parcial' })).status, 400, 'cero');
  assert.equal((await pay({ amount: '1.234', kind: 'parcial' })).status, 400, 'decimales');
  const over = await pay({ amount: '600000', kind: 'final' });
  assert.equal(over.status, 400, 'supera el saldo');
  assert.equal(over.data.field, 'amount');
  assert.equal((await pay({ amount: '100', kind: 'parcial', payment_date: D(5) })).status, 400, 'fecha futura');
  assert.equal((await pay({ amount: '100', kind: 'parcial', method: 'bitcoin' })).status, 400, 'método inválido');

  // Ajuste negativo (devolución) exige descripción y no deja el cobrado en negativo
  assert.equal((await pay({ amount: '-50000', kind: 'ajuste' })).status, 400);
  r = await pay({ amount: '-50000', kind: 'ajuste', description: 'Devolución parcial' });
  assert.equal(r.status, 201);
  assert.equal(r.data.event.paid_cents, 35000050);
  assert.equal((await pay({ amount: '-999999', kind: 'ajuste', description: 'x' })).status, 400);

  // Pago final exacto
  r = await pay({ amount: String((100000000 - 35000050) / 100), kind: 'final' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.event.balance_cents, 0);

  // El precio no puede quedar por debajo de lo cobrado
  const ed = await admin.put(`/api/admin/events/${ev.id}`, { ...ev, total_price: 500000 });
  assert.equal(ed.status, 400);

  // Editar y borrar un pago recalcula el saldo
  const p = r.data.event.payments.find((x) => x.kind === 'cuota');
  r = await admin.put(`/api/admin/payments/${p.id}`, { amount: '100000', payment_date: p.payment_date, method: 'transferencia', kind: 'cuota' });
  assert.equal(r.status, 200);
  assert.equal(r.data.event.balance_cents, 5000050);
  r = await admin.del(`/api/admin/payments/${p.id}`);
  assert.equal(r.data.event.balance_cents, 15000050);

  // Totales del módulo financiero
  const fin = await admin.get(`/api/admin/finance/summary?from=${today()}&to=${today()}`);
  assert.ok(fin.data.collected_cents >= 84999950);
  assert.ok(fin.data.debtors.some((d) => d.id === ev.id && d.balance_cents === 15000050));
  const dash = await admin.get('/api/admin/dashboard');
  assert.ok(dash.data.stats.pending_balance_cents >= 15000050);
});

test('en una reserva cancelada solo se admiten ajustes', async () => {
  const c = await newClient('Cancela', '381 700-0011');
  const ev = (await newEvent({ client_id: c, event_date: D(170), start_time: '21:00', end_time: '04:00', total_price: 1000 })).data.event;
  await admin.post(`/api/admin/events/${ev.id}/payments`, { amount: 300, payment_date: today(), method: 'efectivo', kind: 'sena' });
  await admin.post(`/api/admin/events/${ev.id}/status`, { status: 'cancelada' });
  const r = await admin.post(`/api/admin/events/${ev.id}/payments`, { amount: 100, payment_date: today(), method: 'efectivo', kind: 'parcial' });
  assert.equal(r.status, 400);
  const adj = await admin.post(`/api/admin/events/${ev.id}/payments`, { amount: -300, payment_date: today(), method: 'efectivo', kind: 'ajuste', description: 'Devolución de seña' });
  assert.equal(adj.status, 201);
  // Con pagos registrados no se puede eliminar (se conserva el historial)
  assert.equal((await admin.del(`/api/admin/events/${ev.id}`)).status, 409);
});

/* ---------------------- 8. Editar y cancelar ---------------------- */

test('8. editar y cancelar una reserva', async () => {
  const c = await newClient('Editable', '381 700-0012');
  const ev = (await newEvent({ client_id: c, event_date: D(180), start_time: '21:00', end_time: '04:00', status: 'presupuesto_enviado' })).data.event;
  const ed = await admin.put(`/api/admin/events/${ev.id}`, {
    event_type: 'Casamiento', event_date: D(181), start_time: '20:30', end_time: '05:30', guests: 180, total_price: 2000000,
    status: 'confirmada', notes: 'Cambio de fecha', services: [{ service_id: 1, quantity: 1, unit_price: 500000 }],
  });
  assert.equal(ed.status, 200, JSON.stringify(ed.data));
  assert.equal(ed.data.event.event_type, 'Casamiento');
  assert.equal(ed.data.event.guests, 180);
  assert.equal(ed.data.event.status, 'confirmada');
  assert.equal(ed.data.event.services[0].unit_price_cents, 50000000);
  const cancel = await admin.post(`/api/admin/events/${ev.id}/status`, { status: 'cancelada', reason: 'El cliente desistió' });
  assert.equal(cancel.data.event.status, 'cancelada');
  assert.equal(cancel.data.event.cancel_reason, 'El cliente desistió');
  // No se puede finalizar un evento futuro
  assert.equal((await admin.post(`/api/admin/events/${ev.id}/status`, { status: 'finalizada' })).status, 400);
  // Sin pagos, se puede eliminar
  assert.equal((await admin.del(`/api/admin/events/${ev.id}`)).status, 200);
});

test('validación de reservas en el servidor', async () => {
  const c = await newClient('Valida', '381 700-0013');
  const bad = [
    { guests: 0 }, { event_date: 'mañana' }, { start_time: '10:00', end_time: '10:00' }, { status: 'inexistente' },
    { total_price: '-5' }, { event_type: '' }, { client_id: 999999 },
  ];
  for (const patch of bad) {
    const r = await newEvent({ client_id: c, event_date: D(190), start_time: '10:00', end_time: '12:00', ...patch });
    assert.equal(r.status, 400, JSON.stringify(patch));
  }
});

/* ---------------------- Clientes y servicios ---------------------- */

test('clientes: búsqueda por nombre o teléfono, historial, borrado protegido', async () => {
  const id = await newClient('Valentina Búsqueda', '(381) 512-3456');
  assert.ok((await admin.get('/api/admin/clients?q=Valentina')).data.clients.some((c) => c.id === id));
  assert.ok((await admin.get('/api/admin/clients?q=3815123456')).data.clients.some((c) => c.id === id));
  await newEvent({ client_id: id, event_date: D(200), start_time: '10:00', end_time: '12:00', status: 'presupuesto_enviado' });
  const d = await admin.get(`/api/admin/clients/${id}`);
  assert.equal(d.data.client.events.length, 1);
  assert.equal((await admin.del(`/api/admin/clients/${id}`)).status, 409);
  const upd = await admin.put(`/api/admin/clients/${id}`, { full_name: 'Valentina Editada', phone: '381 512-3456', email: 'v@example.com' });
  assert.equal(upd.data.client.full_name, 'Valentina Editada');
});

test('servicios: crear, editar, desactivar; los inactivos no se publican', async () => {
  const r = await admin.post('/api/admin/services', { name: 'Fotografía', description: 'Cobertura del evento', price: '80000', price_unit: 'evento' });
  assert.equal(r.status, 201);
  const id = r.data.service.id;
  assert.ok((await anon.get('/api/public/info')).data.services.some((s) => s.id === id));
  await admin.put(`/api/admin/services/${id}`, { name: 'Fotografía y video', price: '90000', active: false });
  const pub = (await anon.get('/api/public/info')).data.services;
  assert.ok(!pub.some((s) => s.id === id));
  assert.ok(!JSON.stringify(pub).includes('price'), 'los precios internos no se publican');
  assert.equal((await admin.del(`/api/admin/services/${id}`)).status, 200);
  // Un servicio usado en reservas no se puede borrar
  assert.equal((await admin.del('/api/admin/services/1')).status, 409);
});

test('los servicios de demostración vienen marcados', async () => {
  const s = (await admin.get('/api/admin/services')).data.services;
  assert.ok(s.filter((x) => x.is_demo).length >= 5);
});

test('galería: rechaza archivos que no son imágenes', async () => {
  const fd = new FormData();
  fd.append('image', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'falsa.png');
  const res = await fetch(`${ctx.base}/api/admin/gallery`, { method: 'POST', body: fd, headers: { 'X-Requested-With': 'fetch', Cookie: admin.cookie } });
  assert.equal(res.status, 400);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c20000000049454e44ae426082', 'hex');
  const fd2 = new FormData();
  fd2.append('image', new Blob([png], { type: 'image/png' }), 'real.png');
  fd2.append('caption', 'Salón');
  const ok = await fetch(`${ctx.base}/api/admin/gallery`, { method: 'POST', body: fd2, headers: { 'X-Requested-With': 'fetch', Cookie: admin.cookie } });
  assert.equal(ok.status, 201);
  const { image } = await ok.json();
  assert.equal((await fetch(ctx.base + image.url)).status, 200);
  assert.ok((await anon.get('/api/public/info')).data.gallery.some((g) => g.url === image.url));
});

test('configuración: el propietario edita los datos públicos', async () => {
  const r = await admin.put('/api/admin/settings', { phone: '381 000-0000', capacity: 'Hasta 150 personas', instagram: 'javascript:alert(1)' });
  assert.equal(r.status, 400, 'enlace no https rechazado');
  await admin.put('/api/admin/settings', { phone: '381 000-0000', capacity: 'Hasta 150 personas' });
  const info = (await anon.get('/api/public/info')).data.settings;
  assert.equal(info.capacity, 'Hasta 150 personas');
  assert.equal(info.min_gap_hours, undefined, 'configuración interna no publicada');
});

/* ---------------------- 9. Persistencia ---------------------- */

test('9. los datos persisten al cerrar y reabrir la base de datos', async () => {
  const id = await newClient('Persistente', '381 700-0099');
  const reopened = await dbm.open(`file:${process.env.DATABASE_PATH}`);
  try {
    assert.equal((await reopened.get('SELECT full_name FROM clients WHERE id = ?', id)).full_name, 'Persistente');
    assert.ok((await reopened.get('SELECT COUNT(*) n FROM payments')).n > 0);
  } finally {
    reopened.close();
  }
});
