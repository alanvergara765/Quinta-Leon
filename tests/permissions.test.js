'use strict';
/**
 * Modelo de usuarios: una cuenta principal (propietario) con control total y usuarios adicionales
 * con perfil operativo. Todo se verifica por la API (el servidor), no por la interfaz.
 * Base temporal y datos ficticios (ver helpers.js).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, client, ADMIN, today, addDays, dbm } = require('./helpers');
const adminCore = require('../server/routes/admin-core');
const publicRoutes = require('../server/routes/public');

let ctx;
let owner;
let ownerId;
const STAFF_PW = 'ClaveStaff2026';

test.before(async () => {
  ctx = await start();
  owner = client(ctx.base);
  assert.equal((await owner.login()).status, 200);
  ownerId = await dbm.getOwnerId(ctx.db);
});
test.after(() => ctx.server.close());

async function newStaff(username, extra = {}) {
  const r = await owner.post('/api/admin/users', { username, full_name: username, password: STAFF_PW, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.user;
}
async function loginAs(username, password = STAFF_PW) {
  await adminCore.sessionRouter.loginLimiter.clear();
  const c = client(ctx.base);
  const r = await c.login({ username, password });
  return { c, r };
}
async function staffClient(username, extra) {
  const u = await newStaff(username, extra);
  const { c, r } = await loginAs(username);
  assert.equal(r.status, 200);
  return { c, u };
}
let n = 0;
async function fixture() {
  n += 1;
  const cl = (await owner.post('/api/admin/clients', { full_name: `Cliente Ficticio ${n}`, phone: `381 555-${String(1000 + n)}` })).data.client;
  const ev = (await owner.post('/api/admin/events', { client_id: cl.id, event_type: 'Cumpleaños', event_date: addDays(today(), 50 + n * 2),
    start_time: '20:00', end_time: '23:00', guests: 40, total_price: '100000', status: 'presupuesto_enviado' })).data.event;
  const pay = (await owner.post(`/api/admin/events/${ev.id}/payments`, { payment_date: today(), method: 'efectivo', kind: 'sena', amount: '1000' })).data.event.payments[0];
  const svc = (await owner.post('/api/admin/services', { name: `Servicio Ficticio ${n}`, price_unit: 'evento' })).data.service;
  await publicRoutes.requestLimiter.clear();
  const rq = (await client(ctx.base).post('/api/public/requests', { full_name: `Solicitante ${n}`, phone: `381 555-${String(2000 + n)}`,
    event_type: 'Cumpleaños', event_date: addDays(today(), 51 + n * 2), start_time: '20:00', duration_hours: 3, guests: 10 })).data;
  assert.ok(cl && ev && pay && svc && rq.reference, 'fixture incompleta');
  return { cl, ev, pay, svc, rq: rq.reference };
}

/* ------------------------------- Propietario ------------------------------- */

test('propietario: se identifica por su ID interno y la API lo informa como cuenta principal', async () => {
  assert.ok(Number.isInteger(ownerId));
  const me = (await owner.get('/api/admin/me')).data.user;
  assert.equal(me.id, ownerId);
  assert.equal(me.role, 'owner');
  assert.equal(me.access_expires_at, null);
  assert.equal(me.permissions, undefined, 'ya no hay permisos individuales');
  assert.deepEqual((await owner.get('/api/admin/system/owner')).data, { assigned: true });
});

test('propietario: crea, modifica, restablece la contraseña, desactiva, reactiva y borra usuarios adicionales', async () => {
  const u = await newStaff('ayudante1');
  assert.equal(u.role, 'staff');
  const { c } = await loginAs('ayudante1');
  // Modificar (nombre + vencimiento) cierra sus sesiones
  assert.equal((await owner.put(`/api/admin/users/${u.id}`, { full_name: 'Ayudante Uno', temporary: true, access_minutes: 90 })).status, 200);
  assert.equal((await c.get('/api/admin/me')).status, 401, 'la sesión abierta se cerró al modificarlo');
  const row = await ctx.db.get('SELECT full_name, expires_at FROM users WHERE id = ?', u.id);
  assert.equal(row.full_name, 'Ayudante Uno');
  assert.ok(Math.abs(Number(row.expires_at) - (Date.now() + 90 * 60000)) < 60000);
  // Restablecer contraseña
  assert.equal((await owner.put(`/api/admin/users/${u.id}`, { full_name: 'Ayudante Uno', password: 'OtraClave2026' })).status, 200);
  assert.equal((await loginAs('ayudante1')).r.status, 401, 'la contraseña vieja ya no sirve');
  const { c: c2, r } = await loginAs('ayudante1', 'OtraClave2026');
  assert.equal(r.status, 200);
  // Desactivar: la sesión abierta deja de funcionar al instante
  assert.equal((await owner.put(`/api/admin/users/${u.id}/active`, { active: false })).status, 200);
  assert.equal((await c2.get('/api/admin/events')).status, 401);
  assert.equal((await loginAs('ayudante1', 'OtraClave2026')).r.status, 401);
  // Reactivar
  assert.equal((await owner.put(`/api/admin/users/${u.id}/active`, { active: true })).status, 200);
  const { c: c3 } = await loginAs('ayudante1', 'OtraClave2026');
  assert.equal((await c3.get('/api/admin/me')).status, 200);
  // Borrar: la sesión deja de funcionar y el usuario desaparece
  assert.equal((await owner.del(`/api/admin/users/${u.id}`)).status, 200);
  assert.equal((await c3.get('/api/admin/me')).status, 401);
  assert.equal(await ctx.db.get('SELECT id FROM users WHERE id = ?', u.id), undefined);
});

