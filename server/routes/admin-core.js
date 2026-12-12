'use strict';
const config = require('../config');
/** Panel: sesión, clientes, servicios, configuración, usuarios y galería. */
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const dbm = require('../db');
const v = require('../lib/validate');
const auth = require('../auth');
const { allow, ownerOnly, SELF } = auth;
const storage = require('../lib/storage');
const { parseClientInput } = require('../lib/events');
const phoneLib = require('../lib/phone');

const db = () => dbm.get();

/** Datos del usuario con sesión que recibe el navegador. `role` solo decide qué botones se muestran. */
const publicUser = (u) => ({
  id: u.id, username: u.username, full_name: u.full_name, role: u.role,
  access_expires_at: u.access_expires_at,
});

/* ------------------------------ Sesión (público) ------------------------------ */

const sessionRouter = express.Router();

// Límites de inicio de sesión. Solo cuentan los intentos FALLIDOS: varias personas que entran
// bien desde la misma red (por ejemplo, en una muestra) no se bloquean entre sí.
//  - 10 fallidos por conexión cada 15 minutos.
//  - 20 fallidos por nombre de usuario cada 15 minutos (frena adivinar la clave desde muchas conexiones).
//  - Un tope amplio de 60 pedidos por conexión, para no saturar el servidor.
const WINDOW = 15 * 60 * 1000;
const LOGIN_BLOCKED = 'Demasiados intentos de inicio de sesión. Esperá 15 minutos e intentá de nuevo.';
const loginFailIp = auth.rateLimiter({ name: 'login', windowMs: WINDOW, max: 10, message: LOGIN_BLOCKED });
const loginFailUser = auth.rateLimiter({
  name: 'login-usuario', windowMs: WINDOW, max: 20, message: LOGIN_BLOCKED,
  keyFn: (req) => String((req.body && req.body.username) || '').trim().toLowerCase().slice(0, 60),
});
const loginAttempts = auth.rateLimiter({ name: 'login-pedidos', windowMs: WINDOW, max: 60, message: LOGIN_BLOCKED });

sessionRouter.post('/login', loginAttempts, async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) throw v.bad('Ingresá usuario y contraseña.');
  await loginFailIp.check(req, res);
  await loginFailUser.check(req, res);
  const user = await auth.verifyCredentials(username, password);
  if (!user) {
    await loginFailIp.hit(req);
    await loginFailUser.hit(req);
    throw new v.HttpError(401, 'Usuario o contraseña incorrectos.');
  }
  const isOwner = (await dbm.getOwnerId(db())) === user.id;
  if (!isOwner && auth.isExpired(user)) throw new v.HttpError(401, 'El tiempo de acceso de este usuario terminó. Pedile al propietario que lo renueve.');
  const userExpiresAt = isOwner || user.expires_at == null ? null : Number(user.expires_at);
  const { token, expiresAt } = await auth.createSession(user.id, userExpiresAt);
  auth.setSessionCookie(res, token, expiresAt);
  res.json({ user: publicUser({ ...user, role: isOwner ? 'owner' : 'staff', access_expires_at: userExpiresAt }), timezone: config.timezone });
});

sessionRouter.post('/logout', async (req, res) => {
  await auth.destroySession(auth.readCookie(req, auth.COOKIE));
  auth.clearSessionCookie(res);
  res.json({ ok: true });
});

sessionRouter.loginLimiter = { clear: async () => { await loginFailIp.clear(); await loginFailUser.clear(); await loginAttempts.clear(); } };

/* ------------------------------ Rutas protegidas ------------------------------ */

const router = express.Router();

router.get('/me', (req, res) => res.json({ user: publicUser(req.user), timezone: config.timezone }));

/* Clientes */

const CLIENTS_LIMIT = 300;

