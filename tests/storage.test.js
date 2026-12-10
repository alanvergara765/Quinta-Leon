'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

function load(env) {
  for (const k of ['BLOB_READ_WRITE_TOKEN', 'BLOB_STORE_ID']) delete process.env[k];
  Object.assign(process.env, env);
  for (const m of ['../server/config', '../server/lib/storage']) delete require.cache[require.resolve(m)];
  return require('../server/lib/storage');
}

test('storage: sin variables usa disco local', () => {
  assert.equal(load({}).useBlob(), false);
});
test('storage: BLOB_READ_WRITE_TOKEN activa Vercel Blob', () => {
  assert.equal(load({ BLOB_READ_WRITE_TOKEN: 'x' }).useBlob(), true);
});
test('storage: solo BLOB_STORE_ID (OIDC) activa Vercel Blob', () => {
  assert.equal(load({ BLOB_STORE_ID: 'store_abc' }).useBlob(), true);
  load({});
});

test('storage: con BLOB_STORE_ID pasa el storeId y el token OIDC de la petición', () => {
  const s = load({ BLOB_STORE_ID: 'store_abc' });
  assert.deepEqual(s.blobAuth('oidc123'), { storeId: 'store_abc', oidcToken: 'oidc123' });
  assert.deepEqual(load({ BLOB_READ_WRITE_TOKEN: 'tok', BLOB_STORE_ID: 'store_abc' }).blobAuth('oidc123'), { token: 'tok' });
  load({});
});
