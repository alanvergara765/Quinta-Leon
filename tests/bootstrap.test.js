'use strict';
/**
 * Simula el arranque en Vercel: se usa api/index.js (la función), el primer administrador se crea
 * desde ADMIN_USERNAME / ADMIN_PASSWORD, y los servicios de ejemplo no reaparecen al reiniciar.
 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ql-boot-'));
process.env.DATABASE_PATH = path.join(tmp, 'boot.db');
process.env.NODE_ENV = 'test';
process.env.ADMIN_USERNAME = 'duenio';
process.env.ADMIN_PASSWORD = 'ClaveInicial2026';
process.env.VERCEL = '1';

const handler = require('../api/index.js');
const dbm = require('../server/db');
const config = require('../server/config');

let server;
let base;
after(() => { if (server) server.close(); });

test('la función de Vercel arranca y crea el primer administrador desde las variables de entorno', async () => {
  assert.equal(typeof handler, 'function');
  assert.equal(config.trustProxy, true, 'detrás del proxy de Vercel se usa la IP real');
  server = await new Promise((r) => { const s = require('http').createServer(handler).listen(0, () => r(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
  const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' };

  const bad = await fetch(`${base}/api/auth/login`, { method: 'POST', headers, body: JSON.stringify({ username: 'duenio', password: 'incorrecta99' }) });
  assert.equal(bad.status, 401);
  const ok = await fetch(`${base}/api/auth/login`, { method: 'POST', headers, body: JSON.stringify({ username: 'duenio', password: 'ClaveInicial2026' }) });
  assert.equal(ok.status, 200);
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  const me = await fetch(`${base}/api/admin/me`, { headers: { Cookie: cookie } });
  assert.equal((await me.json()).user.username, 'duenio');

  // La clave del administrador se guarda con hash, nunca en texto plano
  const row = await dbm.get().get('SELECT password_hash FROM users WHERE username = ?', 'duenio');
  assert.match(row.password_hash, /^\$2[aby]\$12\$/);
  assert.ok(!JSON.stringify(row).includes('ClaveInicial2026'));

  // La configuración interna no se expone en la API
  const settings = await (await fetch(`${base}/api/admin/settings`, { headers: { Cookie: cookie } })).json();
  assert.equal(settings.settings.schema_version, undefined);
});

test('los servicios de ejemplo se cargan una sola vez: si se borran, no reaparecen al reiniciar', async () => {
  const db = dbm.get();
  assert.equal((await db.get('SELECT COUNT(*) n FROM services WHERE is_demo = 1')).n, 5);
  await db.run('DELETE FROM services');
  const again = await dbm.open(`file:${process.env.DATABASE_PATH}`);
  try {
    assert.equal((await again.get('SELECT COUNT(*) n FROM services')).n, 0);
  } finally {
    again.close();
  }
});

test('un segundo arranque no duplica al administrador', async () => {
  const again = await dbm.open(`file:${process.env.DATABASE_PATH}`);
  try {
    assert.equal((await again.get("SELECT COUNT(*) n FROM users WHERE username = 'duenio'")).n, 1);
  } finally {
    again.close();
  }
});

test('ADMIN_RESET_PASSWORD=1 restablece la clave de un administrador existente', async () => {
  const dbm2 = require('../server/db');
  const conn = dbm2.get();
  const before = await conn.get('SELECT COUNT(*) AS n FROM users');
  config.adminPassword = 'ClaveNueva2026';
  // Sin la bandera, cambiar la variable no modifica al usuario ya creado
  await require('../server/db').bootstrapAdmin(conn);
  let ok = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body: JSON.stringify({ username: 'duenio', password: 'ClaveNueva2026' }) });
  assert.equal(ok.status, 401);
  // Con la bandera, sí
  config.adminReset = true;
  await require('../server/db').bootstrapAdmin(conn);
  config.adminReset = false;
  ok = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body: JSON.stringify({ username: 'duenio', password: 'ClaveNueva2026' }) });
  assert.equal(ok.status, 200);
  const after2 = await conn.get('SELECT COUNT(*) AS n FROM users');
  assert.equal(after2.n, before.n, 'no se duplican usuarios');
});