router.get('/clients', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 60);
  const like = `%${q}%`;
  const digits = q.replace(/\D/g, '');
  const rows = await db().all(`
    SELECT c.*,
      (SELECT COUNT(*) FROM events e WHERE e.client_id = c.id) AS events_count,
      (SELECT MAX(event_date) FROM events e WHERE e.client_id = c.id) AS last_event_date,
      (SELECT COALESCE(SUM(e.total_price_cents - (SELECT COALESCE(SUM(amount_cents),0) FROM payments p WHERE p.event_id = e.id)),0)
         FROM events e WHERE e.client_id = c.id AND e.status <> 'cancelada') AS balance_cents
    FROM clients c
    WHERE (? = '' OR c.full_name LIKE ? OR c.phone LIKE ? OR c.email LIKE ?
           OR (? <> '' AND ${phoneLib.digitsSql('c.phone')} LIKE ?))
    ORDER BY c.full_name COLLATE NOCASE LIMIT ${CLIENTS_LIMIT}`, q, like, like, like, digits, `%${digits}%`);
  res.json({ clients: rows, limit: CLIENTS_LIMIT, limit_reached: rows.length >= CLIENTS_LIMIT });
});

router.get('/clients/:id', async (req, res) => {
  const id = v.id(req.params.id, 'El cliente');
  const client = await db().get('SELECT * FROM clients WHERE id = ?', id);
  if (!client) throw new v.HttpError(404, 'El cliente no existe.');
  client.events = (await db().all(`
    SELECT e.id, e.event_type, e.event_date, e.start_time, e.end_time, e.status, e.total_price_cents,
      COALESCE((SELECT SUM(amount_cents) FROM payments p WHERE p.event_id = e.id),0) AS paid_cents
    FROM events e WHERE e.client_id = ? ORDER BY e.start_at DESC`, id))
    .map((e) => ({ ...e, balance_cents: e.total_price_cents - e.paid_cents }));
  client.requests = await db().all('SELECT id, event_type, event_date, status, created_at FROM requests WHERE client_id = ? ORDER BY created_at DESC', id);
  res.json({ client });
});

/**
 * Antes de crear un cliente se avisa si ya hay otro con el mismo teléfono (comparando solo
 * dígitos), para no partir su historial en dos fichas. Si es otra persona con ese número,
 * el panel reenvía con allow_duplicate: true.
 */
async function assertNoDuplicatePhone(phone, body, excludeId = null) {
  if (body.allow_duplicate === true) return;
  const [other] = await phoneLib.findClientsByPhone(db(), phone, excludeId);
  if (other) {
    throw new v.HttpError(409, `Ya existe un cliente con ese teléfono: ${other.full_name}.`, {
      field: 'phone', existing_client: { id: other.id, full_name: other.full_name, phone: other.phone },
    });
  }
}

router.post('/clients', allow('staff'), async (req, res) => {
  const c = parseClientInput(req.body || {});
  await assertNoDuplicatePhone(c.phone, req.body || {});
  const info = await db().run('INSERT INTO clients (full_name, phone, email, dni, address, notes) VALUES (?, ?, ?, ?, ?, ?)',
    c.full_name, c.phone, c.email, c.dni, c.address, c.notes);
  res.status(201).json({ client: await db().get('SELECT * FROM clients WHERE id = ?', info.lastInsertRowid) });
});

router.put('/clients/:id', allow('staff'), async (req, res) => {
  const id = v.id(req.params.id, 'El cliente');
  const c = parseClientInput(req.body || {});
  const info = await db().run(`UPDATE clients SET full_name = ?, phone = ?, email = ?, dni = ?, address = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`,
    c.full_name, c.phone, c.email, c.dni, c.address, c.notes, id);
  if (!info.changes) throw new v.HttpError(404, 'El cliente no existe.');
  res.json({ client: await db().get('SELECT * FROM clients WHERE id = ?', id) });
});

