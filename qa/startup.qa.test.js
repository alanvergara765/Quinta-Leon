'use strict';
/**
 * AUDITORÍA QA — arranque de la base de datos con varias instancias a la vez
 * (en Vercel pueden arrancar dos funciones simultáneamente sobre la misma base Turso).
 * Usa archivos SQLite temporales. Ejecutar: node --test qa/startup.qa.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ql-qa-start-'));
process.env.DATABASE_PATH = path.join(dir, 'x.db');
process.env.ADMIN_USERNAME = '';
const dbm = require('../server/db');

test('ARR-01 dos instancias que arrancan juntas sobre una base nueva no duplican los servicios de demostración', async () => {
  const url = `file:${path.join(dir, 'carrera.db')}`;
  const results = await Promise.allSettled([dbm.open(url), dbm.open(url)]);
  const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  assert.ok(ok.length >= 1, 'al menos una instancia arranca');
  const rows = await ok[0].all('SELECT name, COUNT(*) n FROM services GROUP BY name');
  ok.forEach((c) => c.close());
  const dup = rows.filter((r) => r.n > 1);
  assert.deepEqual(dup, [], `servicios duplicados: ${JSON.stringify(dup)} (instancias que fallaron al arrancar: ${results.filter((r) => r.status === 'rejected').length})`);
});

test('ARR-02 una migración (versión vieja del esquema) con dos instancias a la vez no hace fallar a ninguna', async () => {
  const url = `file:${path.join(dir, 'migracion.db')}`;
  const first = await dbm.open(url);
  // Simula una base creada con la versión 2 (sin columnas de permisos)
  await first.exec(`CREATE TABLE users_old AS SELECT id, username, full_name, password_hash, active, created_at, last_login_at FROM users;
    DROP TABLE users; ALTER TABLE users_old RENAME TO users;`);
  await first.run("UPDATE settings SET value = '2' WHERE key = 'schema_version'");
  first.close();
  const results = await Promise.allSettled([dbm.open(url), dbm.open(url)]);
  const errors = results.filter((r) => r.status === 'rejected').map((r) => r.reason.message);
  results.filter((r) => r.status === 'fulfilled').forEach((r) => r.value.close());
  assert.deepEqual(errors, [], 'ninguna instancia debe fallar al migrar');
});

test('ARR-03 dos instancias con ADMIN_USERNAME sobre una base vacía: arrancan las dos y hay un solo propietario', async () => {
  const config = require('../server/config');
  const url = `file:${path.join(dir, 'primer-usuario.db')}`;
  Object.assign(config, { adminUsername: 'dueno', adminPassword: 'ClaveInicial2026' });
  try {
    const conns = await Promise.all([dbm.open(url), dbm.open(url)]);
    const results = await Promise.allSettled(conns.map((c) => dbm.bootstrapAdmin(c)));
    assert.deepEqual(results.filter((r) => r.status === 'rejected').map((r) => r.reason.message), []);
    const users = await conns[0].all('SELECT id, username FROM users');
    assert.equal(users.length, 1);
    assert.equal(await dbm.getOwnerId(conns[0]), users[0].id);
    conns.forEach((c) => c.close());
  } finally {
    Object.assign(config, { adminUsername: '', adminPassword: '' });
  }
});