test('propietario: elimina definitivamente reservas, pagos, clientes, servicios y solicitudes', async () => {
  const f = await fixture();
  assert.equal((await owner.del(`/api/admin/payments/${f.pay.id}`)).status, 200);
  assert.equal((await owner.del(`/api/admin/events/${f.ev.id}`)).status, 200);
  assert.equal((await owner.del(`/api/admin/clients/${f.cl.id}`)).status, 200);
  assert.equal((await owner.del(`/api/admin/services/${f.svc.id}`)).status, 200);
  assert.equal((await owner.del(`/api/admin/requests/${f.rq}`)).status, 200);
  for (const [t, id] of [['payments', f.pay.id], ['events', f.ev.id], ['clients', f.cl.id], ['services', f.svc.id], ['requests', f.rq]]) {
    assert.equal(await ctx.db.get(`SELECT id FROM ${t} WHERE id = ?`, id), undefined, t);
  }
  assert.equal((await owner.put('/api/admin/settings', { tagline: 'Frase de prueba' })).status, 200);
});

test('propietario: su cuenta no se modifica, desactiva ni borra por la API (tampoco él mismo)', async () => {
  for (const [m, u, b] of [
    ['put', `/api/admin/users/${ownerId}`, { full_name: 'Otro', temporary: true, access_minutes: 5 }],
    ['put', `/api/admin/users/${ownerId}/active`, { active: false }],
    ['del', `/api/admin/users/${ownerId}`],
  ]) {
    const r = m === 'del' ? await owner.del(u) : await owner[m](u, b);
    assert.equal(r.status, 403, `${m} ${u}`);
  }
  const row = await ctx.db.get('SELECT active, expires_at, full_name FROM users WHERE id = ?', ownerId);
  assert.deepEqual({ ...row }, { active: 1, expires_at: null, full_name: 'Propietario' });
});

test('propietario: la base misma impide desactivarlo, ponerle vencimiento o borrarlo', async () => {
  await assert.rejects(ctx.db.run('UPDATE users SET active = 0 WHERE id = ?', ownerId), /cuenta principal/);
  await assert.rejects(ctx.db.run('UPDATE users SET expires_at = 1 WHERE id = ?', ownerId), /cuenta principal/);
  await assert.rejects(ctx.db.run('DELETE FROM users WHERE id = ?', ownerId), /FOREIGN KEY/i);
  await assert.rejects(ctx.db.run("INSERT INTO system_owner (id, user_id, assigned_by) VALUES (2, ?, 'x')", ownerId), /CHECK|UNIQUE/i);
  assert.equal(await dbm.getOwnerId(ctx.db), ownerId);
});

/* ---------------------------- Usuarios adicionales ---------------------------- */

test('adicional: crea y modifica reservas, cambia estados y cancela (sin borrar)', async () => {
  const { c } = await staffClient('operador1');
  const cl = (await c.post('/api/admin/clients', { full_name: 'Cliente Del Operador', phone: '381 555-3001' }));
  assert.equal(cl.status, 201);
  const ev = await c.post('/api/admin/events', { client_id: cl.data.client.id, event_type: 'Aniversario', event_date: addDays(today(), 120),
    start_time: '20:00', end_time: '23:00', guests: 30, total_price: '50000', status: 'presupuesto_enviado' });
  assert.equal(ev.status, 201, JSON.stringify(ev.data));
  const e = ev.data.event;
  const put = await c.put(`/api/admin/events/${e.id}`, { client_id: e.client_id, event_type: 'Aniversario', event_date: e.event_date,
    start_time: '20:00', end_time: '23:30', guests: 35, total_price: '60000', status: 'presupuesto_enviado' });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  assert.equal((await c.post(`/api/admin/events/${e.id}/status`, { status: 'confirmada' })).status, 200);
  assert.equal((await c.post(`/api/admin/events/${e.id}/status`, { status: 'cancelada', reason: 'El cliente desistió' })).status, 200);
  const row = await ctx.db.get('SELECT status, guests, total_price_cents FROM events WHERE id = ?', e.id);
  assert.deepEqual({ ...row }, { status: 'cancelada', guests: 35, total_price_cents: 6000000 });
});

