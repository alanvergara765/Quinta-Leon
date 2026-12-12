'use strict';
/**
 * Identificación de la cuenta principal y migración desde el modelo de permisos anterior.
 * Reproduce, con datos ficticios en una base temporal, la situación de la instalación actual:
 * dos usuarios "propietario" (uno con un espacio al final y desactivado), sin cuenta principal.
 * Comprueba que el sistema NO elige a ninguno y que solo una asignación manual por ID lo resuelve.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { start, client, ADMIN, dbm } = require('./helpers');
const config = require('../server/config');
const auth = require('../server/auth');
const adminCore = require('../server/routes/admin-core');

let ctx;
let ids;
const PW = ADMIN.password;

/** Lleva la base a cómo estaba con la versión anterior (esquema 3, sin cuenta principal). */
async function downgradeToV3(db) {
  await db.exec(`
    DROP TRIGGER IF EXISTS owner_cannot_be_disabled;
    DROP TABLE IF EXISTS system_owner;
    UPDATE settings SET value = '3' WHERE key = 'schema_version';`);
}

test.before(async () => {
  // Base de la versión anterior con dos "propietario", ANTES de que arranque la app nueva
  await dbm.whenReady();
  const db = dbm.get();
  await downgradeToV3(db);
  const hash = await auth.hashPassword(PW);
  await db.run("INSERT INTO users (username, full_name, password_hash, active, permissions) VALUES ('propietario ', 'Administrador', ?, 0, 'create,edit,delete,admin')", hash);
  await db.run("INSERT INTO users (username, full_name, password_hash, active, permissions) VALUES ('propietario', 'Administrador', ?, 1, 'create,edit,delete,admin')", hash);
  await db.run("INSERT INTO users (username, full_name, password_hash, active, permissions, expires_at) VALUES ('lector', 'Lector', ?, 1, '', ?)", hash, Date.now() + 3600e3);
  ids = Object.fromEntries((await db.all('SELECT id, username FROM users')).map((u) => [u.username, u.id]));
  // Migración: vuelve a abrir el esquema con el código nuevo
  await dbm.open(config.databaseUrl, config.databaseToken);
  ctx = await start(); // helpers no crea nada porque "propietario" ya existe
});
test.after(() => ctx.server.close());

async function loginAs(username) {
  await adminCore.sessionRouter.loginLimiter.clear();
  const c = client(ctx.base);
  const r = await c.login({ username, password: PW });
  return { c, r };
}

test('migración: no borra ni cambia usuarios y conserva los permisos viejos como respaldo', async () => {
  const rows = await ctx.db.all('SELECT id, username, active, permissions, expires_at FROM users ORDER BY id');
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => [r.username, r.active, r.permissions]), [
    ['propietario ', 0, 'create,edit,delete,admin'], ['propietario', 1, 'create,edit,delete,admin'], ['lector', 1, ''],
  ]);
  assert.equal((await ctx.db.get("SELECT value FROM settings WHERE key = 'schema_version'")).value, '4');
  assert.ok(await ctx.db.get("SELECT name FROM sqlite_master WHERE name = 'system_owner'"));
});

test('sin asignación manual NO hay cuenta principal: ni por estar activo, ni por llamarse "propietario", ni por ADMIN_USERNAME', async () => {
  assert.equal(await dbm.getOwnerId(ctx.db), null);
  // Aunque ADMIN_USERNAME apunte a "propietario", el arranque no asigna nada
  const prev = { u: config.adminUsername, p: config.adminPassword };
  Object.assign(config, { adminUsername: 'propietario', adminPassword: PW });
  try { await dbm.bootstrapAdmin(ctx.db); } finally { Object.assign(config, { adminUsername: prev.u, adminPassword: prev.p }); }
  assert.equal(await dbm.getOwnerId(ctx.db), null);
  const { c, r } = await loginAs('propietario');
  assert.equal(r.status, 200);
  assert.equal(r.data.user.role, 'staff');
  // Sin propietario, las operaciones reservadas quedan cerradas para todos
  assert.equal((await c.get('/api/admin/users')).status, 403);
  assert.equal((await c.post('/api/admin/users', { username: 'nuevo', full_name: 'N', password: 'ClaveSegura2026' })).status, 403);
  assert.equal((await c.put('/api/admin/settings', { business_name: 'X' })).status, 403);
  assert.equal((await c.put(`/api/admin/users/${ids.lector}/active`, { active: false })).status, 403);
});

