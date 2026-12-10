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

test('storage: con un Blob privado guarda como privada y el sitio entrega la foto en /media', async () => {
  const blobPath = require.resolve('@vercel/blob');
  const realBlob = require.cache[blobPath];
  const stored = new Map();
  const calls = [];
  require.cache[blobPath] = { id: blobPath, filename: blobPath, loaded: true, exports: {
    put: async (key, buf, opts) => {
      calls.push(opts.access);
      if (opts.access === 'public') throw new Error('Vercel Blob: Cannot use public access on a private store. The store is configured with private access.');
      stored.set(key, { buf, type: opts.contentType });
      return { url: `https://store.private.blob.vercel-storage.com/${key}` };
    },
    get: async (pathname) => {
      const f = stored.get(pathname);
      if (!f) return null;
      return { statusCode: 200, stream: new Blob([f.buf]).stream(), blob: { contentType: f.type } };
    },
    del: async () => {},
  } };
  try {
    const s = load({ BLOB_STORE_ID: 'store_abc' });
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const saved = await s.save(jpg, 'image/jpeg', { oidcToken: 'oidc' });
    assert.match(saved.url, /^\/media\/galeria\/\d+-[0-9a-f]{16}\.jpg$/);
    assert.match(saved.key, /^https:\/\//);
    assert.deepEqual(calls, ['public', 'private']);
    // La segunda subida ya va directo como privada
    await s.save(jpg, 'image/jpeg');
    assert.deepEqual(calls, ['public', 'private', 'private']);

    const express = require('express');
    const app = express();
    app.get('/media/galeria/:file', s.serveMedia);
    app.use((req, res) => res.status(404).end());
    const server = await new Promise((r) => { const x = app.listen(0, () => r(x)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const res = await fetch(base + saved.url);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), jpg);
    // Nombres que no son fotos de la galería no se sirven
    assert.equal((await fetch(base + '/media/galeria/..%2Fsecreto.txt')).status, 404);
    assert.equal((await fetch(base + '/media/galeria/1-0000000000000000.jpg')).status, 404);
    server.close();
  } finally {
    if (realBlob) require.cache[blobPath] = realBlob; else delete require.cache[blobPath];
    load({});
  }
});
