'use strict';
/**
 * H-03: en Vercel las páginas (HTML, JS, CSS) se sirven sin pasar por Express, así que las
 * cabeceras de seguridad se declaran en vercel.json. Esta prueba verifica que sean exactamente
 * las mismas que pone el servidor (helmet) en producción, para que no se desincronicen.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
require('./helpers'); // base temporal aislada

test('vercel.json declara para todas las rutas las mismas cabeceras de seguridad que el servidor', async () => {
  const config = require('../server/config');
  const prev = config.isProduction;
  config.isProduction = true; // como en producción (incluye upgrade-insecure-requests)
  let served;
  try {
    const { createApp } = require('../server/app');
    const server = await new Promise((r) => { const s = createApp().listen(0, () => r(s)); });
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/`);
      served = Object.fromEntries([...res.headers].map(([k, v]) => [k.toLowerCase(), v]));
    } finally { server.close(); }
  } finally { config.isProduction = prev; }

  const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8'));
  const rule = (vercel.headers || []).find((x) => x.source === '/(.*)');
  assert.ok(rule, 'vercel.json no tiene una regla de cabeceras para todas las rutas');
  const declared = Object.fromEntries(rule.headers.map((x) => [x.key.toLowerCase(), x.value]));
  for (const k of ['content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy',
    'strict-transport-security', 'cross-origin-opener-policy', 'cross-origin-resource-policy', 'x-permitted-cross-domain-policies']) {
    assert.equal(declared[k], served[k], `cabecera ${k}`);
  }
});
