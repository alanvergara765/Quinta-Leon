'use strict';
/** Panel: sesión, clientes, servicios, configuración, usuarios y galería. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const dbm = require('../db');
const v = require('../lib/validate');
const config = require('../config');
const auth = require('../auth');
const { parseClientInput } = require('../lib/events');

const db = () => dbm.get();

/* ------------------------------ Sesión (público) ------------------------------ */

const sessionRouter = express.Router();

// 10 intentos por IP cada 15 minutos.
const loginLimiter = auth.rateLimiter({
  windowMs: 15 * 60 * 1000, max: 10,
  message: 'Demasiados intentos de inicio de sesión. Esperá 15 minutos e intentá de nuevo.',
});

sessionRouter.post('/login', loginLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) throw v.bad('Ingresá usuario y contraseña.');
  const user = auth.verifyCredentials(username, password);
  if (!user) throw new v.HttpError(401, 'Usuario o contraseña incorrectos.');
  const { token, expiresAt } = auth.createSession(user.id);
  auth.setSessionCookie(res, token, expiresAt);
  res.json({ user: { id: user.id, username: user.username, full_name: user.full_name } });
});

sessionRouter.post('/logout', (req, res) => {
  auth.destroySession(auth.readCookie(req, auth.COOKIE));
  auth.clearSessionCookie(res);
  res.json({ ok: true });
});

sessionRouter.loginLimiter = loginLimiter;

/* ------------------------------ Rutas protegidas ------------------------------ */

const router = express.Router();

router.get('/me', (req, res) => res.json({ user: req.user }));

/* Clientes */

router.get('/clients', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 60);
  const like = `%${q}%`;
  const digits = q.replace(/\D/g, '');
  const rows = db().prepare(`
    SELECT c.*,
      (SELECT COUNT(*) FROM events e WHERE e.client_id = c.id) AS events_count,
      (SELECT MAX(event_date) FROM events e WHERE e.client_id = c.id) AS last_event_date,
      (SELECT COALESCE(SUM(e.total_price_cents - (SELECT COALESCE(SUM(amount_cents),0) FROM payments p WHERE p.event_id = e.id)),0)
         FROM events e WHERE e.client_id = c.id AND e.status <> 'cancelada') AS balance_cents
    FROM clients c
    WHERE (? = '' OR c.full_name LIKE ? OR c.phone LIKE ? OR c.email LIKE ?
           OR (? <> '' AND replace(replace(replace(replace(c.phone,' ',''),'-',''),'(',''),')','') LIKE ?))
    ORDER BY c.full_name COLLATE NOCASE LIMIT 300`).all(q, like, like, like, digits, `%${digits}%`);
  res.json({ clients: rows });
});

router.get('/clients/:id', (req, res) => {
  const id = v.id(req.params.id, 'El cliente');
  const client = db().prepare('SELECT * FROM clients WHERE id = ?').get(id);
  if (!client) throw new v.HttpError(404, 'El cliente no existe.');
  client.events = db().prepare(`
    SELECT e.id, e.event_type, e.event_date, e.start_time, e.end_time, e.status, e.total_price_cents,
      COALESCE((SELECT SUM(amount_cents) FROM payments p WHERE p.event_id = e.id),0) AS paid_cents
    FROM events e WHERE e.client_id = ? ORDER BY e.start_at DESC`).all(id)
    .map((e) => ({ ...e, balance_cents: e.total_price_cents - e.paid_cents }));
  client.requests = db().prepare('SELECT id, event_type, event_date, status, created_at FROM requests WHERE client_id = ? ORDER BY created_at DESC').all(id);
  res.json({ client });
});

router.post('/clients', (req, res) => {
  const c = parseClientInput(req.body || {});
  const info = db().prepare('INSERT INTO clients (full_name, phone, email, dni, address, notes) VALUES (?, ?, ?, ?, ?, ?)')
    .run(c.full_name, c.phone, c.email, c.dni, c.address, c.notes);
  res.status(201).json({ client: db().prepare('SELECT * FROM clients WHERE id = ?').get(info.lastInsertRowid) });
});

