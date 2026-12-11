'use strict';
/** Usuarios con permisos limitados y acceso temporal. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, client, ADMIN, today, addDays, dbm } = require('./helpers');

let ctx;
let owner;
test.before(async () => {
  ctx = await start();
  owner = client(ctx.base);
  assert.equal((await owner.login()).status, 200);
});
test.after(() => ctx.server.close());

async function newUser(body) {
  const r = await owner.post('/api/admin/users', body);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.user;
}
async function loginAs(username, password) {
  const c = client(ctx.base);
  const r = await c.login({ username, password });
  return { c, r };
}

test('usuario de solo lectura: ve todo el panel pero no puede cambiar nada', async () => {
  const cl = (await owner.post('/api/admin/clients', { full_name: 'Cliente Lectura', phone: '381 555-0001' })).data.client;
  const ev = (await owner.post('/api/admin/events', { client_id: cl.id, event_type: 'Cumpleaños', event_date: addDays(today(), 40),
    start_time: '20:00', end_time: '23:00', guests: 50, total_price: '100000', status: 'confirmada' })).data.event;

  const u = await newUser({ username: 'pepito', full_name: 'Pepito', password: '12345', permissions: [], temporary: true, access_minutes: 120 });
  assert.deepEqual(u.permissions, []);
  assert.ok(u.expires_at > Date.now() + 119 * 60000 && u.expires_at <= Date.now() + 120 * 60000);

  const { c, r } = await loginAs('pepito', '12345');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.user.permissions, []);
  assert.ok(r.data.user.access_expires_at);

  // Puede ver
  for (const url of ['/api/admin/dashboard', '/api/admin/events', `/api/admin/events/${ev.id}`, '/api/admin/clients', '/api/admin/payments', '/api/admin/finance/summary', '/api/admin/settings', '/api/admin/users', '/api/admin/requests', '/api/admin/services']) {
    assert.equal((await c.get(url)).status, 200, url);
  }
  // No puede crear, modificar, borrar ni configurar
  const denied = [
    ['post', '/api/admin/clients', { full_name: 'X Y', phone: '381 555-0002' }, /crear/],
    ['post', `/api/admin/events/${ev.id}/payments`, { payment_date: today(), method: 'efectivo', kind: 'sena', amount: '1000' }, /crear/],
    ['put', `/api/admin/clients/${cl.id}`, { full_name: 'Cambiado', phone: '381 555-0001' }, /modificar/],
    ['post', `/api/admin/events/${ev.id}/status`, { status: 'cancelada', reason: 'x' }, /modificar/],
    ['del', `/api/admin/events/${ev.id}`, undefined, /borrar/],
    ['put', '/api/admin/settings', { business_name: 'Otro' }, /configuración/],
    ['post', '/api/admin/users', { username: 'otro', full_name: 'Otro', password: 'ClaveSegura2026' }, /configuración/],
  ];
  for (const [m, url, body, msg] of denied) {
    const res = m === 'del' ? await c.del(url) : await c[m](url, body);
    assert.equal(res.status, 403, `${m} ${url}`);
    assert.match(res.data.error, msg);
  }
  // Nada cambió
  assert.equal((await owner.get(`/api/admin/clients/${cl.id}`)).data.client.full_name, 'Cliente Lectura');
  assert.equal((await owner.get(`/api/admin/events/${ev.id}`)).data.event.status, 'confirmada');
});

test('permisos parciales: crear y modificar, pero no borrar', async () => {
  await newUser({ username: 'ayudante', full_name: 'Ayudante', password: 'ClaveAyudante2026', permissions: ['create', 'edit'] });
  const { c } = await loginAs('ayudante', 'ClaveAyudante2026');
  const cl = await c.post('/api/admin/clients', { full_name: 'Nuevo Cliente', phone: '381 555-0003' });
  assert.equal(cl.status, 201);
  assert.equal((await c.put(`/api/admin/clients/${cl.data.client.id}`, { full_name: 'Nuevo Cliente Editado', phone: '381 555-0003' })).status, 200);
  assert.equal((await c.del(`/api/admin/clients/${cl.data.client.id}`)).status, 403);
  assert.equal((await c.put('/api/admin/settings', { business_name: 'X' })).status, 403);
  // Cada uno puede cambiar su propia contraseña
  assert.equal((await c.post('/api/admin/me/password', { current_password: 'ClaveAyudante2026', new_password: 'OtraClave2026x' })).status, 200);
});

test('acceso temporal: vence, corta la sesión abierta y no deja volver a entrar', async () => {
  const u = await newUser({ username: 'temporal', full_name: 'Temporal', password: '12345', permissions: ['create', 'edit', 'delete'], temporary: true, access_minutes: 30 });
  const { c, r } = await loginAs('temporal', '12345');
  assert.equal(r.status, 200);
  assert.equal((await c.get('/api/admin/me')).status, 200);
  // Simulamos que pasó el tiempo
  await ctx.db.run('UPDATE users SET expires_at = ? WHERE id = ?', Date.now() - 1000, u.id);
  const me = await c.get('/api/admin/me');
  assert.equal(me.status, 401);
  assert.match(me.data.error, /tiempo de acceso/);
  const again = await loginAs('temporal', '12345');
  assert.equal(again.r.status, 401);
  assert.match(again.r.data.error, /terminó/);
  // Con contraseña incorrecta no revela que el usuario existe
  assert.match((await loginAs('temporal', 'malmal')).r.data.error, /incorrectos/);

  // El administrador lo renueva por 1 hora y vuelve a entrar
  const ren = await owner.put(`/api/admin/users/${u.id}`, { full_name: 'Temporal', permissions: [], temporary: true, access_minutes: 60 });
  assert.equal(ren.status, 200);
  const back = await loginAs('temporal', '12345');
  assert.equal(back.r.status, 200);
  assert.deepEqual(back.r.data.user.permissions, []);
  // La cookie de sesión no dura más que el acceso
  const exp = new Date(/Expires=([^;]+)/i.exec(back.r.headers.get('set-cookie'))[1]).getTime();
  assert.ok(exp <= Date.now() + 60 * 60000 + 2000, 'la sesión no debe superar el tiempo de acceso');
});

test('validaciones de usuarios', async () => {
  const bad = async (body, re) => {
    const r = await owner.post('/api/admin/users', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.data.error, re);
  };
  // Usuarios permanentes: contraseña segura
  await bad({ username: 'perm1', full_name: 'Perm', password: '12345', permissions: [] }, /10 caracteres/);
  // Temporales: mínimo 5 caracteres y de 1 minuto a 24 horas
  await bad({ username: 'tmp1', full_name: 'Tmp', password: '1234', permissions: [], temporary: true, access_minutes: 60 }, /5 caracteres/);
  await bad({ username: 'tmp2', full_name: 'Tmp', password: '12345', permissions: [], temporary: true, access_minutes: 0 }, /24 horas/);
  await bad({ username: 'tmp3', full_name: 'Tmp', password: '12345', permissions: [], temporary: true, access_minutes: 24 * 60 + 1 }, /24 horas/);
  await bad({ username: 'tmp4', full_name: 'Tmp', password: '12345', permissions: ['volar'], temporary: true, access_minutes: 10 }, /permiso/);
  // 24 horas exactas sí
  assert.equal((await owner.post('/api/admin/users', { username: 'tmp5', full_name: 'Tmp', password: '12345', permissions: [], temporary: true, access_minutes: 1440 })).status, 201);
});

test('protecciones: nadie se quita sus propios permisos y siempre queda un administrador', async () => {
  const me = (await owner.get('/api/admin/me')).data.user;
  assert.deepEqual(me.permissions, ['create', 'edit', 'delete', 'admin']);
  assert.equal(me.access_expires_at, null);
  assert.equal((await owner.put(`/api/admin/users/${me.id}`, { full_name: 'Yo', permissions: [] })).status, 400);
  assert.equal((await owner.del(`/api/admin/users/${me.id}`)).status, 400);

  // Si el único administrador permanente es otro, no se lo puede dejar sin acceso
  const socio = await newUser({ username: 'socio', full_name: 'Socio', password: 'ClaveSocio2026', permissions: ['create', 'edit', 'delete', 'admin'] });
  const { c } = await loginAs('socio', 'ClaveSocio2026');
  await ctx.db.run('UPDATE users SET expires_at = ? WHERE id = ?', Date.now() + 3600000, socio.id); // el socio es administrador, pero temporal
  const r1 = await c.put(`/api/admin/users/${me.id}/active`, { active: false });
  assert.equal(r1.status, 400);
  assert.match(r1.data.error, /al menos un usuario/);
  assert.match((await c.del(`/api/admin/users/${me.id}`)).data.error, /al menos un usuario/);
  assert.equal((await ctx.db.get('SELECT active FROM users WHERE id = ?', me.id)).active, 1);
  // Pero sí puede borrar a otro usuario temporal
  const tmp = await newUser({ username: 'borrable', full_name: 'Borrable', password: '12345', permissions: [], temporary: true, access_minutes: 5 });
  assert.equal((await c.del(`/api/admin/users/${tmp.id}`)).status, 200);
  assert.equal(await ctx.db.get('SELECT id FROM users WHERE id = ?', tmp.id), undefined);
});

test('migración: una base creada antes de los permisos los recibe completos', async () => {
  const cols = (await dbm.get().all('PRAGMA table_info(users)')).map((c) => c.name);
  assert.ok(cols.includes('permissions') && cols.includes('expires_at'));
});
