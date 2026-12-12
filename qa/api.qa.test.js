'use strict';
/**
 * AUDITORÍA QA — pruebas de API, lógica de negocio y seguridad.
 * Corre SOLO contra un servidor local con una base temporal y datos ficticios
 * (tests/helpers.js crea la base en una carpeta temporal). Nunca toca producción.
 *
 * Cada prueba afirma el comportamiento ESPERADO. Una prueba que falla es un hallazgo.
 * Ejecutar: node --test --test-concurrency=1 qa/api.qa.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, client, ADMIN, today, addDays, dbm } = require('../tests/helpers');
const publicRoutes = require('../server/routes/public');
const adminCore = require('../server/routes/admin-core');

let ctx;
let admin;
const anon = () => client(ctx.base);
const clearLimits = async () => { await publicRoutes.requestLimiter.clear(); await adminCore.sessionRouter.loginLimiter.clear(); };

test.before(async () => {
  ctx = await start();
  admin = client(ctx.base);
  assert.equal((await admin.login()).status, 200);
});
test.after(() => ctx.server.close());

const D = (n) => addDays(today(), n);
const validRequest = (over = {}) => ({
  full_name: 'Prueba QA Ficticia', phone: '381 555-0000', email: 'qa@example.com', event_type: 'Cumpleaños',
  event_date: D(60), start_time: '20:00', duration_hours: 4, guests: 80, comments: 'Solicitud ficticia de QA', services: [], ...over,
});
async function sendRequest(body) {
  await publicRoutes.requestLimiter.clear();
  return anon().post('/api/public/requests', body);
}
let phoneSeq = 1000;
async function newClient(name = 'Cliente QA') {
  const r = await admin.post('/api/admin/clients', { full_name: `${name} ${phoneSeq}`, phone: `381 600-${phoneSeq++}` });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.client;
}
async function newEvent(over = {}) {
  const c = over.client_id ? null : await newClient();
  const r = await admin.post('/api/admin/events', { client_id: c && c.id, event_type: 'Cumpleaños', event_date: D(90), start_time: '20:00', end_time: '23:00', guests: 50, total_price: '100000', status: 'presupuesto_enviado', ...over });
  return r;
}

/* =========================== 1. Formulario público =========================== */

test('PUB-01 formulario vacío: 400, indica el campo y no guarda nada', async () => {
  const before = (await ctx.db.get('SELECT COUNT(*) n FROM requests')).n;
  const r = await sendRequest({});
  assert.equal(r.status, 400);
  assert.ok(r.data.field, 'debe indicar qué campo falta');
  assert.equal((await ctx.db.get('SELECT COUNT(*) n FROM requests')).n, before);
});

test('PUB-02 cada campo obligatorio vacío es rechazado', async () => {
  for (const f of ['full_name', 'phone', 'event_type', 'event_date', 'start_time', 'duration_hours', 'guests']) {
    const r = await sendRequest(validRequest({ [f]: '' }));
    assert.equal(r.status, 400, `${f} vacío`);
    assert.equal(r.data.field, f, `${f}: el error debe señalar el campo`);
  }
});

test('PUB-03 teléfonos inválidos rechazados y válidos aceptados', async () => {
  for (const p of ['abc', '123', '++54 381', '381-555-ABCD', '1'.repeat(16), '<script>']) {
    assert.equal((await sendRequest(validRequest({ phone: p }))).status, 400, `teléfono "${p}"`);
  }
  for (const p of ['381 555-1234', '(0381) 15 555-1234', '+54 9 381 555 1234']) {
    assert.equal((await sendRequest(validRequest({ phone: p, event_date: D(61 + phoneSeq++ % 200) }))).status, 201, `teléfono "${p}"`);
  }
});

test('PUB-04 textos demasiado largos rechazados; en el límite, aceptados', async () => {
  assert.equal((await sendRequest(validRequest({ full_name: 'A'.repeat(121) }))).status, 400);
  assert.equal((await sendRequest(validRequest({ comments: 'x'.repeat(1501) }))).status, 400);
  assert.equal((await sendRequest(validRequest({ email: `${'a'.repeat(115)}@x.com` }))).status, 400);
  const ok = await sendRequest(validRequest({ full_name: 'B'.repeat(120), comments: 'y'.repeat(1500), event_date: D(62) }));
  assert.equal(ok.status, 201);
  const row = await ctx.db.get('SELECT full_name, comments FROM requests WHERE id = ?', ok.data.reference);
  assert.equal(row.full_name.length, 120);
  assert.equal(row.comments.length, 1500);
});

