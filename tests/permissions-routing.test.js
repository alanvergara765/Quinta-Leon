'use strict';
/**
 * Seguridad (H-01 / H-02) con el modelo propietario / usuario adicional: el perfil exigido por
 * cada operación no se puede evadir cambiando mayúsculas, agregando una barra final o escribiendo
 * la dirección de otra forma. Recorre TODAS las rutas de escritura del panel.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { start, client, today, addDays, dbm } = require('./helpers');
const auth = require('../server/auth');
const adminCore = require('../server/routes/admin-core');

let ctx;
let owner;
const ids = {};

test.before(async () => {
  ctx = await start();
  owner = client(ctx.base);
  assert.equal((await owner.login()).status, 200);
  // Datos ficticios sobre los que se intentan las operaciones
  const c = (await owner.post('/api/admin/clients', { full_name: 'Cliente Permisos', phone: '381 555-0101' })).data.client;
  const ev = (await owner.post('/api/admin/events', { client_id: c.id, event_type: 'Cumpleaños', event_date: addDays(today(), 30), start_time: '20:00', end_time: '23:00', guests: 10, total_price: '100000', status: 'presupuesto_enviado' })).data.event;
  const pay = (await owner.post(`/api/admin/events/${ev.id}/payments`, { payment_date: today(), method: 'efectivo', kind: 'sena', amount: '1000' })).data.event.payments[0];
  const svc = (await owner.post('/api/admin/services', { name: 'Servicio Permisos', price_unit: 'evento' })).data.service;
  await require('../server/routes/public').requestLimiter.clear();
  const req = (await client(ctx.base).post('/api/public/requests', { full_name: 'Solicitud Permisos', phone: '381 555-0102', event_type: 'Cumpleaños', event_date: addDays(today(), 31), start_time: '20:00', duration_hours: 3, guests: 10 })).data;
  const victim = (await owner.post('/api/admin/users', { username: 'victima', full_name: 'Víctima', password: 'ClaveVictima2026', temporary: true, access_minutes: 60 })).data.user;
  Object.assign(ids, { client: c.id, event: ev.id, payment: pay.id, service: svc.id, request: req.reference, user: victim.id, owner: await dbm.getOwnerId(ctx.db) });
});
test.after(() => ctx.server.close());

// Todas las rutas de escritura del panel, con el perfil que exigen (staff = cualquier usuario; owner = solo la cuenta principal).
const WRITE_ROUTES = [
  ['POST', '/clients', 'staff', () => ({ full_name: 'Nuevo Por Permiso', phone: '381 555-0199' })],
  ['PUT', '/clients/:client', 'staff', () => ({ full_name: 'Editado Por Permiso', phone: '381 555-0101' })],
  ['DELETE', '/clients/:client', 'owner'],
  ['POST', '/services', 'staff', () => ({ name: 'Servicio Intruso', price_unit: 'evento' })],
  ['PUT', '/services/:service', 'staff', () => ({ name: 'Servicio Editado', price_unit: 'evento', active: true })],
  ['DELETE', '/services/:service', 'owner'],
  ['PUT', '/settings', 'owner', () => ({ business_name: 'Salón Intruso' })],
  ['POST', '/users', 'owner', () => ({ username: 'intruso', full_name: 'Intruso', password: 'ClaveSegura2026', permissions: ['staff', 'staff', 'owner', 'owner'] })],
  ['PUT', '/users/:user', 'owner', () => ({ full_name: 'Víctima', permissions: ['staff', 'staff', 'owner', 'owner'], temporary: true, access_minutes: 60 })],
  ['PUT', '/users/:user/active', 'owner', () => ({ active: false })],
  ['DELETE', '/users/:user', 'owner'],
  ['PUT', '/users/:owner', 'owner', () => ({ full_name: 'Apropiado', password: 'ClaveTomada2026' })],
  ['PUT', '/users/:owner/active', 'owner', () => ({ active: false })],
  ['DELETE', '/users/:owner', 'owner'],
  ['POST', '/gallery', 'owner', () => ({})],
  ['PUT', '/gallery/999', 'owner', () => ({ caption: 'x' })],
  ['DELETE', '/gallery/999', 'owner'],
  ['POST', '/events', 'staff', () => ({ client_id: ids.client, event_type: 'Intruso', event_date: addDays(today(), 40), start_time: '10:00', end_time: '11:00', guests: 1, total_price: '1', status: 'confirmada' })],
  ['PUT', '/events/:event', 'staff', () => ({ client_id: ids.client, event_type: 'Editado', event_date: addDays(today(), 30), start_time: '20:00', end_time: '23:00', guests: 10, total_price: '100000', status: 'presupuesto_enviado' })],
  ['POST', '/events/:event/status', 'staff', () => ({ status: 'cancelada', reason: 'intruso' })],
  ['DELETE', '/events/:event', 'owner'],
  ['POST', '/events/:event/payments', 'staff', () => ({ payment_date: today(), method: 'efectivo', kind: 'parcial', amount: '1' })],
  ['PUT', '/payments/:payment', 'staff', () => ({ payment_date: today(), method: 'efectivo', kind: 'sena', amount: '2' })],
  ['DELETE', '/payments/:payment', 'owner'],
  ['POST', '/requests/:request/approve', 'staff', () => ({ total_price: '1' })],
  ['POST', '/requests/:request/reject', 'staff', () => ({ reason: 'intruso' })],
  ['POST', '/requests/:request/reopen', 'staff', () => ({})],
  ['DELETE', '/requests/:request', 'owner'],
];
const fill = (p) => p.replace(/:(\w+)/g, (_, k) => ids[k]);
/** Variantes de escritura de la misma dirección que Express atiende igual. */
function variants(path) {
  const segs = path.split('/');
  const upperFirst = segs.map((s, i) => (i === 1 ? s.toUpperCase() : s)).join('/');
  const title = segs.map((s) => (s ? s[0].toUpperCase() + s.slice(1) : s)).join('/');
  return [path, `${path}/`, upperFirst, `${upperFirst}/`, title, path.toUpperCase(), `/API/ADMIN${path}`.toUpperCase()];
}
async function snapshot() {
  const t = ['clients', 'services', 'users', 'events', 'payments', 'requests', 'settings', 'gallery_images'];
  const out = {};
  for (const name of t) out[name] = await ctx.db.all(`SELECT * FROM ${name} ORDER BY rowid`);
  for (const u of out.users) delete u.last_login_at; // el login de las pruebas lo actualiza
  return JSON.stringify(out);
}
async function staffUser(username) {
  const r = await owner.post('/api/admin/users', { username, full_name: username, password: 'ClaveStaff2026', temporary: true, access_minutes: 60 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  await adminCore.sessionRouter.loginLimiter.clear();
  const c = client(ctx.base);
  assert.equal((await c.login({ username, password: 'ClaveStaff2026' })).status, 200);
  return c;
}
async function send(c, method, path, body) {
  const url = /^\/API\//.test(path) ? path : `/api/admin${path}`;
  return c.raw(method, url, body ? body() : undefined);
}

test('1-2-7. un usuario adicional no crea administradores ni usuarios con ninguna variante de la dirección', async () => {
  const c = await staffUser('sec_staff');
  for (const p of variants('/users')) {
    const r = await send(c, 'POST', p, () => ({ username: 'escalado', full_name: 'Escalada', password: 'ClaveSegura2026', role: 'owner', permissions: ['admin'] }));
    assert.ok(r.status === 403 || r.status === 404, `POST ${p} → ${r.status}`);
  }
  assert.equal(await ctx.db.get("SELECT id FROM users WHERE username = 'escalado'"), undefined);
});

test('3. un usuario adicional no modifica la configuración con ninguna variante', async () => {
  const c = await staffUser('sec_config');
  for (const p of variants('/settings')) {
    const r = await send(c, 'PUT', p, () => ({ business_name: 'Salón Intruso' }));
    assert.ok(r.status === 403 || r.status === 404, `PUT ${p} → ${r.status}`);
  }
  assert.notEqual((await ctx.db.get("SELECT value FROM settings WHERE key = 'business_name'")).value, 'Salón Intruso');
});

test('4-5-7. TODAS las rutas reservadas al propietario: ninguna variante (mayúsculas, barra final) las abre a un usuario adicional', async () => {
  const c = await staffUser('sec_matriz');
  const before = await snapshot();
  const leaks = [];
  for (const [method, tpl, perm, body] of WRITE_ROUTES) {
    if (perm !== 'owner') continue;
    for (const p of variants(fill(tpl))) {
      const r = await send(c, method, p, body);
      if (r.status !== 403 && r.status !== 404) leaks.push(`${method} ${p} → ${r.status}`);
    }
  }
  assert.deepEqual(leaks, [], 'operaciones que no se rechazaron');
  assert.equal(await snapshot(), before, 'ninguna tabla cambió');
});

test('las rutas operativas siguen abiertas al usuario adicional (no hubo bloqueo de más)', async () => {
  const c = await staffUser('sec_operativo');
  const denied = [];
  for (const [method, tpl, perm, body] of WRITE_ROUTES) {
    if (perm !== 'staff') continue;
    const r = await send(c, method, fill(tpl), body);
    if (r.status === 401 || r.status === 403) denied.push(`${method} ${tpl} → ${r.status}`);
  }
  assert.deepEqual(denied, []);
});

test('6. la cuenta principal conserva sus facultades, también con la dirección escrita de otra forma', async () => {
  assert.equal((await owner.put('/api/admin/SETTINGS/', { business_name: 'Quinta León' })).status, 200);
  const r2 = await owner.post('/api/admin/Users', { username: 'socio_legitimo', full_name: 'Socio', password: 'ClaveSegura2026' });
  assert.equal(r2.status, 201);
  assert.equal(r2.data.user.role, 'staff', 'el propietario solo crea usuarios adicionales');
  assert.equal((await owner.post('/api/admin/clients/', { full_name: 'Alta Legítima', phone: '381 555-0303' })).status, 201);
  const svc = (await owner.post('/api/admin/services', { name: 'Para Borrar', price_unit: 'evento' })).data.service;
  assert.equal((await owner.del(`/api/admin/Services/${svc.id}/`)).status, 200);
  assert.equal((await owner.post('/api/admin/me/password', { current_password: 'ClaveDePrueba2026', new_password: 'ClaveDePrueba2026' })).status, 200);
});

test('las consultas siguen abiertas a cualquier usuario con sesión, salvo la lista de usuarios', async () => {
  const c = await staffUser('lector_consultas');
  for (const u of ['/api/admin/events', `/api/admin/events/${ids.event}`, '/api/admin/clients', '/api/admin/payments', '/api/admin/requests', '/api/admin/services', '/api/admin/settings', '/api/admin/dashboard', '/api/admin/system/owner']) {
    assert.equal((await c.get(u)).status, 200, u);
  }
  for (const u of ['/api/admin/users', '/api/admin/Users', '/api/admin/users/']) assert.equal((await c.get(u)).status, 403, u);
});

test('falla cerrado: una ruta de escritura sin perfil declarado impide arrancar', () => {
  const r = express.Router();
  r.get('/libre', (req, res) => res.end());
  r.post('/con-permiso', auth.allow('staff'), (req, res) => res.end());
  assert.doesNotThrow(() => auth.assertRoutesDeclarePermissions(r));
  r.delete('/olvidada', (req, res) => res.end());
  assert.throws(() => auth.assertRoutesDeclarePermissions(r), /DELETE \/olvidada/);
  const r2 = express.Router();
  r2.all('/todo', (req, res) => res.end());
  assert.throws(() => auth.assertRoutesDeclarePermissions(r2), /\/todo/);
  assert.throws(() => auth.allow('admin'), /Permiso desconocido/);
  assert.throws(() => auth.allow('delete'), /Permiso desconocido/);
});