router.put('/clients/:id', (req, res) => {
  const id = v.id(req.params.id, 'El cliente');
  const c = parseClientInput(req.body || {});
  const info = db().prepare(`UPDATE clients SET full_name = ?, phone = ?, email = ?, dni = ?, address = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(c.full_name, c.phone, c.email, c.dni, c.address, c.notes, id);
  if (!info.changes) throw new v.HttpError(404, 'El cliente no existe.');
  res.json({ client: db().prepare('SELECT * FROM clients WHERE id = ?').get(id) });
});

router.delete('/clients/:id', (req, res) => {
  const id = v.id(req.params.id, 'El cliente');
  const n = db().prepare('SELECT COUNT(*) n FROM events WHERE client_id = ?').get(id).n;
  if (n) throw new v.HttpError(409, 'El cliente tiene reservas asociadas y no se puede eliminar.');
  const info = db().prepare('DELETE FROM clients WHERE id = ?').run(id);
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

router.get('/services', (req, res) => {
  const rows = db().prepare(`SELECT s.*, (SELECT COUNT(*) FROM event_services es WHERE es.service_id = s.id) AS usage_count
    FROM services s ORDER BY s.active DESC, s.sort_order, s.name`).all();
  res.json({ services: rows });
});

router.post('/services', (req, res) => {
  const s = parseService(req.body || {});
  const info = db().prepare('INSERT INTO services (name, description, price_cents, price_unit, active, is_demo, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(s.name, s.description, s.price_cents, s.price_unit, s.active, s.is_demo, s.sort_order);
  res.status(201).json({ service: db().prepare('SELECT * FROM services WHERE id = ?').get(info.lastInsertRowid) });
});

router.put('/services/:id', (req, res) => {
  const id = v.id(req.params.id, 'El servicio');
  const s = parseService(req.body || {});
  const info = db().prepare(`UPDATE services SET name = ?, description = ?, price_cents = ?, price_unit = ?, active = ?, is_demo = ?, sort_order = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(s.name, s.description, s.price_cents, s.price_unit, s.active, s.is_demo, s.sort_order, id);
  if (!info.changes) throw new v.HttpError(404, 'El servicio no existe.');
  res.json({ service: db().prepare('SELECT * FROM services WHERE id = ?').get(id) });
});

router.delete('/services/:id', (req, res) => {
  const id = v.id(req.params.id, 'El servicio');
  const used = db().prepare('SELECT (SELECT COUNT(*) FROM event_services WHERE service_id = ?) + (SELECT COUNT(*) FROM request_services WHERE service_id = ?) n').get(id, id).n;
  if (used) throw new v.HttpError(409, 'El servicio está asignado a reservas o solicitudes. Desactivalo en lugar de eliminarlo.');
  const info = db().prepare('DELETE FROM services WHERE id = ?').run(id);
  if (!info.changes) throw new v.HttpError(404, 'El servicio no existe.');
  res.json({ ok: true });
});

/* Configuración del negocio */

const SETTING_RULES = {
  business_name: 80, tagline: 160, about_text: 3000, address: 200, city: 120, phone: 40, whatsapp: 40, email: 120,
  instagram: 200, facebook: 200, maps_url: 500, opening_hours: 300, capacity: 60, event_types: 600, min_gap_hours: 4,
};

router.get('/settings', (req, res) => {
  res.json({ settings: Object.fromEntries(db().prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value])) });
});

router.put('/settings', (req, res) => {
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
  const up = db().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  db().transaction(() => { for (const [k, val] of Object.entries(updates)) up.run(k, val); })();
  res.json({ settings: Object.fromEntries(db().prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value])) });
});

/* Usuarios administradores */

router.get('/users', (req, res) => {
  res.json({ users: db().prepare('SELECT id, username, full_name, active, created_at, last_login_at FROM users ORDER BY id').all() });
});

router.post('/users', (req, res) => {
  const b = req.body || {};
  const username = v.str(b.username, 'El usuario', { required: true, min: 3, max: 40 });
  if (!/^[a-zA-Z0-9._-]+$/.test(username)) throw v.bad('El usuario solo puede tener letras, números, punto, guion y guion bajo.');
  const fullName = v.str(b.full_name, 'El nombre', { required: true, max: 80 });
  const weak = auth.checkPasswordStrength(b.password);
  if (weak) throw v.bad(weak);
  if (db().prepare('SELECT id FROM users WHERE username = ?').get(username)) throw new v.HttpError(409, 'Ese nombre de usuario ya existe.');
  const info = db().prepare('INSERT INTO users (username, full_name, password_hash) VALUES (?, ?, ?)').run(username, fullName, auth.hashPassword(b.password));
  res.status(201).json({ user: { id: info.lastInsertRowid, username, full_name: fullName } });
});