test('PUB-05 fechas: hoy, pasadas, inexistentes y a más de 2 años son rechazadas', async () => {
  for (const d of [today(), D(-1), '2020-01-01', '2026-02-30', '31/12/2027', D(731)]) {
    const r = await sendRequest(validRequest({ event_date: d }));
    assert.equal(r.status, 400, `fecha ${d}`);
    assert.equal(r.data.field, 'event_date');
  }
  assert.equal((await sendRequest(validRequest({ event_date: D(1) }))).status, 201, 'mañana se acepta');
});

test('PUB-06 invitados, duración, hora y tipo de evento fuera de rango', async () => {
  for (const g of [0, -5, 1.5, 5001, 'muchos']) assert.equal((await sendRequest(validRequest({ guests: g }))).status, 400, `invitados ${g}`);
  for (const h of [0, 0.5, 13, 'x']) assert.equal((await sendRequest(validRequest({ duration_hours: h }))).status, 400, `duración ${h}`);
  for (const t of ['24:00', '9:00', '25:61', '']) assert.equal((await sendRequest(validRequest({ start_time: t }))).status, 400, `hora ${t}`);
  assert.equal((await sendRequest(validRequest({ event_type: 'Velorio' }))).status, 400);
});

test('PUB-07 servicios inexistentes o desactivados rechazados; repetidos se unifican', async () => {
  assert.equal((await sendRequest(validRequest({ services: [99999] }))).status, 400);
  assert.equal((await sendRequest(validRequest({ services: ['x'] }))).status, 400);
  const svc = (await admin.get('/api/admin/services')).data.services.find((s) => s.active);
  const r = await sendRequest(validRequest({ services: [svc.id, svc.id], event_date: D(63) }));
  assert.equal(r.status, 201);
  assert.equal((await ctx.db.get('SELECT COUNT(*) n FROM request_services WHERE request_id = ?', r.data.reference)).n, 1);
});

test('PUB-08 fecha ocupada (confirmada) → 409; parcial y que cruza medianoche también', async () => {
  const ev = await newEvent({ event_date: D(100), start_time: '21:00', end_time: '05:00', status: 'confirmada' });
  assert.equal(ev.status, 201);
  const same = await sendRequest(validRequest({ event_date: D(100), start_time: '21:00' }));
  assert.equal(same.status, 409);
  assert.match(same.data.error, /ya están reservados/);
  assert.equal((await sendRequest(validRequest({ event_date: D(100), start_time: '18:00', duration_hours: 4 }))).status, 409, 'superposición parcial');
  assert.equal((await sendRequest(validRequest({ event_date: D(101), start_time: '02:00', duration_hours: 2 }))).status, 409, 'madrugada del día siguiente');
  assert.equal((await sendRequest(validRequest({ event_date: D(101), start_time: '05:00', duration_hours: 3 }))).status, 201, 'contiguo permitido');
});

test('PUB-09 disponibilidad pública: un evento que pasa la medianoche marca también la madrugada del día siguiente', async () => {
  // El evento de PUB-08 ocupa de D(100) 21:00 a D(101) 05:00.
  const month = D(101).slice(0, 7);
  const { occupied } = (await anon().get(`/api/public/availability?month=${month}`)).data;
  const months = D(100).slice(0, 7) === month ? occupied : (await anon().get(`/api/public/availability?month=${D(100).slice(0, 7)}`)).data.occupied;
  assert.ok(months[D(100)], 'el día del evento figura ocupado');
  assert.ok(occupied[D(101)], `la madrugada del ${D(101)} (00:00 a 05:00) también debería figurar ocupada`);
});

test('PUB-10 solicitudes duplicadas consecutivas (mismo teléfono, fecha y horario) no se registran dos veces', async () => {
  const body = validRequest({ phone: '381 777-1111', event_date: D(120) });
  const a = await sendRequest(body);
  const b = await sendRequest(body);
  assert.equal(a.status, 201);
  const n = (await ctx.db.get("SELECT COUNT(*) n FROM requests WHERE phone = '381 777-1111' AND event_date = ?", D(120))).n;
  assert.equal(n, 1, `se guardaron ${n} solicitudes idénticas (respuesta de la segunda: ${b.status})`);
});

test('PUB-11 un cliente que se equivoca 5 veces no queda bloqueado para enviar la solicitud correcta', async () => {
  await publicRoutes.requestLimiter.clear();
  const c = anon();
  for (let i = 0; i < 5; i++) assert.equal((await c.post('/api/public/requests', validRequest({ phone: 'abc' }))).status, 400);
  const ok = await c.post('/api/public/requests', validRequest({ event_date: D(121) }));
  assert.equal(ok.status, 201, `la solicitud válida fue rechazada con ${ok.status}: ${ok.data.error}`);
});