test('diagnóstico (solo lectura): lista IDs, nombre exacto entre comillas y estado, sin modificar nada', async () => {
  const snap = async () => JSON.stringify(await ctx.db.all('SELECT id, username, full_name, password_hash, active, permissions, expires_at, created_at FROM users ORDER BY id'));
  const before = await snap();
  const { c } = await loginAs('propietario');
  const d = (await c.get('/api/admin/system/owner')).data;
  assert.equal(d.assigned, false);
  const byId = Object.fromEntries(d.users.map((u) => [u.id, u]));
  assert.equal(byId[ids['propietario ']].username_quoted, '"propietario "');
  assert.equal(byId[ids['propietario ']].active, 0);
  assert.equal(byId[ids.propietario].username_quoted, '"propietario"');
  assert.equal(byId[ids.propietario].active, 1);
  assert.equal(d.users[0].password_hash, undefined);
  assert.equal(await snap(), before);
  assert.equal(await dbm.getOwnerId(ctx.db), null);
});

test('asignación manual por ID: rechaza cuentas desactivadas, temporales o inexistentes', async () => {
  await assert.rejects(dbm.assignOwner(ctx.db, ids['propietario '], 'prueba'), /desactivado/);
  await assert.rejects(dbm.assignOwner(ctx.db, ids.lector, 'prueba'), /temporal/);
  await assert.rejects(dbm.assignOwner(ctx.db, 9999, 'prueba'), /No existe/);
  await assert.rejects(dbm.assignOwner(ctx.db, 'propietario', 'prueba'), /no es válido/);
  assert.equal(await dbm.getOwnerId(ctx.db), null);
});

test('OWNER_USER_ID asigna la cuenta indicada una sola vez; después no sirve para cambiarla', async () => {
  const { c } = await loginAs('propietario'); // sesión abierta antes de la asignación
  config.ownerUserId = String(ids.propietario);
  try { await dbm.applyOwnerFromEnv(ctx.db); } finally { config.ownerUserId = ''; }
  assert.equal(await dbm.getOwnerId(ctx.db), ids.propietario);
  // El perfil se lee en cada petición: la sesión abierta ya es de propietario
  assert.equal((await c.get('/api/admin/me')).data.user.role, 'owner');
  assert.equal((await c.get('/api/admin/users')).status, 200);
  assert.deepEqual((await c.get('/api/admin/system/owner')).data, { assigned: true });
  // Intentar reasignar (por variable o por script) no cambia nada
  config.ownerUserId = String(ids.lector);
  try { await dbm.applyOwnerFromEnv(ctx.db); } finally { config.ownerUserId = ''; }
  await assert.rejects(dbm.assignOwner(ctx.db, ids.lector, 'prueba'), /ya está asignada/);
  assert.equal(await dbm.getOwnerId(ctx.db), ids.propietario);
  // El duplicado desactivado sigue intacto: lo resuelve el propietario a mano
  const dup = await ctx.db.get('SELECT active FROM users WHERE id = ?', ids['propietario ']);
  assert.equal(dup.active, 0);
});

test('ADMIN_RESET_PASSWORD no otorga la cuenta principal a otro usuario', async () => {
  const prev = { u: config.adminUsername, p: config.adminPassword, r: config.adminReset };
  Object.assign(config, { adminUsername: 'otro_admin', adminPassword: 'ClaveReset2026', adminReset: true });
  try { await dbm.bootstrapAdmin(ctx.db); } finally { Object.assign(config, { adminUsername: prev.u, adminPassword: prev.p, adminReset: prev.r }); }
  const created = await ctx.db.get("SELECT id, permissions FROM users WHERE username = 'otro_admin'");
  assert.ok(created);
  assert.equal(created.permissions, 'create,edit');
  assert.equal(await dbm.getOwnerId(ctx.db), ids.propietario);
});

test('instalación nueva: el primer usuario creado queda como cuenta principal; si ya hay usuarios, no', async () => {
  const fresh = await dbm.open(`file:${path.join(ctx.tmp, 'nueva.db')}`);
  try {
    const id = await dbm.createFirstOwner(fresh, 'dueno', 'Dueño', await auth.hashPassword(PW), 'prueba');
    assert.equal(await dbm.getOwnerId(fresh), id);
    await assert.rejects(dbm.createFirstOwner(fresh, 'segundo', 'Segundo', 'x', 'prueba'), /ya tiene usuarios/);
    assert.equal(await dbm.getOwnerId(fresh), id);
  } finally { fresh.close(); }
});

test('reversibilidad: la versión anterior del código sigue funcionando sobre la base migrada', async () => {
  // La versión anterior solo usaba users.permissions y users.expires_at, que no se tocan;
  // la tabla nueva system_owner la ignora. Los usuarios creados con el modelo nuevo llevan
  // permissions = 'create,edit', así que con la versión anterior tampoco podrían borrar ni administrar.
  const cols = (await ctx.db.all('PRAGMA table_info(users)')).map((c) => c.name);
  for (const c of ['id', 'username', 'full_name', 'password_hash', 'active', 'permissions', 'expires_at']) assert.ok(cols.includes(c), c);
});
