'use strict';
/**
 * Almacenamiento de las fotos de la galería.
 *  - Con BLOB_READ_WRITE_TOKEN o BLOB_STORE_ID (Vercel): Vercel Blob (almacenamiento persistente en la nube).
 *    Con solo BLOB_STORE_ID la librería se autentica sola con el token OIDC que Vercel entrega a la función.
 *  - Sin ninguno (desarrollo local): carpeta ./uploads del proyecto.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');

const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const useBlob = () => Boolean(config.blobToken || config.blobStoreId);

/** Opciones de autenticación: token explícito si existe; si no, la librería usa BLOB_STORE_ID + OIDC. */
const blobAuth = () => (config.blobToken ? { token: config.blobToken } : {});

const newName = (mimetype) => `galeria/${Date.now()}-${crypto.randomBytes(8).toString('hex')}${EXT[mimetype]}`;

/** Guarda la imagen y devuelve { url, key } */
async function save(buffer, mimetype) {
  const key = newName(mimetype);
  if (useBlob()) {
    const { put } = require('@vercel/blob');
    const blob = await put(key, buffer, { access: 'public', contentType: mimetype, ...blobAuth(), addRandomSuffix: false });
    return { url: blob.url, key: blob.url };
  }
  const file = path.join(config.uploadsDir, path.basename(key));
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  fs.writeFileSync(file, buffer);
  return { url: `/uploads/${path.basename(key)}`, key: path.basename(key) };
}

async function remove(key) {
  try {
    if (useBlob() && /^https:\/\//.test(key)) {
      const { del } = require('@vercel/blob');
      await del(key, blobAuth());
    } else {
      fs.rmSync(path.join(config.uploadsDir, path.basename(key)), { force: true });
    }
  } catch (err) {
    console.error('No se pudo borrar la imagen del almacenamiento:', err.message);
  }
}

/** Comprueba la firma real del archivo (no alcanza con el tipo que declara el navegador). */
function looksLikeImage(buf) {
  const jpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const png = buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  const webp = buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  return jpg || png || webp;
}

module.exports = { save, remove, looksLikeImage, EXT, useBlob };