router.put('/users/:id/active', (req, res) => {
  const id = v.id(req.params.id, 'El usuario');
  if (id === req.user.id) throw v.bad('No podés desactivar tu propio usuario.');
  const active = req.body && req.body.active ? 1 : 0;
  const info = db().prepare('UPDATE users SET active = ? WHERE id = ?').run(active, id);
  if (!info.changes) throw new v.HttpError(404, 'El usuario no existe.');
  if (!active) db().prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  res.json({ ok: true });
});

router.post('/me/password', (req, res) => {
  const { current_password: current, new_password: next } = req.body || {};
  if (!auth.verifyCredentials(req.user.username, current)) throw v.bad('La contraseña actual no es correcta.', 'current_password');
  const weak = auth.checkPasswordStrength(next);
  if (weak) throw v.bad(weak, 'new_password');
  db().transaction(() => {
    db().prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(auth.hashPassword(next), req.user.id);
    // Cierra las demás sesiones abiertas del usuario
    db().prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?')
      .run(req.user.id, crypto.createHash('sha256').update(req.sessionToken).digest('hex'));
  })();
  res.json({ ok: true });
});

/* Galería de fotos */

const ALLOWED = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => { fs.mkdirSync(config.uploadsDir, { recursive: true }); cb(null, config.uploadsDir); },
    filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ALLOWED[file.mimetype]}`),
  }),
  limits: { fileSize: 6 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => (ALLOWED[file.mimetype] ? cb(null, true) : cb(v.bad('Formato no permitido. Usá JPG, PNG o WEBP.'))),
});

/** Comprueba la firma real del archivo (no alcanza con el tipo declarado por el navegador). */
function looksLikeImage(file) {
  const buf = Buffer.alloc(12);
  const fd = fs.openSync(file, 'r');
  fs.readSync(fd, buf, 0, 12, 0);
  fs.closeSync(fd);
  const jpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const png = buf.toString('hex', 0, 8) === '89504e470d0a1a0a';
  const webp = buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  return jpg || png || webp;
}

router.get('/gallery', (req, res) => {
  res.json({ images: db().prepare('SELECT * FROM gallery_images ORDER BY sort_order, id').all().map((g) => ({ ...g, url: `/uploads/${g.filename}` })) });
});

router.post('/gallery', (req, res, next) => {
  upload.single('image')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return next(v.bad('La imagen supera los 6 MB.'));
      return next(err);
    }
    try {
      if (!req.file) throw v.bad('Elegí una imagen.');
      if (!looksLikeImage(req.file.path)) { fs.unlinkSync(req.file.path); throw v.bad('El archivo no es una imagen válida.'); }
      const caption = v.str(req.body.caption, 'La descripción', { max: 160 });
      const order = db().prepare('SELECT COALESCE(MAX(sort_order),0)+1 n FROM gallery_images').get().n;
      const info = db().prepare('INSERT INTO gallery_images (filename, caption, sort_order) VALUES (?, ?, ?)').run(req.file.filename, caption, order);
      res.status(201).json({ image: { id: info.lastInsertRowid, url: `/uploads/${req.file.filename}`, caption } });
    } catch (e) { next(e); }
  });
});

router.put('/gallery/:id', (req, res) => {
  const id = v.id(req.params.id, 'La imagen');
  const b = req.body || {};
  const info = db().prepare('UPDATE gallery_images SET caption = ?, sort_order = ? WHERE id = ?')
    .run(v.str(b.caption, 'La descripción', { max: 160 }), v.int(b.sort_order ?? 0, 'El orden', { min: 0, max: 9999 }), id);
  if (!info.changes) throw new v.HttpError(404, 'La imagen no existe.');
  res.json({ ok: true });
});

router.delete('/gallery/:id', (req, res) => {
  const id = v.id(req.params.id, 'La imagen');
  const img = db().prepare('SELECT filename FROM gallery_images WHERE id = ?').get(id);
  if (!img) throw new v.HttpError(404, 'La imagen no existe.');
  db().prepare('DELETE FROM gallery_images WHERE id = ?').run(id);
  const file = path.join(config.uploadsDir, path.basename(img.filename));
  fs.rm(file, { force: true }, () => {});
  res.json({ ok: true });
});

module.exports = { sessionRouter, router };
