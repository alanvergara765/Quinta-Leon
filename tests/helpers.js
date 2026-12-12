'use strict';
/** Levanta la aplicación con una base de datos temporal y ofrece un cliente HTTP con cookies. */
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ql-test-'));
process.env.DATABASE_PATH = path.join(tmp, 'test.db');
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.NODE_ENV = 'test';
process.env.ADMIN_USERNAME = '';
process.env.ADMIN_PASSWORD = '';

const dbm = require('../server/db');
const auth = require('../server/auth');
const { createApp } = require('../server/app');
const { today, addDays } = require('../server/lib/time');

const ADMIN = { username: 'propietario', password: 'ClaveDePrueba2026' };

async function start() {
  await dbm.whenReady();
  const db = dbm.get();
  // Instalación nueva: el primer usuario queda registrado como cuenta principal (por su ID).
  if (!await db.get('SELECT id FROM users WHERE username = ?', ADMIN.username)) {
    await dbm.createFirstOwner(db, ADMIN.username, 'Propietario', await auth.hashPassword(ADMIN.password), 'pruebas');
  }
  const app = createApp();
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { server, base, db, tmp };
}

function client(base) {
  let cookie = '';
  async function req(method, url, body, { csrf = true, raw } = {}) {
    const headers = {};
    if (csrf) headers['X-Requested-With'] = 'fetch';
    if (cookie) headers.Cookie = cookie;
    let payload = raw;
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + url, { method, headers, body: payload });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
    let data = null;
    const text = await res.text();
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }
  return {
    get: (u, o) => req('GET', u, undefined, o),
    post: (u, b, o) => req('POST', u, b, o),
    put: (u, b, o) => req('PUT', u, b, o),
    del: (u, o) => req('DELETE', u, undefined, o),
    raw: req,
    login: async (creds = ADMIN) => req('POST', '/api/auth/login', creds),
    get cookie() { return cookie; },
  };
}

module.exports = { start, client, ADMIN, today, addDays, dbm };
