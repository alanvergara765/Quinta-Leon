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

/**
 * Perfiles del panel (no hay permisos individuales):
 *  owner: la cuenta principal (propietario). Control total: usuarios, configuración del sitio,
 *         galería y eliminación definitiva de registros.
 *  staff: usuario adicional. Opera el negocio (solicitudes, reservas, pagos, clientes, servicios)
 *         pero no administra usuarios, no cambia la configuración y no elimina definitivamente.
 * El propietario se reconoce por su ID interno (tabla system_owner), nunca por el nombre.
 */
const ROLES = ['staff', 'owner'];
/** Acceso temporal de usuarios adicionales: como máximo 24 horas. */
const MAX_ACCESS_MINUTES = 24 * 60;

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

const isExpired = (user) => user.expires_at != null && Number(user.expires_at) <= Date.now();

async function createSession(userId, userExpiresAt = null) {
  const db = dbm.get();
  const token = crypto.randomBytes(32).toString('base64url');
  // La sesión nunca dura más que el acceso del usuario
  let expiresAt = Date.now() + config.sessionHours * 3600 * 1000;
  if (userExpiresAt != null) expiresAt = Math.min(expiresAt, Number(userExpiresAt));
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
    SELECT u.id, u.username, u.full_name, u.active, u.expires_at AS user_expires_at, s.expires_at,
           (o.user_id IS NOT NULL) AS is_owner
    FROM sessions s JOIN users u ON u.id = s.user_id
    LEFT JOIN system_owner o ON o.id = 1 AND o.user_id = u.id
    WHERE s.token_hash = ?`, sha256(token));
  // El perfil se lee de la base en CADA petición: un cambio se aplica enseguida.
  const accessOver = row && !row.is_owner && row.user_expires_at != null && Number(row.user_expires_at) <= Date.now();
  if (!row || row.expires_at < Date.now() || !row.active || accessOver) {
    if (row) await destroySession(token);
    clearSessionCookie(res);
    return next(new HttpError(401, accessOver ? 'El tiempo de acceso de tu usuario terminó.' : 'Tu sesión expiró. Volvé a iniciar sesión.'));
  }
  req.user = {
    id: row.id, username: row.username, full_name: row.full_name,
    role: row.is_owner ? 'owner' : 'staff',
    access_expires_at: row.is_owner || row.user_expires_at == null ? null : Number(row.user_expires_at),
  };
  req.sessionToken = token;
  return next();
}

const OWNER_ONLY = 'Esta acción está reservada a la cuenta principal del propietario.';

/**
 * Perfil exigido por una ruta del panel. Se declara en CADA ruta que modifica datos:
 *   router.post('/clients', allow('staff'), handler)   // cualquier usuario del panel
 *   router.delete('/clients/:id', allow('owner'), h)   // solo la cuenta principal
 * Así el permiso lo evalúa el mismo enrutador que ejecuta la operación: no importa cómo
 * esté escrita la dirección (mayúsculas, barra final), porque si Express llega a la
 * función, antes pasó por su control de permiso.
 * allow(SELF) marca operaciones que cualquier usuario con sesión puede hacer sobre sí mismo.
 */
const SELF = 'self';
function allow(permission) {
  if (permission !== SELF && !ROLES.includes(permission)) throw new Error(`Permiso desconocido: ${permission}`);
  const mw = (req, res, next) => {
    if (!req.user) return next(new HttpError(401, 'Necesitás iniciar sesión.'));
    if (permission !== 'owner' || req.user.role === 'owner') return next();
    return next(new HttpError(403, OWNER_ONLY));
  };
  mw.permission = permission;
  return mw;
}

/** Para rutas de consulta reservadas al propietario (por ejemplo, la lista de usuarios). */
const ownerOnly = allow('owner');

/**
 * Control al arrancar: toda ruta que no sea de consulta (GET/HEAD) tiene que declarar su
 * permiso con allow(). Si alguien agrega una ruta y se olvida, el servidor no arranca
 * (falla cerrado, en lugar de quedar abierta sin control).
 */
function assertRoutesDeclarePermissions(router, name = 'router') {
  const missing = [];
  for (const layer of router.stack) {
    if (!layer.route) continue;
    const methods = Object.keys(layer.route.methods).filter((m) => !['get', 'head', '_all'].includes(m));
    if (layer.route.methods._all) methods.push('all');
    if (!methods.length) continue;
    const declared = layer.route.stack.some((l) => l.handle && l.handle.permission);
    if (!declared) missing.push(`${methods.join(',').toUpperCase()} ${layer.route.path}`);
  }
  if (missing.length) throw new Error(`Rutas de ${name} sin permiso declarado: ${missing.join('; ')}`);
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
 *  - Como middleware: cuenta cada pedido y rechaza (429) a partir del número max + 1.
 *  - Con check() / hit(): permite contar solo algunos pedidos (por ejemplo, solo los fallidos
 *    o solo los guardados). check() rechaza si ya se llegó al máximo; hit() suma uno.
 */
function rateLimiter({ windowMs, max, message, name, keyFn = (req) => req.ip }) {
  const keyOf = (req) => `${name}:${keyFn(req)}`;
  async function count(key) {
    const row = await dbm.get().get('SELECT count, reset_at FROM rate_limits WHERE key = ?', key);
    return row && row.reset_at >= Date.now() ? row : null;
  }
  async function hit(req) {
    const db = dbm.get();
    const key = keyOf(req);
    const now = Date.now();
    // Una sola sentencia: si la ventana venció, vuelve a empezar en 1
    await db.run(`INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)
      ON CONFLICT(key) DO UPDATE SET
        count = CASE WHEN rate_limits.reset_at < ? THEN 1 ELSE rate_limits.count + 1 END,
        reset_at = CASE WHEN rate_limits.reset_at < ? THEN excluded.reset_at ELSE rate_limits.reset_at END`, key, now + windowMs, now, now);
    return count(key);
  }
  function tooMany(res, row) {
    if (res) res.set('Retry-After', String(Math.max(1, Math.ceil((row.reset_at - Date.now()) / 1000))));
    return new HttpError(429, message);
  }
  async function check(req, res) {
    const row = await count(keyOf(req));
    if (row && row.count >= max) throw tooMany(res, row);
  }
  const limiter = async (req, res, next) => {
    const row = await hit(req);
    if (row && row.count > max) return next(tooMany(res, row));
    return next();
  };
  limiter.check = check;
  limiter.hit = hit;
  limiter.clear = () => dbm.get().run('DELETE FROM rate_limits WHERE key LIKE ?', `${name}:%`);
  return limiter;
}

module.exports = {
  ROLES, OWNER_ONLY, MAX_ACCESS_MINUTES, isExpired, allow, ownerOnly, SELF, assertRoutesDeclarePermissions,
  COOKIE, hashPassword, checkPasswordStrength, verifyCredentials, createSession, destroySession,
  readCookie, setSessionCookie, clearSessionCookie, requireAuth, requireSameOriginWrite, rateLimiter,
};