test('adicional: aprueba, rechaza y reabre solicitudes', async () => {
  const { c } = await staffClient('operador2');
  const a = await fixture();
  const b = await fixture();
  const ap = await c.post(`/api/admin/requests/${a.rq}/approve`, { total_price: '80000' });
  assert.equal(ap.status, 201, JSON.stringify(ap.data));
  assert.equal((await ctx.db.get('SELECT status FROM requests WHERE id = ?', a.rq)).status, 'aprobada');
  assert.equal((await c.post(`/api/admin/requests/${b.rq}/reject`, { reason: 'Sin disponibilidad' })).status, 200);
  assert.equal((await ctx.db.get('SELECT status FROM requests WHERE id = ?', b.rq)).status, 'rechazada');
  assert.equal((await c.post(`/api/admin/requests/${b.rq}/reopen`, {})).status, 200);
  assert.equal((await ctx.db.get('SELECT status FROM requests WHERE id = ?', b.rq)).status, 'pendiente');
});

test('adicional: registra y modifica pagos; el saldo se recalcula', async () => {
  const { c } = await staffClient('operador3');
  const f = await fixture();
  const reg = await c.post(`/api/admin/events/${f.ev.id}/payments`, { payment_date: today(), method: 'transferencia', kind: 'parcial', amount: '20000' });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  const p = reg.data.event.payments.find((x) => x.amount_cents === 2000000);
  const mod = await c.put(`/api/admin/payments/${p.id}`, { payment_date: today(), method: 'transferencia', kind: 'parcial', amount: '25000' });
  assert.equal(mod.status, 200, JSON.stringify(mod.data));
  assert.equal(mod.data.event.balance_cents, 10000000 - 100000 - 2500000);
});

test('adicional: crea y modifica clientes y servicios, y activa/desactiva servicios', async () => {
  const { c } = await staffClient('operador4');
  const cl = await c.post('/api/admin/clients', { full_name: 'Cliente Nuevo', phone: '381 555-4001' });
  assert.equal(cl.status, 201);
  assert.equal((await c.put(`/api/admin/clients/${cl.data.client.id}`, { full_name: 'Cliente Corregido', phone: '381 555-4001' })).status, 200);
  const s = await c.post('/api/admin/services', { name: 'Servicio Del Operador', price_unit: 'evento' });
  assert.equal(s.status, 201);
  const id = s.data.service.id;
  assert.equal((await c.put(`/api/admin/services/${id}`, { name: 'Servicio Corregido', price_unit: 'evento', active: false })).status, 200);
  assert.equal((await ctx.db.get('SELECT active, name FROM services WHERE id = ?', id)).active, 0);
  assert.equal((await c.put(`/api/admin/services/${id}`, { name: 'Servicio Corregido', price_unit: 'evento', active: true })).status, 200);
  assert.equal((await ctx.db.get('SELECT active FROM services WHERE id = ?', id)).active, 1);
});

test('adicional: NO elimina definitivamente ningún registro (ni con la dirección escrita de otra forma)', async () => {
  const { c } = await staffClient('operador5');
  const f = await fixture();
  const targets = [
    ['payments', f.pay.id, `/payments/${f.pay.id}`], ['events', f.ev.id, `/events/${f.ev.id}`], ['clients', f.cl.id, `/clients/${f.cl.id}`],
    ['services', f.svc.id, `/services/${f.svc.id}`], ['requests', f.rq, `/requests/${f.rq}`],
  ];
  for (const [table, id, path] of targets) {
    for (const p of [path, `${path}/`, path.toUpperCase(), `/API/ADMIN${path}`.toUpperCase()]) {
      const url = p.startsWith('/API') ? p : `/api/admin${p}`;
      const r = await c.del(url);
      assert.ok(r.status === 403 || r.status === 404, `DELETE ${url} → ${r.status}`);
    }
    assert.ok(await ctx.db.get(`SELECT id FROM ${table} WHERE id = ?`, id), `${table} ${id} sigue existiendo`);
  }
  assert.equal((await c.del('/api/admin/gallery/1')).status, 403);
});