test('PUB-12 límite anti-spam: más de 5 solicitudes válidas seguidas desde la misma conexión → 429', async () => {
  await publicRoutes.requestLimiter.clear();
  const c = anon();
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await c.post('/api/public/requests', validRequest({ event_date: D(130 + i), phone: `381 888-00${i}0` }))).status);
  assert.deepEqual(codes.slice(0, 5), [201, 201, 201, 201, 201]);
  assert.equal(codes[5], 429);
});

test('PUB-13 campo trampa (bot): responde OK pero no guarda', async () => {
  const before = (await ctx.db.get('SELECT COUNT(*) n FROM requests')).n;
  assert.equal((await sendRequest(validRequest({ website: 'http://spam', event_date: D(140) }))).status, 201);
  assert.equal((await ctx.db.get('SELECT COUNT(*) n FROM requests')).n, before);
});

test('PUB-14 HTML/JS en los campos se guarda como texto y nunca sale por la API pública', async () => {
  const xss = '<img src=x onerror=alert(1)> Juan';
  const r = await sendRequest(validRequest({ full_name: xss, event_date: D(141) }));
  assert.equal(r.status, 201);
  assert.equal((await ctx.db.get('SELECT full_name FROM requests WHERE id = ?', r.data.reference)).full_name, xss);
  const pub = JSON.stringify((await anon().get('/api/public/info')).data) + JSON.stringify((await anon().get(`/api/public/availability?month=${D(141).slice(0, 7)}`)).data);
  assert.ok(!pub.includes('onerror'));
});

test('PUB-15 la API pública no expone clientes, teléfonos, importes ni pagos', async () => {
  const c = await newClient('Privado Secreto');
  const ev = await admin.post('/api/admin/events', { client_id: c.id, event_type: 'TipoPrivadoQA', event_date: D(150), start_time: '20:00', end_time: '23:00', guests: 50, total_price: '777777', status: 'confirmada' });
  await admin.post(`/api/admin/events/${ev.data.event.id}/payments`, { payment_date: today(), method: 'efectivo', kind: 'sena', amount: '1234' });
  const info = JSON.stringify((await anon().get('/api/public/info')).data);
  const av = JSON.stringify((await anon().get(`/api/public/availability?month=${D(150).slice(0, 7)}`)).data);
  for (const s of [info, av]) {
    for (const secret of ['Privado Secreto', c.phone, '777777', '77777700', '1234', 'TipoPrivadoQA', 'cents', 'client']) {
      assert.ok(!s.includes(secret), `la API pública incluye "${secret}"`);
    }
  }
  assert.ok(!info.includes('price'), 'los precios de servicios no se publican');
});

test('PUB-16 parámetros malformados en la API pública', async () => {
  assert.equal((await anon().get('/api/public/availability?month=2026-13')).status, 400);
  assert.equal((await anon().get("/api/public/availability?month=2026-01' OR 1=1")).status, 400);
  assert.equal((await anon().raw('POST', '/api/public/requests', undefined, { raw: '{malformado' })).status, 400);
  const big = await anon().post('/api/public/requests', validRequest({ comments: 'x'.repeat(300 * 1024) }));
  assert.equal(big.status, 413);
  assert.equal((await anon().get('/api/no-existe')).status, 404);
});

/* =========================== 2. Seguridad y permisos =========================== */

const ADMIN_GETS = ['/api/admin/me', '/api/admin/dashboard', '/api/admin/events', '/api/admin/events/1', '/api/admin/clients', '/api/admin/clients/1',
  '/api/admin/requests', '/api/admin/requests/1', '/api/admin/payments', '/api/admin/finance/summary', '/api/admin/services', '/api/admin/settings',
  '/api/admin/users', '/api/admin/gallery', '/api/admin/calendar?from=2026-01-01&to=2026-12-31', '/api/admin/availability/check'];

test('SEC-01 sin sesión, toda ruta administrativa responde 401 y no devuelve datos', async () => {
  for (const u of ADMIN_GETS) {
    const r = await anon().get(u);
    assert.equal(r.status, 401, u);
    assert.deepEqual(Object.keys(r.data), ['error'], `${u} no debe devolver datos`);
  }
  for (const [m, u] of [['post', '/api/admin/clients'], ['put', '/api/admin/settings'], ['del', '/api/admin/events/1'], ['post', '/api/admin/users']]) {
    assert.equal((await anon()[m](u, m === 'del' ? undefined : {})).status, 401, `${m} ${u}`);
  }
});

test('SEC-02 cookie inválida o manipulada → 401', async () => {
  const r = await fetch(`${ctx.base}/api/admin/me`, { headers: { Cookie: 'ql_session=inventado123' } });
  assert.equal(r.status, 401);
});