router.delete('/clients/:id', allow('owner'), async (req, res) => {
  const id = v.id(req.params.id, 'El cliente');
  const n = (await db().get('SELECT COUNT(*) n FROM events WHERE client_id = ?', id)).n;
  if (n) throw new v.HttpError(409, 'El cliente tiene reservas asociadas y no se puede eliminar.');
  const info = await db().run('DELETE FROM clients WHERE id = ?', id);
  if (!info.changes) throw new v.HttpError(404, 'El cliente no existe.');
  res.json({ ok: true });
});

/* Servicios */

function parseService(b) {
  return {
    name: v.str(b.name, 'El nombre', { required: true, max: 80, field: 'name' }),
    description: v.str(b.description, 'La descripción', { max: 500 }),
    price_cents: v.money(b.price, 'El precio', { required: false, field: 'price' }),
    price_unit: v.oneOf(b.price_unit || 'evento', ['evento', 'invitado', 'hora', 'unidad'], 'La unidad de precio'),
    active: b.active === false || b.active === 0 || b.active === '0' ? 0 : 1,
    is_demo: b.is_demo === true || b.is_demo === 1 || b.is_demo === '1' ? 1 : 0,
    sort_order: v.int(b.sort_order ?? 0, 'El orden', { min: 0, max: 9999 }),
  };
}

router.get('/services', async (req, res) => {
  const rows = await db().all(`SELECT s.*, (SELECT COUNT(*) FROM event_services es WHERE es.service_id = s.id) AS usage_count
    FROM services s ORDER BY s.active DESC, s.sort_order, s.name`);
  res.json({ services: rows });
});

router.post('/services', allow('staff'), async (req, res) => {
  const s = parseService(req.body || {});
  const info = await db().run('INSERT INTO services (name, description, price_cents, price_unit, active, is_demo, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)',
    s.name, s.description, s.price_cents, s.price_unit, s.active, s.is_demo, s.sort_order);
  res.status(201).json({ service: await db().get('SELECT * FROM services WHERE id = ?', info.lastInsertRowid) });
});

router.put('/services/:id', allow('staff'), async (req, res) => {
  const id = v.id(req.params.id, 'El servicio');
  const s = parseService(req.body || {});
  const info = await db().run(`UPDATE services SET name = ?, description = ?, price_cents = ?, price_unit = ?, active = ?, is_demo = ?, sort_order = ?, updated_at = datetime('now') WHERE id = ?`,
    s.name, s.description, s.price_cents, s.price_unit, s.active, s.is_demo, s.sort_order, id);
  if (!info.changes) throw new v.HttpError(404, 'El servicio no existe.');
  res.json({ service: await db().get('SELECT * FROM services WHERE id = ?', id) });
});

router.delete('/services/:id', allow('owner'), async (req, res) => {
  const id = v.id(req.params.id, 'El servicio');
  const used = (await db().get('SELECT (SELECT COUNT(*) FROM event_services WHERE service_id = ?) + (SELECT COUNT(*) FROM request_services WHERE service_id = ?) n', id, id)).n;
  if (used) throw new v.HttpError(409, 'El servicio está asignado a reservas o solicitudes. Desactivalo en lugar de eliminarlo.');
  const info = await db().run('DELETE FROM services WHERE id = ?', id);
  if (!info.changes) throw new v.HttpError(404, 'El servicio no existe.');
  res.json({ ok: true });
});

/* Configuración del negocio */

const SETTING_RULES = {
  business_name: 80, tagline: 160, about_text: 3000, address: 200, city: 120, phone: 40, whatsapp: 40, email: 120,
  instagram: 200, facebook: 200, maps_url: 500, opening_hours: 300, capacity: 60, event_types: 600, min_gap_hours: 4,
};
/** Nombres visibles de cada dato (los mismos del formulario), para los mensajes de error. */
const SETTING_LABELS = {
  business_name: 'Nombre del salón', tagline: 'Frase de presentación', about_text: 'Descripción del salón', address: 'Dirección',
  city: 'Localidad', phone: 'Teléfono', whatsapp: 'WhatsApp', email: 'Correo electrónico', instagram: 'Instagram',
  facebook: 'Facebook', maps_url: 'Mapa', opening_hours: 'Horario de atención', capacity: 'Capacidad',
  event_types: 'Tipos de evento', min_gap_hours: 'Margen mínimo entre eventos',
};
const INTERNAL_SETTINGS = ['schema_version', 'demo_services_seeded'];

