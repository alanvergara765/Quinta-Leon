'use strict';
const config = require('../config');
/** Panel: sesión, clientes, servicios, configuración, usuarios y galería. */
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const dbm = require('../db');
const v = require('../lib/validate');
const auth = require('../auth');
const storage = require('../lib/storage');
const { parseClientInput } = require('../lib/events');

const db = () => dbm.get();

const publicUser = (u) => ({
  id: u.id, username: u.username, full_name: u.full_name,
  permissions: Array.isArray(u.permissions) ? u.permissions : auth.parsePermissions(u.permissions),
  access_expires_at: u.access_expires_at !== undefined ? u.access_expires_at : (u.expires_at == null ? null : Number(u.expires_at)),
});

/* ------------------------------ Sesión (público) ------------------------------ */

const sessionRouter = express.Router();

// 10 intentos por IP cada 15 minutos.
const loginLimiter = auth.rateLimiter({
  name: 'login',
  windowMs: 15 * 60 * 1000, max: 10,
  message: 'Demasiados intentos de inicio de sesión. Esperá 15 minutos e intentá de nuevo.',
});

sessionRouter.post('/login', loginLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) throw v.bad('Ingresá usuario y contraseña.');
  const user = await auth.verifyCredentials(username, password);
  if (!user) throw new v.HttpError(401, 'Usuario o contraseña incorrectos.');
  if (auth.isExpired(user)) throw new v.HttpError(401, 'El tiempo de acceso de este usuario terminó. Pedile al administrador que lo renueve.');
  const { token, expiresAt } = await auth.createSession(user.id, user.expires_at);
  auth.setSessionCookie(res, token, expiresAt);
  res.json({ user: publicUser(user), timezone: config.timezone });
});

sessionRouter.post('/logout', async (req, res) => {
  await auth.destroySession(auth.readCookie(req, auth.COOKIE));
  auth.clearSessionCookie(res);
  res.json({ ok: true });
});

sessionRouter.loginLimiter = loginLimiter;

/* ------------------------------ Rutas protegidas ------------------------------ */

const router = express.Router();

router.get('/me', (req, res) => res.json({ user: publicUser(req.user), timezone: config.timezone }));

/* Clientes */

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
           OR (? <> '' AND replace(replace(replace(replace(c.phone,' ',''),'-',''),'(',''),')','') LIKE ?))
    ORDER BY c.full_name COLLATE NOCASE LIMIT 300`, q, like, like, like, digits, `%${digits}%`);
  res.json({ clients: rows });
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

router.post('/clients', async (req, res) => {
  const c = parseClientInput(req.body || {});
  const info = await db().run('INSERT INTO clients (full_name, phone, email, dni, address, notes) VALUES (?, ?, ?, ?, ?, ?)',
    c.full_name, c.phone, c.email, c.dni, c.address, c.notes);
  res.status(201).json({ client: await db().get('SELECT * FROM clients WHERE id = ?', info.lastInsertRowid) });
});

router.put('/clients/:id', async (req, res) => {
  const id = v.id(req.params.id, 'El cliente');
  const c = parseClientInput(req.body || {});
  const info = await db().run(`UPDATE clients SET full_name = ?, phone = ?, email = ?, dni = ?, address = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`,
    c.full_name, c.phone, c.email, c.dni, c.address, c.notes, id);
  if (!info.changes) throw new v.HttpError(404, 'El cliente no existe.');
  res.json({ client: await db().get('SELECT * FROM clients WHERE id = ?', id) });
});

router.delete('/clients/:id', async (req, res) => {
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

router.post('/services', async (req, res) => {
  const s = parseService(req.body || {});
  const info = await db().run('INSERT INTO services (name, description, price_cents, price_unit, active, is_demo, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)',
    s.name, s.description, s.price_cents, s.price_unit, s.active, s.is_demo, s.sort_order);
  res.status(201).json({ service: await db().get('SELECT * FROM services WHERE id = ?', info.lastInsertRowid) });
});

router.put('/services/:id', async (req, res) => {
  const id = v.id(req.params.id, 'El servicio');
  const s = parseService(req.body || {});
  const info = await db().run(`UPDATE services SET name = ?, description = ?, price_cents = ?, price_unit = ?, active = ?, is_demo = ?, sort_order = ?, updated_at = datetime('now') WHERE id = ?`,
    s.name, s.description, s.price_cents, s.price_unit, s.active, s.is_demo, s.sort_order, id);
  if (!info.changes) throw new v.HttpError(404, 'El servicio no existe.');
  res.json({ service: await db().get('SELECT * FROM services WHERE id = ?', id) });
});

router.delete('/services/:id', async (req, res) => {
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
const INTERNAL_SETTINGS = ['schema_version'];

async function allSettings() {
  const rows = await db().all('SELECT key, value FROM settings');
  return Object.fromEntries(rows.filter((r) => !INTERNAL_SETTINGS.includes(r.key)).map((r) => [r.key, r.value]));
}

router.get('/settings', async (req, res) => {
  res.json({ settings: await allSettings() });
});

router.put('/settings', async (req, res) => {
  const b = req.body || {};
  const updates = {};
  for (const [key, max] of Object.entries(SETTING_RULES)) {
    if (b[key] === undefined) continue;
    updates[key] = v.str(b[key], `El campo "${key}"`, { max }) || '';
  }
  if (updates.business_name === '') throw v.bad('El nombre del salón es obligatorio.');
  if (updates.email) v.email(updates.email);
  if (updates.min_gap_hours !== undefined) {
    updates.min_gap_hours = String(v.number(updates.min_gap_hours || 0, 'El margen entre eventos', { min: 0, max: 12 }));
  }
  for (const k of ['maps_url', 'instagram', 'facebook']) {
    if (updates[k] && !/^https:\/\//i.test(updates[k])) throw v.bad(`El enlace de ${k} debe comenzar con https://`);
  }
  await db().transaction(async (tx) => {
    for (const [k, val] of Object.entries(updates)) {
      await tx.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, val);
    }
  });
  res.json({ settings: await allSettings() });
});