test('adicional: no crea ni modifica usuarios, ni toca la cuenta principal', async () => {
  const { c, u } = await staffClient('operador6');
  const other = await newStaff('companero');
  const before = JSON.stringify(await ctx.db.all('SELECT id, username, full_name, active, expires_at, password_hash FROM users ORDER BY id'));
  const tries = [
    ['post', '/api/admin/users', { username: 'intruso', full_name: 'Intruso', password: 'ClaveSegura2026', role: 'owner', is_owner: true }],
    ['put', `/api/admin/users/${other.id}`, { full_name: 'Cambiado', password: 'ClaveNueva2026' }],
    ['put', `/api/admin/users/${other.id}/active`, { active: false }],
    ['del', `/api/admin/users/${other.id}`],
    ['put', `/api/admin/users/${ownerId}`, { full_name: 'Apropiado', password: 'ClaveNueva2026' }],
    ['put', `/api/admin/users/${ownerId}/active`, { active: false }],
    ['del', `/api/admin/users/${ownerId}`],
    ['put', `/api/admin/users/${u.id}`, { full_name: 'Yo', role: 'owner' }],
  ];
  for (const [m, url, b] of tries) {
    const r = m === 'del' ? await c.del(url) : await c[m](url, b);
    assert.equal(r.status, 403, `${m} ${url} → ${r.status}`);
  }
  assert.equal((await c.get('/api/admin/users')).status, 403, 'tampoco ve la lista de usuarios');
  assert.equal(JSON.stringify(await ctx.db.all('SELECT id, username, full_name, active, expires_at, password_hash FROM users ORDER BY id')), before);
});

test('adicional: no puede cambiar sus propios privilegios ni la configuración; sí su propia contraseña', async () => {
  const { c, u } = await staffClient('operador7');
  const settingsBefore = JSON.stringify(await ctx.db.all('SELECT * FROM settings ORDER BY key'));
  assert.equal((await c.put('/api/admin/settings', { business_name: 'Salón Tomado', whatsapp: '+54 9 11 0000-0000' })).status, 403);
  assert.equal((await c.post('/api/admin/gallery', {})).status, 403);
  assert.equal((await c.put('/api/admin/gallery/1', { caption: 'x' })).status, 403);
  assert.equal(JSON.stringify(await ctx.db.all('SELECT * FROM settings ORDER BY key')), settingsBefore);
  // El único cambio sobre sí mismo es la contraseña, y no altera su perfil
  assert.equal((await c.post('/api/admin/me/password', { current_password: STAFF_PW, new_password: 'MiClaveNueva2026', role: 'owner' })).status, 200);
  const me = (await c.get('/api/admin/me')).data.user;
  assert.equal(me.role, 'staff');
  assert.equal(await dbm.getOwnerId(ctx.db), ownerId);
  assert.notEqual(me.id, ownerId);
  assert.equal(u.role, 'staff');
});

test('adicional: al vencer pierde el acceso al instante y no puede recuperarlo solo', async () => {
  const { c, u } = await staffClient('temporal1', { temporary: true, access_minutes: 30 });
  assert.ok((await c.get('/api/admin/me')).data.user.access_expires_at > Date.now());
  await ctx.db.run('UPDATE users SET expires_at = ? WHERE id = ?', Date.now() - 1000, u.id); // simula que pasó el tiempo
  assert.equal((await c.get('/api/admin/events')).status, 401);
  assert.equal((await c.post('/api/admin/clients', { full_name: 'Tarde', phone: '381 555-5001' })).status, 401);
  const again = await loginAs('temporal1');
  assert.equal(again.r.status, 401);
  assert.match(again.r.data.error, /terminó/);
  // Solo el propietario lo renueva
  assert.equal((await owner.put(`/api/admin/users/${u.id}`, { full_name: 'temporal1', temporary: true, access_minutes: 10 })).status, 200);
  assert.equal((await loginAs('temporal1')).r.status, 200);
});

test('alta de usuarios: contraseña segura, vencimiento de 1 minuto a 24 horas y sin elegir permisos', async () => {
  const bad = async (body, re) => {
    const r = await owner.post('/api/admin/users', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.data.error, re);
  };
  await bad({ username: 'debil1', full_name: 'Débil', password: '12345', temporary: true, access_minutes: 60 }, /10 caracteres/);
  await bad({ username: 'debil2', full_name: 'Débil', password: 'solamenteletras' }, /letras y números/);
  await bad({ username: 'tmp0', full_name: 'Tmp', password: STAFF_PW, temporary: true, access_minutes: 0 }, /24 horas/);
  await bad({ username: 'tmp9', full_name: 'Tmp', password: STAFF_PW, temporary: true, access_minutes: 24 * 60 + 1 }, /24 horas/);
  const u = await newStaff('conextras', { permissions: ['create', 'edit', 'delete', 'admin'], role: 'owner' });
  assert.equal(u.role, 'staff', 'los datos de permisos enviados se ignoran');
  assert.equal((await ctx.db.get('SELECT permissions FROM users WHERE id = ?', u.id)).permissions, 'create,edit');
  assert.equal(await dbm.getOwnerId(ctx.db), ownerId);
  assert.equal((await owner.post('/api/admin/users', { username: ADMIN.username.toUpperCase(), full_name: 'Copia', password: STAFF_PW })).status, 409);
});