async function allSettings() {
  const rows = await db().all('SELECT key, value FROM settings');
  return Object.fromEntries(rows.filter((r) => !INTERNAL_SETTINGS.includes(r.key)).map((r) => [r.key, r.value]));
}

router.get('/settings', async (req, res) => {
  res.json({ settings: await allSettings() });
});

router.put('/settings', allow('owner'), async (req, res) => {
  const b = req.body || {};
  const updates = {};
  for (const [key, max] of Object.entries(SETTING_RULES)) {
    if (b[key] === undefined) continue;
    updates[key] = v.str(b[key], `El campo «${SETTING_LABELS[key]}»`, { max, field: key }) || '';
  }
  if (updates.business_name === '') throw v.bad('El nombre del salón es obligatorio.');
  if (updates.email) v.email(updates.email, 'El correo electrónico', { field: 'email' });
  if (updates.min_gap_hours !== undefined) {
    updates.min_gap_hours = String(v.number(updates.min_gap_hours || 0, 'El margen entre eventos', { min: 0, max: 12 }));
  }
  for (const k of ['maps_url', 'instagram', 'facebook']) {
    if (updates[k] && !/^https:\/\//i.test(updates[k])) throw v.bad(`El enlace de «${SETTING_LABELS[k]}» debe comenzar con https://`, k);
  }
  await db().transaction(async (tx) => {
    for (const [k, val] of Object.entries(updates)) {
      await tx.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, val);
    }
  });
  res.json({ settings: await allSettings() });
});

/* Usuarios del panel (solo la cuenta principal los administra) */

const USER_COLS = 'id, username, full_name, active, expires_at, created_at, last_login_at';
const userOut = (u, ownerId) => ({ ...u, role: u.id === ownerId ? 'owner' : 'staff', expires_at: u.expires_at == null ? null : Number(u.expires_at) });

/**
 * Estado de la cuenta principal. Mientras no esté asignada, cualquier usuario con sesión ve la
 * lista de cuentas (ID, nombre exacto entre comillas, estado) para que el propietario pueda
 * identificar la suya. No cambia nada. Una vez asignada, solo informa que lo está.
 */
router.get('/system/owner', async (req, res) => {
  const diag = await dbm.ownerDiagnostics(db());
  if (diag.owner_id !== null) return res.json({ assigned: true });
  res.json({ assigned: false, users: diag.users.map(({ id, username_quoted, full_name, active, expires_at, created_at, last_login_at }) => ({ id, username_quoted, full_name, active, expires_at, created_at, last_login_at })) });
});

router.get('/users', ownerOnly, async (req, res) => {
  const ownerId = await dbm.getOwnerId(db());
  const rows = await db().all(`SELECT ${USER_COLS}, (SELECT COUNT(*) FROM payments p WHERE p.created_by = users.id) AS payments_count FROM users ORDER BY id`);
  res.json({ users: rows.map((u) => userOut(u, ownerId)), now: Date.now() });
});

/** Vencimiento enviado desde el panel: temporary + access_minutes (1 a 1440), o permanente. */
function parseExpiry(b) {
  if (!b.temporary) return null;
  const minutes = Number(b.access_minutes);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > auth.MAX_ACCESS_MINUTES) {
    throw v.bad('El tiempo de acceso debe ser de 1 minuto a 24 horas.', 'access_minutes');
  }
  return Date.now() + minutes * 60 * 1000;
}