/* Usuarios administradores */

const USER_COLS = 'id, username, full_name, active, permissions, expires_at, created_at, last_login_at';
const userOut = (u) => ({ ...u, permissions: auth.parsePermissions(u.permissions), expires_at: u.expires_at == null ? null : Number(u.expires_at) });

router.get('/users', async (req, res) => {
  const rows = await db().all(`SELECT ${USER_COLS}, (SELECT COUNT(*) FROM payments p WHERE p.created_by = users.id) AS payments_count FROM users ORDER BY id`);
  res.json({ users: rows.map(userOut), now: Date.now() });
});

/** Lee permisos y vencimiento enviados desde el panel. access_minutes vacío o 0 = acceso permanente. */
function parseAccess(b) {
  const perms = Array.isArray(b.permissions) ? b.permissions : [];
  if (perms.some((p) => !auth.PERMISSIONS.includes(p))) throw v.bad('Hay un permiso no válido.', 'permissions');
  const permissions = auth.PERMISSIONS.filter((p) => perms.includes(p)).join(',');
  let minutes = null;
  if (b.temporary) {
    minutes = Number(b.access_minutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > auth.MAX_ACCESS_MINUTES) {
      throw v.bad('El tiempo de acceso debe ser de 1 minuto a 24 horas.', 'access_minutes');
    }
  }
  return { permissions, expiresAt: minutes ? Date.now() + minutes * 60 * 1000 : null };
}

/** Debe quedar siempre al menos un usuario activo, permanente y con acceso a la configuración. */
async function assertAdminRemains(tx) {
  const rows = await tx.all('SELECT permissions FROM users WHERE active = 1 AND expires_at IS NULL');
  if (!rows.some((r) => auth.parsePermissions(r.permissions).includes('admin'))) {
    throw v.bad('Tiene que quedar al menos un usuario activo, permanente y con permiso de configuración.');
  }
}

router.post('/users', async (req, res) => {
  const b = req.body || {};
  const username = v.str(b.username, 'El usuario', { required: true, min: 3, max: 40, field: 'username' });
  if (!/^[a-zA-Z0-9._-]+$/.test(username)) throw v.bad('El usuario solo puede tener letras, números, punto, guion y guion bajo.', 'username');
  const fullName = v.str(b.full_name, 'El nombre', { required: true, max: 80, field: 'full_name' });
  const { permissions, expiresAt } = parseAccess(b);
  const weak = expiresAt ? auth.checkTemporaryPassword(b.password) : auth.checkPasswordStrength(b.password);
  if (weak) throw v.bad(weak, 'password');
  if (await db().get('SELECT id FROM users WHERE username = ?', username)) throw new v.HttpError(409, 'Ese nombre de usuario ya existe.');
  const info = await db().run('INSERT INTO users (username, full_name, password_hash, permissions, expires_at) VALUES (?, ?, ?, ?, ?)',
    username, fullName, await auth.hashPassword(b.password), permissions, expiresAt);
  res.status(201).json({ user: userOut(await db().get(`SELECT ${USER_COLS} FROM users WHERE id = ?`, info.lastInsertRowid)) });
});

