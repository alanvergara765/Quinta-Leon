'use strict';
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const root = path.join(__dirname, '..');
const resolve = (p, def) => path.resolve(root, p || def);

module.exports = {
  root,
  port: Number(process.env.PORT) || 3000,
  isProduction: process.env.NODE_ENV === 'production',
  // Turso (producción en Vercel) si hay TURSO_DATABASE_URL; si no, un archivo SQLite local.
  databaseUrl: process.env.TURSO_DATABASE_URL || `file:${resolve(process.env.DATABASE_PATH, './data/quinta-leon.db')}`,
  databaseToken: process.env.TURSO_AUTH_TOKEN || '',
  blobToken: process.env.BLOB_READ_WRITE_TOKEN || '',
  // Vercel Blob también puede autenticar sin token (OIDC) cuando existe BLOB_STORE_ID.
  blobStoreId: process.env.BLOB_STORE_ID || '',
  uploadsDir: resolve(process.env.UPLOADS_DIR, './uploads'),
  timezone: process.env.APP_TIMEZONE || 'America/Argentina/Tucuman',
  sessionHours: Number(process.env.SESSION_HOURS) || 12,
  // En Vercel hay siempre un proxy delante: se confía en él para obtener la IP real del visitante.
  trustProxy: process.env.TRUST_PROXY === '1' || Boolean(process.env.VERCEL),
  adminUsername: (process.env.ADMIN_USERNAME || '').trim(),
  adminPassword: (process.env.ADMIN_PASSWORD || '').trim(),
  // Si vale 1, al arrancar se restablece la clave de ADMIN_USERNAME con ADMIN_PASSWORD (para recuperar el acceso).
  adminReset: process.env.ADMIN_RESET_PASSWORD === '1',
  // ID interno de la cuenta principal, indicado a mano por el propietario (solo si todavía no hay una).
  ownerUserId: (process.env.OWNER_USER_ID || '').trim(),
};