/** Busca un usuario adicional. La cuenta principal nunca se modifica por estas rutas. */
async function findAdditionalUser(tx, id) {
  const user = await tx.get(`SELECT ${USER_COLS} FROM users WHERE id = ?`, id);
  if (!user) throw new v.HttpError(404, 'El usuario no existe.');
  if (user.id === await dbm.getOwnerId(tx)) throw new v.HttpError(403, 'La cuenta principal no se puede modificar, desactivar ni borrar desde acá.');
  return user;
}

/**
 * Crea un usuario adicional. Todos reciben el mismo perfil operativo: no se eligen permisos.
 * Cualquier otro dato enviado (role, permissions, is_owner…) se ignora.
 * La columna antigua `permissions` se guarda como 'create,edit' para que, si alguna vez se
 * volviera a la versión anterior del sistema, este usuario tampoco pudiera borrar ni administrar.
 */
router.post('/users', allow('owner'), async (req, res) => {
  const b = req.body || {};
  const username = v.str(b.username, 'El usuario', { required: true, min: 3, max: 40, field: 'username' });
  if (!/^[a-zA-Z0-9._-]+$/.test(username)) throw v.bad('El usuario solo puede tener letras, números, punto, guion y guion bajo.', 'username');
  const fullName = v.str(b.full_name, 'El nombre', { required: true, max: 80, field: 'full_name' });
  const expiresAt = parseExpiry(b);
  const weak = auth.checkPasswordStrength(b.password);
  if (weak) throw v.bad(weak, 'password');
  if (await db().get('SELECT id FROM users WHERE username = ?', username)) throw new v.HttpError(409, 'Ese nombre de usuario ya existe.');
  const info = await db().run("INSERT INTO users (username, full_name, password_hash, permissions, expires_at) VALUES (?, ?, ?, 'create,edit', ?)",
    username, fullName, await auth.hashPassword(b.password), expiresAt);
  res.status(201).json({ user: userOut(await db().get(`SELECT ${USER_COLS} FROM users WHERE id = ?`, info.lastInsertRowid), await dbm.getOwnerId(db())) });
});

/** Modifica nombre, tiempo de acceso y (opcional) restablece la contraseña de un usuario adicional. */
router.put('/users/:id', allow('owner'), async (req, res) => {
  const id = v.id(req.params.id, 'El usuario');
  const b = req.body || {};
  const fullName = v.str(b.full_name, 'El nombre', { required: true, max: 80, field: 'full_name' });
  const expiresAt = parseExpiry(b);
  let hash = null;
  if (b.password) {
    const weak = auth.checkPasswordStrength(b.password);
    if (weak) throw v.bad(weak, 'password');
    hash = await auth.hashPassword(b.password);
  }
  await db().transaction(async (tx) => {
    await findAdditionalUser(tx, id);
    await tx.run('UPDATE users SET full_name = ?, expires_at = ?, password_hash = COALESCE(?, password_hash) WHERE id = ?', fullName, expiresAt, hash, id);
    // Las sesiones abiertas se cierran para que los cambios se apliquen enseguida
    await tx.run('DELETE FROM sessions WHERE user_id = ?', id);
  });
  res.json({ user: userOut(await db().get(`SELECT ${USER_COLS} FROM users WHERE id = ?`, id), await dbm.getOwnerId(db())) });
});

/** Desactiva (cierra sus sesiones al instante) o reactiva un usuario adicional. */
router.put('/users/:id/active', allow('owner'), async (req, res) => {
  const id = v.id(req.params.id, 'El usuario');
  const active = req.body && req.body.active ? 1 : 0;
  await db().transaction(async (tx) => {
    await findAdditionalUser(tx, id);
    await tx.run('UPDATE users SET active = ? WHERE id = ?', active, id);
    await tx.run('DELETE FROM sessions WHERE user_id = ?', id);
  });
  res.json({ ok: true });
});

