'use strict';
/**
 * Autenticación del panel administrativo.
 *  - Contraseñas con bcrypt (costo 12). Nunca se guardan ni registran en texto plano.
 *  - Sesión: token aleatorio de 256 bits en cookie httpOnly + SameSite=Strict.
 *    En la base se guarda solo el hash SHA-256 del token.
 *  - Protección CSRF: toda operación que modifica datos exige el encabezado
 *    "X-Requested-With: fetch" (un formulario de otro sitio no puede enviarlo).
 *  - Límite de intentos de inicio de sesión por IP y por usuario.
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const dbm = require('./db');
const config = require('./config');
const { HttpError } = require('./lib/validate');

const COOKIE = 'ql_session';
const BCRYPT_COST = 12;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function hashPassword(plain) {
  return bcrypt.hash(plain, BCRYPT_COST);
}

function checkPasswordStrength(pw) {
  if (typeof pw !== 'string' || pw.length < 10) return 'La contraseña debe tener al menos 10 caracteres.';
  if (pw.length > 128) return 'La contraseña es demasiado larga.';
  if (!/[a-zA-Z]/.test(pw) || !/\d/.test(pw)) return 'La contraseña debe combinar letras y números.';
  return null;
}

// Hash ficticio para que el tiempo de respuesta no revele si el usuario existe.
const DUMMY_HASH = bcrypt.hashSync('usuario-inexistente-123', BCRYPT_COST); // se calcula una vez al iniciar

async function verifyCredentials(username, password) {
  const db = dbm.get();
  const user = await db.get('SELECT * FROM users WHERE username = ?', String(username || '').trim());
  const ok = await bcrypt.compare(String(password || ''), user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok || !user.active) return null;
  return user;
}

async function createSession(userId) {
  const db = dbm.get();
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + config.sessionHours * 3600 * 1000;
  await db.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', sha256(token), userId, expiresAt);
  await db.run("UPDATE users SET last_login_at = datetime('now') WHERE id = ?", userId);
  await db.run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
  return { token, expiresAt };
}

async function destroySession(token) {
  if (token) await dbm.get().run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
}

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

function setSessionCookie(res, token, expiresAt) {
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: 'strict', secure: config.isProduction, path: '/', expires: new Date(expiresAt),
  });
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'strict', secure: config.isProduction, path: '/' });
}

/** Middleware: exige sesión válida. Adjunta req.user. */
async function requireAuth(req, res, next) {
  const token = readCookie(req, COOKIE);
  if (!token) return next(new HttpError(401, 'Necesitás iniciar sesión.'));
  const db = dbm.get();
  const row = await db.get(`
    SELECT u.id, u.username, u.full_name, u.active, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?`, sha256(token));
  if (!row || row.expires_at < Date.now() || !row.active) {
    if (row) await destroySession(token);
    clearSessionCookie(res);
    return next(new HttpError(401, 'Tu sesión expiró. Volvé a iniciar sesión.'));
  }
  req.user = { id: row.id, username: row.username, full_name: row.full_name };
  req.sessionToken = token;
  return next();
}

/** Middleware CSRF para métodos que modifican datos. */
function requireSameOriginWrite(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-Requested-With') !== 'fetch') return next(new HttpError(403, 'Solicitud no permitida.'));
  const origin = req.get('Origin');
  if (origin) {
    const host = req.get('Host');
    try {
      if (new URL(origin).host !== host) return next(new HttpError(403, 'Origen no permitido.'));
    } catch {
      return next(new HttpError(403, 'Origen no permitido.'));
    }
  }
  return next();
}

/**
 * Limitador de intentos guardado en la base de datos (funciona aunque haya varias
 * instancias del servidor, como en Vercel).
 */
function rateLimiter({ windowMs, max, message, name, keyFn = (req) => req.ip }) {
  const limiter = async (req, res, next) => {
    const db = dbm.get();
    const key = `${name}:${keyFn(req)}`;
    const now = Date.now();
    const row = await db.get('SELECT count, reset_at FROM rate_limits WHERE key = ?', key);
    let count;
    let resetAt;
    if (!row || row.reset_at < now) {
      count = 1;
      resetAt = now + windowMs;
      await db.run('INSERT INTO rate_limits (key, count, reset_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET count = excluded.count, reset_at = excluded.reset_at', key, count, resetAt);
    } else {
      count = row.count + 1;
      resetAt = row.reset_at;
      await db.run('UPDATE rate_limits SET count = ? WHERE key = ?', count, key);
    }
    if (count > max) {
      res.set('Retry-After', String(Math.ceil((resetAt - now) / 1000)));
      return next(new HttpError(429, message));
    }
    return next();
  };
  limiter.clear = () => dbm.get().run('DELETE FROM rate_limits WHERE key LIKE ?', `${name}:%`);
  return limiter;
}

module.exports = {
  COOKIE, hashPassword, checkPasswordStrength, verifyCredentials, createSession, destroySession,
  readCookie, setSessionCookie, clearSessionCookie, requireAuth, requireSameOriginWrite, rateLimiter,
};