/** Cambia permisos y tiempo de acceso (y, opcionalmente, la contraseña) de otro usuario. */
router.put('/users/:id', async (req, res) => {
  const id = v.id(req.params.id, 'El usuario');
  if (id === req.user.id) throw v.bad('No podés cambiar los permisos de tu propio usuario.');
  const b = req.body || {};
  const user = await db().get(`SELECT ${USER_COLS} FROM users WHERE id = ?`, id);
  if (!user) throw new v.HttpError(404, 'El usuario no existe.');
  const fullName = v.str(b.full_name, 'El nombre', { required: true, max: 80, field: 'full_name' });
  const { permissions, expiresAt } = parseAccess(b);
  let hash = null;
  if (b.password) {
    const weak = expiresAt ? auth.checkTemporaryPassword(b.password) : auth.checkPasswordStrength(b.password);
    if (weak) throw v.bad(weak, 'password');
    hash = await auth.hashPassword(b.password);
  } else if (!expiresAt && user.expires_at != null) {
    // Pasar de temporal a permanente exige una contraseña segura nueva
    throw v.bad('Para hacer permanente un usuario temporal, poné una contraseña nueva (10 caracteres o más, con letras y números).', 'password');
  }
  await db().transaction(async (tx) => {
    await tx.run('UPDATE users SET full_name = ?, permissions = ?, expires_at = ?, password_hash = COALESCE(?, password_hash) WHERE id = ?',
      fullName, permissions, expiresAt, hash, id);
    await assertAdminRemains(tx);
    // Las sesiones abiertas se cierran para que los cambios se apliquen enseguida
    await tx.run('DELETE FROM sessions WHERE user_id = ?', id);
  });
  res.json({ user: userOut(await db().get(`SELECT ${USER_COLS} FROM users WHERE id = ?`, id)) });
});

router.put('/users/:id/active', async (req, res) => {
  const id = v.id(req.params.id, 'El usuario');
  if (id === req.user.id) throw v.bad('No podés desactivar tu propio usuario.');
  const active = req.body && req.body.active ? 1 : 0;
  await db().transaction(async (tx) => {
    const info = await tx.run('UPDATE users SET active = ? WHERE id = ?', active, id);
    if (!info.changes) throw new v.HttpError(404, 'El usuario no existe.');
    if (!active) {
      await assertAdminRemains(tx);
      await tx.run('DELETE FROM sessions WHERE user_id = ?', id);
    }
  });
  res.json({ ok: true });
});

/** Borra un usuario (por ejemplo, uno temporal que ya no se usa). Los pagos que cargó quedan registrados. */
router.delete('/users/:id', async (req, res) => {
  const id = v.id(req.params.id, 'El usuario');
  if (id === req.user.id) throw v.bad('No podés borrar tu propio usuario.');
  await db().transaction(async (tx) => {
    const info = await tx.run('DELETE FROM users WHERE id = ?', id);
    if (!info.changes) throw new v.HttpError(404, 'El usuario no existe.');
    await assertAdminRemains(tx);
  });
  res.json({ ok: true });
});

router.post('/me/password', async (req, res) => {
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

router.post('/gallery', (req, res, next) => {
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

router.put('/gallery/:id', async (req, res) => {
  const id = v.id(req.params.id, 'La imagen');
  const b = req.body || {};
  const info = await db().run('UPDATE gallery_images SET caption = ?, sort_order = ? WHERE id = ?',
    v.str(b.caption, 'La descripción', { max: 160 }), v.int(b.sort_order ?? 0, 'El orden', { min: 0, max: 9999 }), id);
  if (!info.changes) throw new v.HttpError(404, 'La imagen no existe.');
  res.json({ ok: true });
});

router.delete('/gallery/:id', async (req, res) => {
  const id = v.id(req.params.id, 'La imagen');
  const img = await db().get('SELECT storage_key FROM gallery_images WHERE id = ?', id);
  if (!img) throw new v.HttpError(404, 'La imagen no existe.');
  await db().run('DELETE FROM gallery_images WHERE id = ?', id);
  await storage.remove(img.storage_key, { oidcToken: req.get('x-vercel-oidc-token') });
  res.json({ ok: true });
});

module.exports = { sessionRouter, router };