/** Borra un usuario adicional (sus sesiones se borran con él). Los pagos que cargó quedan registrados. */
router.delete('/users/:id', allow('owner'), async (req, res) => {
  const id = v.id(req.params.id, 'El usuario');
  await db().transaction(async (tx) => {
    await findAdditionalUser(tx, id);
    await tx.run('DELETE FROM sessions WHERE user_id = ?', id);
    await tx.run('DELETE FROM users WHERE id = ?', id);
  });
  res.json({ ok: true });
});

router.post('/me/password', allow(SELF), async (req, res) => {
  const { current_password: current, new_password: next } = req.body || {};
  if (!await auth.verifyCredentials(req.user.username, current)) throw v.bad('La contraseña actual no es correcta.', 'current_password');
  const weak = auth.checkPasswordStrength(next);
  if (weak) throw v.bad(weak, 'new_password');
  const hash = await auth.hashPassword(next);
  const currentToken = crypto.createHash('sha256').update(req.sessionToken).digest('hex');
  await db().transaction(async (tx) => {
    await tx.run('UPDATE users SET password_hash = ? WHERE id = ?', hash, req.user.id);
    // Cierra las demás sesiones abiertas del usuario
    await tx.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', req.user.id, currentToken);
  });
  res.json({ ok: true });
});

/* Galería de fotos */

// Vercel no acepta cuerpos de más de 4,5 MB, por eso el límite es 4 MB.
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: (req, file, cb) => (storage.EXT[file.mimetype] ? cb(null, true) : cb(v.bad('Formato no permitido. Usá JPG, PNG o WEBP.'))),
});

router.get('/gallery', async (req, res) => {
  res.json({ images: await db().all('SELECT id, url, caption, sort_order FROM gallery_images ORDER BY sort_order, id') });
});

router.post('/gallery', allow('owner'), (req, res, next) => {
  upload.single('image')(req, res, async (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return next(v.bad('La imagen supera los 4 MB. Reducí su tamaño e intentá de nuevo.'));
      return next(err);
    }
    try {
      if (!req.file) throw v.bad('Elegí una imagen.');
      if (!storage.looksLikeImage(req.file.buffer)) throw v.bad('El archivo no es una imagen válida.');
      const caption = v.str(req.body.caption, 'La descripción', { max: 160 });
      const saved = await storage.save(req.file.buffer, req.file.mimetype, { oidcToken: req.get('x-vercel-oidc-token') });
      const order = (await db().get('SELECT COALESCE(MAX(sort_order),0)+1 n FROM gallery_images')).n;
      const info = await db().run('INSERT INTO gallery_images (url, storage_key, caption, sort_order) VALUES (?, ?, ?, ?)', saved.url, saved.key, caption, order);
      res.status(201).json({ image: { id: info.lastInsertRowid, url: saved.url, caption } });
    } catch (e) { next(e); }
  });
});

router.put('/gallery/:id', allow('owner'), async (req, res) => {
  const id = v.id(req.params.id, 'La imagen');
  const b = req.body || {};
  const info = await db().run('UPDATE gallery_images SET caption = ?, sort_order = ? WHERE id = ?',
    v.str(b.caption, 'La descripción', { max: 160 }), v.int(b.sort_order ?? 0, 'El orden', { min: 0, max: 9999 }), id);
  if (!info.changes) throw new v.HttpError(404, 'La imagen no existe.');
  res.json({ ok: true });
});

router.delete('/gallery/:id', allow('owner'), async (req, res) => {
  const id = v.id(req.params.id, 'La imagen');
  const img = await db().get('SELECT storage_key FROM gallery_images WHERE id = ?', id);
  if (!img) throw new v.HttpError(404, 'La imagen no existe.');
  await db().run('DELETE FROM gallery_images WHERE id = ?', id);
  await storage.remove(img.storage_key, { oidcToken: req.get('x-vercel-oidc-token') });
  res.json({ ok: true });
});

module.exports = { sessionRouter, router };
