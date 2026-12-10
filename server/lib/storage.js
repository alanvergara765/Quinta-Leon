'use strict';
/**
 * Almacenamiento de las fotos de la galería.
 *  - Con BLOB_READ_WRITE_TOKEN o BLOB_STORE_ID (Vercel): Vercel Blob (almacenamiento persistente en la nube).
 *    Con solo BLOB_STORE_ID se autentica con el token OIDC que Vercel entrega en cada petición.
 *    Si el Blob es público, las fotos se sirven directo desde su URL. Si es privado, se guardan como privadas
 *    y el propio sitio las entrega en /media/galeria/<archivo> (son fotos pensadas para mostrarse en la web).
 *  - Sin ninguno (desarrollo local): carpeta ./uploads del proyecto.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');
const { HttpError } = require('./validate');

const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const useBlob = () => Boolean(config.blobToken || config.blobStoreId);

/**
 * Opciones de autenticación: token explícito si existe; si no, BLOB_STORE_ID + el token OIDC que Vercel
 * envía en cada petición (cabecera x-vercel-oidc-token). Se pasa explícito porque, detrás de Express,
 * la librería no siempre lo encuentra sola.
 */
function blobAuth(oidcToken) {
  if (config.blobToken) return { token: config.blobToken };
  const opts = { storeId: config.blobStoreId };
  if (oidcToken) opts.oidcToken = oidcToken;
  return opts;
}

/** Error de almacenamiento con un mensaje entendible para el panel (solo lo ven administradores). */
function storageError(err) {
  const raw = String((err && err.message) || err);
  const hint = /credential|token|unauthori|forbidden|oidc/i.test(raw)
    ? ' Revisá que el Blob esté conectado al proyecto en Vercel (Storage).' : '';
  return new HttpError(502, `No se pudo guardar la foto.${hint} Detalle: ${raw}`);
}

const newName = (mimetype) => `galeria/${Date.now()}-${crypto.randomBytes(8).toString('hex')}${EXT[mimetype]}`;
/** Nombres válidos de fotos guardadas (evita servir cualquier otra cosa del almacenamiento). */
const MEDIA_RE = /^galeria\/\d+-[0-9a-f]{16}\.(jpg|png|webp)$/;
const isPrivateStoreError = (err) => /private store|private access/i.test(String(err && err.message));

/** Tipo de acceso del Blob: se detecta en la primera subida (o se fija con BLOB_ACCESS=public|private). */
let blobAccess = ['public', 'private'].includes(process.env.BLOB_ACCESS) ? process.env.BLOB_ACCESS : null;

/** Guarda la imagen y devuelve { url, key } */
async function save(buffer, mimetype, { oidcToken } = {}) {
  const key = newName(mimetype);
  if (useBlob()) {
    const { put } = require('@vercel/blob');
    const upload = (access) => put(key, buffer, { access, contentType: mimetype, ...blobAuth(oidcToken), addRandomSuffix: false });
    try {
      let access = blobAccess || 'public';
      let blob;
      try {
        blob = await upload(access);
      } catch (err) {
        if (access !== 'public' || !isPrivateStoreError(err)) throw err;
        access = 'private';
        blob = await upload(access);
      }
      blobAccess = access;
      return access === 'public' ? { url: blob.url, key: blob.url } : { url: `/media/${key}`, key: blob.url };
    } catch (err) {
      console.error('Vercel Blob put falló:', err);
      throw storageError(err);
    }
  }
  const file = path.join(config.uploadsDir, path.basename(key));
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  fs.writeFileSync(file, buffer);
  return { url: `/uploads/${path.basename(key)}`, key: path.basename(key) };
}

/** Entrega una foto guardada en un Blob privado. */
async function serveMedia(req, res, next) {
  const pathname = `galeria/${req.params.file}`;
  if (!useBlob() || !MEDIA_RE.test(pathname)) return next();
  try {
    const { get } = require('@vercel/blob');
    const result = await get(pathname, { access: 'private', ...blobAuth(req.get('x-vercel-oidc-token')) });
    if (!result || result.statusCode !== 200) return next();
    res.set({
      'Content-Type': result.blob.contentType,
      'Cache-Control': 'public, max-age=604800, s-maxage=2592000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    require('stream').Readable.fromWeb(result.stream).pipe(res);
  } catch (err) {
    if (err && /not.?found/i.test(err.name + err.message)) return next();
    console.error('No se pudo leer la foto del Blob:', err);
    res.status(502).end();
  }
}

async function remove(key, { oidcToken } = {}) {
  try {
    if (useBlob() && /^https:\/\//.test(key)) {
      const { del } = require('@vercel/blob');
      await del(key, blobAuth(oidcToken));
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

module.exports = { save, remove, serveMedia, looksLikeImage, EXT, useBlob, blobAuth, MEDIA_RE };