test('SEC-03 CSRF: escrituras sin el encabezado o desde otro origen → 403', async () => {
  assert.equal((await admin.post('/api/admin/clients', { full_name: 'CSRF Test', phone: '381 555-9999' }, { csrf: false })).status, 403);
  const r = await fetch(`${ctx.base}/api/admin/clients`, {
    method: 'POST', headers: { Cookie: admin.cookie, 'X-Requested-With': 'fetch', Origin: 'https://atacante.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ full_name: 'CSRF Test', phone: '381 555-9999' }),
  });
  assert.equal(r.status, 403);
});

test('SEC-04 cookie de sesión HttpOnly + SameSite=Strict; cabeceras de seguridad presentes', async () => {
  await clearLimits();
  const r = await anon().login();
  const set = r.headers.get('set-cookie');
  assert.match(set, /HttpOnly/i);
  assert.match(set, /SameSite=Strict/i);
  const page = await fetch(`${ctx.base}/`);
  assert.ok(page.headers.get('content-security-policy'));
  assert.equal(page.headers.get('x-powered-by'), null);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
});

test('SEC-05 login: mismo mensaje para usuario inexistente y contraseña incorrecta', async () => {
  await clearLimits();
  const a = await anon().login({ username: 'noexiste', password: 'x' });
  const b = await anon().login({ username: ADMIN.username, password: 'mal' });
  assert.equal(a.status, 401);
  assert.equal(a.data.error, b.data.error);
});

test('SEC-06 /users nunca devuelve el hash de la contraseña', async () => {
  const s = JSON.stringify((await admin.get('/api/admin/users')).data);
  assert.ok(!s.includes('password') && !s.includes('$2'));
});

test('SEC-07 cerrar sesión invalida el token aunque alguien lo haya copiado', async () => {
  await clearLimits();
  const c = anon();
  await c.login();
  const stolen = c.cookie;
  await c.post('/api/auth/logout', {});
  const r = await fetch(`${ctx.base}/api/admin/me`, { headers: { Cookie: stolen } });
  assert.equal(r.status, 401);
});

test('SEC-08 sesión vencida → 401 y se borra', async () => {
  await clearLimits();
  const c = anon();
  await c.login();
  await ctx.db.run('UPDATE sessions SET expires_at = ? WHERE expires_at > ?', Date.now() - 1, Date.now() + 1000 * 3600 * 11.9);
  // Solo vence la sesión recién creada (las demás se crearon antes y tienen vencimiento menor)
  const r = await c.get('/api/admin/me');
  assert.equal(r.status, 401);
  await clearLimits();
  assert.equal((await admin.login()).status, 200);
});

// Modelo actual: no hay usuarios "solo lectura" ni permisos sueltos; un usuario adicional opera
// el negocio pero no elimina, no configura y no administra usuarios (solo la cuenta principal).
async function limitedUser(username) {
  const r = await admin.post('/api/admin/users', { username, full_name: username, password: 'ClaveQaStaff2026', temporary: true, access_minutes: 60 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  await clearLimits();
  const c = anon();
  assert.equal((await c.login({ username, password: 'ClaveQaStaff2026' })).status, 200);
  return c;
}

test('SEC-09 usuario adicional: no elimina ni administra por ninguna ruta del backend', async () => {
  const ro = await limitedUser('qa_adicional');
  const ev = (await newEvent({ event_date: D(160) })).data.event;
  const pay = (await admin.post(`/api/admin/events/${ev.id}/payments`, { payment_date: today(), method: 'efectivo', kind: 'sena', amount: '10' })).data.event.payments[0];
  const svc = (await admin.post('/api/admin/services', { name: 'QA Servicio Protegido', price_unit: 'evento' })).data.service;
  const attempts = [
    ['del', `/api/admin/events/${ev.id}`],
    ['del', `/api/admin/payments/${pay.id}`],
    ['del', `/api/admin/clients/${ev.client_id}`],
    ['del', `/api/admin/services/${svc.id}`],
    ['put', '/api/admin/settings', { business_name: 'Hackeado' }],
    ['post', '/api/admin/users', { username: 'intruso', full_name: 'Intruso', password: 'ClaveSegura2026' }],
    ['del', '/api/admin/gallery/1'],
  ];
  for (const [m, u, b] of attempts) {
    const r = m === 'del' ? await ro.del(u) : await ro[m](u, b);
    assert.equal(r.status, 403, `${m} ${u} → ${r.status}`);
  }
  const after = (await admin.get(`/api/admin/events/${ev.id}`)).data.event;
  assert.equal(after.payments.length, 1);
  assert.ok(await ctx.db.get('SELECT id FROM services WHERE id = ?', svc.id));
  assert.equal(await ctx.db.get("SELECT id FROM users WHERE username = 'intruso'"), undefined);
});

test('SEC-10 [ESCALADA] mayúsculas en la ruta no saltean el permiso de configuración/usuarios', async () => {
  const ro = await limitedUser('qa_editor'); // opera, pero NO configura ni crea usuarios
  const results = {};
  results.users = (await ro.post('/api/admin/Users', { username: 'creadoporeditor', full_name: 'Escalada', password: 'ClaveSegura2026', role: 'owner' })).status;
  results.settings = (await ro.put('/api/admin/SETTINGS', { business_name: 'Modificado por editor' })).status;
  const created = await ctx.db.get("SELECT id FROM users WHERE username = 'creadoporeditor'");
  const name = (await ctx.db.get("SELECT value FROM settings WHERE key = 'business_name'")).value;
  assert.equal(created, undefined, `un usuario adicional creó un usuario (${JSON.stringify(results)})`);
  assert.notEqual(name, 'Modificado por editor', `cambió la configuración del sitio (${JSON.stringify(results)})`);
});

test('SEC-11 [ESCALADA] barra final en la ruta no saltea el permiso de borrar', async () => {
  const ed = await limitedUser('qa_soloeditar'); // no puede eliminar
  const cl = (await admin.post('/api/admin/clients', { full_name: 'Protegido Barra Final', phone: '381 555-3434' })).data.client;
  const r = await ed.del(`/api/admin/clients/${cl.id}/`);
  const row = await ctx.db.get('SELECT id FROM clients WHERE id = ?', cl.id);
  assert.ok(row, `con barra final borró un cliente (HTTP ${r.status})`);
});

test('SEC-12 usuario desactivado o vencido pierde la sesión abierta al instante', async () => {
  const c = await limitedUser('qa_desactivar');
  const u = (await admin.get('/api/admin/users')).data.users.find((x) => x.username === 'qa_desactivar');
  assert.equal((await admin.put(`/api/admin/users/${u.id}/active`, { active: false })).status, 200);
  assert.equal((await c.get('/api/admin/me')).status, 401);
});

test('SEC-13 el límite de intentos de login no bloquea a quien entra bien varias veces', async () => {
  await clearLimits();
  const codes = [];
  for (let i = 0; i < 11; i++) codes.push((await anon().login()).status);
  assert.ok(codes.every((s) => s === 200), `logins correctos: ${codes.join(',')}`);
});

test('SEC-14 rutas de archivos: no se puede salir de la carpeta de fotos', async () => {
  for (const p of ['/uploads/../.env', '/uploads/..%2f.env', '/media/galeria/..%2f..%2f.env', '/data/quinta-leon.db', '/.env', '/server/config.js']) {
    const r = await fetch(ctx.base + p);
    const body = await r.text();
    assert.ok(!/TURSO|ADMIN_PASSWORD|SQLite format/.test(body), `${p} expone datos`);
  }
});

/* =========================== 3. Lógica de negocio =========================== */

test('LOG-01 dos reservas confirmadas en el mismo horario: la segunda es rechazada', async () => {
  assert.equal((await newEvent({ event_date: D(200), status: 'confirmada' })).status, 201);
  const b = await newEvent({ event_date: D(200), status: 'confirmada' });
  assert.equal(b.status, 409);
});

test('LOG-02 dos confirmaciones simultáneas del mismo horario: solo una queda', async () => {
  const [a, b] = await Promise.all([newEvent({ event_date: D(201), status: 'confirmada' }), newEvent({ event_date: D(201), status: 'confirmada' })]);
  const n = (await ctx.db.get("SELECT COUNT(*) n FROM events WHERE event_date = ? AND status = 'confirmada'", D(201))).n;
  assert.equal(n, 1, `quedaron ${n} confirmadas (respuestas ${a.status}, ${b.status})`);
});

test('LOG-03 superposiciones: parcial, cruce de medianoche, contigua, margen entre eventos', async () => {
  assert.equal((await newEvent({ event_date: D(210), start_time: '21:00', end_time: '04:00', status: 'confirmada' })).status, 201);
  assert.equal((await newEvent({ event_date: D(210), start_time: '23:00', end_time: '01:00', status: 'confirmada' })).status, 409);
  assert.equal((await newEvent({ event_date: D(211), start_time: '03:00', end_time: '06:00', status: 'confirmada' })).status, 409);
  assert.equal((await newEvent({ event_date: D(211), start_time: '04:00', end_time: '06:00', status: 'confirmada' })).status, 201, 'contigua');
  assert.equal((await newEvent({ event_date: D(212), start_time: '10:00', end_time: '10:00' })).status, 400, 'inicio = fin');
  await admin.put('/api/admin/settings', { min_gap_hours: '2' });
  assert.equal((await newEvent({ event_date: D(211), start_time: '07:00', end_time: '09:00', status: 'confirmada' })).status, 409, 'respeta margen de 2 h');
  assert.equal((await newEvent({ event_date: D(211), start_time: '08:00', end_time: '09:00', status: 'confirmada' })).status, 201);
  await admin.put('/api/admin/settings', { min_gap_hours: '0' });
});

test('LOG-04 en trámite no bloquea; al confirmar una, la otra no se puede confirmar', async () => {
  const a = (await newEvent({ event_date: D(220), status: 'sena_pendiente' })).data.event;
  const b = (await newEvent({ event_date: D(220), status: 'presupuesto_enviado' })).data.event;
  assert.ok(a && b);
  assert.equal((await admin.post(`/api/admin/events/${a.id}/status`, { status: 'confirmada' })).status, 200);
  assert.equal((await admin.post(`/api/admin/events/${b.id}/status`, { status: 'confirmada' })).status, 409);
});

test('LOG-05 pagos: parciales, exceso, negativos, ajustes y saldo exacto', async () => {
  const ev = (await newEvent({ event_date: D(230), total_price: '1000000' })).data.event;
  const pay = (body) => admin.post(`/api/admin/events/${ev.id}/payments`, { payment_date: today(), method: 'efectivo', kind: 'parcial', ...body });
  assert.equal((await pay({ kind: 'sena', amount: '250000' })).status, 201);
  assert.equal((await pay({ amount: '150000.50' })).status, 201);
  let e = (await admin.get(`/api/admin/events/${ev.id}`)).data.event;
  assert.equal(e.paid_cents, 40000050);
  assert.equal(e.balance_cents, 59999950);
  for (const a of ['-1', '0', '1.234', 'abc', '600000']) assert.equal((await pay({ amount: a })).status, 400, `importe ${a}`);
  assert.equal((await pay({ kind: 'ajuste', amount: '-500000', description: 'devolución' })).status, 400, 'el cobrado no puede quedar negativo');
  assert.equal((await pay({ kind: 'ajuste', amount: '-50000' })).status, 400, 'ajuste sin descripción');
  assert.equal((await pay({ kind: 'ajuste', amount: '-50000', description: 'Devolución parcial' })).status, 201);
  assert.equal((await pay({ amount: '1', payment_date: D(1) })).status, 400, 'fecha futura');
  e = (await admin.get(`/api/admin/events/${ev.id}`)).data.event;
  assert.equal((await pay({ kind: 'final', amount: String(e.balance_cents / 100) })).status, 201);
  e = (await admin.get(`/api/admin/events/${ev.id}`)).data.event;
  assert.equal(e.balance_cents, 0);
  assert.equal(e.paid_cents, e.total_cents);
  assert.equal((await pay({ amount: '0.01' })).status, 400, 'nada más para cobrar');
});

test('LOG-06 dos pagos simultáneos que juntos superan el saldo: solo entra uno', async () => {
  const ev = (await newEvent({ event_date: D(231), total_price: '100000' })).data.event;
  const pay = () => admin.post(`/api/admin/events/${ev.id}/payments`, { payment_date: today(), method: 'efectivo', kind: 'parcial', amount: '70000' });
  await Promise.all([pay(), pay()]);
  const e = (await admin.get(`/api/admin/events/${ev.id}`)).data.event;
  assert.ok(e.balance_cents >= 0, `saldo negativo: ${e.balance_cents}`);
});

test('LOG-07 bajar el precio por debajo de lo cobrado: rechazado; editar y borrar pagos mantiene la coherencia', async () => {
  const ev = (await newEvent({ event_date: D(232), total_price: '100000' })).data.event;
  const p = (await admin.post(`/api/admin/events/${ev.id}/payments`, { payment_date: today(), method: 'efectivo', kind: 'sena', amount: '60000' })).data.event.payments[0];
  const full = (await admin.get(`/api/admin/events/${ev.id}`)).data.event;
  const base = { client_id: full.client_id, event_type: full.event_type, event_date: full.event_date, start_time: full.start_time, end_time: full.end_time, guests: full.guests, status: full.status };
  assert.equal((await admin.put(`/api/admin/events/${ev.id}`, { ...base, total_price: '50000' })).status, 400);
  assert.equal((await admin.put(`/api/admin/payments/${p.id}`, { payment_date: today(), method: 'efectivo', kind: 'sena', amount: '100001' })).status, 400);
  assert.equal((await admin.del(`/api/admin/payments/${p.id}`)).status, 200);
  assert.equal((await admin.get(`/api/admin/events/${ev.id}`)).data.event.balance_cents, 10000000);
});

test('LOG-08 cancelar libera la fecha (también en la disponibilidad pública); en cancelada solo ajustes', async () => {
  const ev = (await newEvent({ event_date: D(240), status: 'confirmada' })).data.event;
  const month = D(240).slice(0, 7);
  assert.ok((await anon().get(`/api/public/availability?month=${month}`)).data.occupied[D(240)]);
  assert.equal((await admin.post(`/api/admin/events/${ev.id}/status`, { status: 'cancelada', reason: 'QA' })).status, 200);
  assert.equal((await anon().get(`/api/public/availability?month=${month}`)).data.occupied[D(240)], undefined);
  assert.equal((await newEvent({ event_date: D(240), status: 'confirmada' })).status, 201, 'el horario quedó libre');
  assert.equal((await admin.post(`/api/admin/events/${ev.id}/payments`, { payment_date: today(), method: 'efectivo', kind: 'sena', amount: '1' })).status, 400);
});

test('LOG-09 reglas de estado: no finalizar eventos futuros; no borrar reservas con pagos ni clientes con reservas', async () => {
  const ev = (await newEvent({ event_date: D(241), total_price: '1000' })).data.event;
  assert.equal((await admin.post(`/api/admin/events/${ev.id}/status`, { status: 'finalizada' })).status, 400);
  await admin.post(`/api/admin/events/${ev.id}/payments`, { payment_date: today(), method: 'efectivo', kind: 'sena', amount: '100' });
  assert.equal((await admin.del(`/api/admin/events/${ev.id}`)).status, 409);
  assert.equal((await admin.del(`/api/admin/clients/${ev.client_id}`)).status, 409);
  assert.equal((await newEvent({ event_date: D(242), start_time: '10:00', end_time: '11:00', guests: 0 })).status, 400);
});

test('LOG-10 aprobar una solicitud crea cliente y reserva con los datos correctos; una segunda aprobación se rechaza', async () => {
  const r = await sendRequest(validRequest({ full_name: 'Aprobación QA', phone: '381 444-0001', event_date: D(250), start_time: '21:00', duration_hours: 5 }));
  const id = r.data.reference;
  const a = await admin.post(`/api/admin/requests/${id}/approve`, { total_price: '500000', status: 'confirmada' });
  assert.equal(a.status, 201);
  const e = a.data.event;
  assert.equal(e.client_name, 'Aprobación QA');
  assert.equal(e.event_date, D(250));
  assert.equal(e.start_time, '21:00');
  assert.equal(e.end_time, '02:00');
  assert.equal(e.total_cents, 50000000);
  assert.equal((await admin.post(`/api/admin/requests/${id}/approve`, { total_price: '1' })).status, 409);
});

test('LOG-11 dos aprobaciones simultáneas de la misma solicitud generan una sola reserva', async () => {
  const id = (await sendRequest(validRequest({ phone: '381 444-0002', event_date: D(251) }))).data.reference;
  const res = await Promise.all([1, 2].map(() => admin.post(`/api/admin/requests/${id}/approve`, { total_price: '1000' })));
  const n = (await ctx.db.get('SELECT COUNT(*) n FROM events WHERE request_id = ?', id)).n;
  assert.equal(n, 1, `se crearon ${n} reservas para la misma solicitud (respuestas ${res.map((x) => x.status).join(', ')})`);
});

test('LOG-12 aprobar como confirmada una solicitud cuyo horario ya se ocupó → 409 y la solicitud sigue pendiente', async () => {
  const id = (await sendRequest(validRequest({ phone: '381 444-0003', event_date: D(252), start_time: '20:00' }))).data.reference;
  await newEvent({ event_date: D(252), start_time: '19:00', end_time: '23:00', status: 'confirmada' });
  assert.equal((await admin.post(`/api/admin/requests/${id}/approve`, { total_price: '1000', status: 'confirmada' })).status, 409);
  assert.equal((await ctx.db.get('SELECT status FROM requests WHERE id = ?', id)).status, 'pendiente');
});

test('LOG-13 clientes repetidos: un mismo teléfono no genera dos fichas sin aviso', async () => {
  const a = await admin.post('/api/admin/clients', { full_name: 'Repetido Uno', phone: '381 999-1234' });
  const b = await admin.post('/api/admin/clients', { full_name: 'Repetido Uno', phone: '(381) 999-1234' });
  assert.equal(a.status, 201);
  assert.notEqual(b.status, 201, 'se creó una segunda ficha con el mismo nombre y teléfono, sin advertencia');
});

test('LOG-14 aprobar (como lo hace el panel) la solicitud de un cliente ya registrado no duplica la ficha', async () => {
  await admin.post('/api/admin/clients', { full_name: 'Cliente Frecuente', phone: '381 321-0000' });
  const id = (await sendRequest(validRequest({ full_name: 'Cliente Frecuente', phone: '(0381) 321-0000', event_date: D(253) }))).data.reference;
  const { request } = (await admin.get(`/api/admin/requests/${id}`)).data;
  assert.ok(request.matching_clients.length, 'el panel debe sugerir el cliente existente');
  // El diálogo de aprobación del panel preselecciona el primer cliente sugerido
  assert.equal((await admin.post(`/api/admin/requests/${id}/approve`, { total_price: '1000', client_id: request.matching_clients[0].id })).status, 201);
  const n = (await ctx.db.get("SELECT COUNT(*) n FROM clients WHERE full_name = 'Cliente Frecuente'")).n;
  assert.equal(n, 1, `quedaron ${n} fichas para el mismo cliente`);
});

test('LOG-15 búsqueda por teléfono: con o sin espacios/guiones encuentra al cliente y sus reservas', async () => {
  const c = (await admin.post('/api/admin/clients', { full_name: 'Busqueda Telefono', phone: '(381) 512-3456' })).data.client;
  await admin.post('/api/admin/events', { client_id: c.id, event_type: 'Cumpleaños', event_date: D(254), start_time: '10:00', end_time: '12:00', guests: 10, total_price: '1', status: 'presupuesto_enviado' });
  const clients = (await admin.get('/api/admin/clients?q=3815123456')).data.clients;
  assert.ok(clients.some((x) => x.id === c.id), 'clientes por teléfono sin formato');
  const events = (await admin.get('/api/admin/events?q=3815123456')).data.events;
  assert.ok(events.some((x) => x.client_id === c.id), 'reservas por teléfono sin formato');
});

test('LOG-16 consistencia: dashboard, finanzas e historial cuentan lo mismo', async () => {
  const dash = (await admin.get('/api/admin/dashboard')).data;
  const fin = (await admin.get(`/api/admin/finance/summary?from=2000-01-01&to=${today()}`)).data;
  const pays = (await admin.get(`/api/admin/payments?from=2000-01-01&to=${today()}`)).data.payments;
  const events = (await admin.get('/api/admin/events')).data.events;
  const sumPays = pays.reduce((a, p) => a + p.amount_cents, 0);
  assert.equal(fin.collected_cents, sumPays, 'cobrado del período = suma del historial');
  const pendingFromEvents = events.filter((e) => e.status !== 'cancelada').reduce((a, e) => a + e.balance_cents, 0);
  assert.equal(fin.pending_total_cents, pendingFromEvents, 'saldo total = suma de saldos de reservas activas');
  const dashStr = JSON.stringify(dash);
  assert.ok(dashStr.includes(String(fin.pending_total_cents)), 'el dashboard muestra el mismo saldo por cobrar');
  assert.equal((await admin.get(`/api/admin/finance/summary?from=${today()}&to=2000-01-01`)).status, 400);
});

test('LOG-17 zona horaria: "hoy" del servidor es la fecha de Tucumán aunque el servidor esté en otra zona', async () => {
  const expected = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Tucuman' }).format(new Date());
  assert.equal(today(), expected);
  assert.equal((await anon().get('/api/public/info')).data.today, expected);
  assert.equal(process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
});

test('LOG-18 persistencia: los datos siguen después de cerrar y reabrir la base', async () => {
  const c = (await admin.post('/api/admin/clients', { full_name: 'Persistente QA', phone: '381 101-0101' })).data.client;
  const db2 = await dbm.open(); // segunda conexión independiente al mismo archivo
  try {
    assert.equal((await db2.get('SELECT full_name FROM clients WHERE id = ?', c.id)).full_name, 'Persistente QA');
  } finally { db2.close(); }
});

test('LOG-19 servicios: desactivado no se publica ni se puede pedir; con uso no se borra', async () => {
  const s = (await admin.post('/api/admin/services', { name: 'Servicio QA', price: '1000', price_unit: 'evento', active: true })).data.service;
  assert.ok((await anon().get('/api/public/info')).data.services.some((x) => x.id === s.id));
  await admin.put(`/api/admin/services/${s.id}`, { ...s, price: '1000', active: false });
  assert.ok(!(await anon().get('/api/public/info')).data.services.some((x) => x.id === s.id));
  assert.equal((await sendRequest(validRequest({ services: [s.id], event_date: D(255) }))).status, 400);
  assert.equal((await admin.post('/api/admin/services', { name: '', price_unit: 'evento' })).status, 400);
  assert.equal((await admin.post('/api/admin/services', { name: 'Negativo', price: '-5', price_unit: 'evento' })).status, 400);
});

test('LOG-20 configuración: enlaces solo https y mensajes de error entendibles', async () => {
  const r = await admin.put('/api/admin/settings', { instagram: 'javascript:alert(1)' });
  assert.equal(r.status, 400);
  assert.ok(!/instagram|maps_url|facebook/.test(r.data.error), `el mensaje usa el nombre interno del campo: "${r.data.error}"`);
});
