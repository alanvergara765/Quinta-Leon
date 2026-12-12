'use strict';
/**
 * API pública (sin autenticación). Nunca devuelve datos de clientes, pagos ni importes de eventos.
 */
const express = require('express');
const dbm = require('../db');
const v = require('../lib/validate');
const { today, rangeFromDuration, addDays } = require('../lib/time');
const { publicMonthAvailability, findBlockingConflicts } = require('../lib/availability');
const { rateLimiter } = require('../auth');

const router = express.Router();

const PUBLIC_SETTINGS = ['business_name', 'tagline', 'about_text', 'address', 'city', 'phone', 'whatsapp', 'email',
  'instagram', 'facebook', 'maps_url', 'opening_hours', 'capacity', 'event_types'];

async function eventTypes(db) {
  const row = await db.get("SELECT value FROM settings WHERE key = 'event_types'");
  return (row ? row.value : '').split(',').map((s) => s.trim()).filter(Boolean);
}

router.get('/info', async (req, res) => {
  const db = dbm.get();
  const rows = await db.all(`SELECT key, value FROM settings WHERE key IN (${PUBLIC_SETTINGS.map(() => '?').join(',')})`, ...PUBLIC_SETTINGS);
  const settings = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  settings.event_types = await eventTypes(db);
  const services = await db.all('SELECT id, name, description, is_demo FROM services WHERE active = 1 ORDER BY sort_order, name');
  const gallery = (await db.all('SELECT id, url, caption FROM gallery_images ORDER BY sort_order, id'))
    .map((g) => ({ id: g.id, url: g.url, caption: g.caption }));
  res.set('Cache-Control', 'no-cache');
  res.json({ settings, services, gallery, today: today() });
});

router.get('/availability', async (req, res) => {
  const month = String(req.query.month || today().slice(0, 7));
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw v.bad('Mes inválido.');
  res.set('Cache-Control', 'no-store');
  res.json({ month, today: today(), occupied: await publicMonthAvailability(dbm.get(), month) });
});

// Anti-spam: máximo 5 solicitudes GUARDADAS por conexión cada 15 minutos. Los intentos con
// errores (teléfono mal escrito, fecha ocupada…) no cuentan para ese límite, así un cliente real
// que se equivoca no queda bloqueado; para frenar abusos hay un tope amplio de 40 intentos.
const requestLimiter = rateLimiter({
  name: 'solicitudes',
  windowMs: 15 * 60 * 1000, max: 5,
  message: 'Ya recibimos varias solicitudes desde tu conexión. Esperá unos minutos o escribinos por WhatsApp o teléfono.',
});
const attemptLimiter = rateLimiter({
  name: 'solicitudes-intentos',
  windowMs: 15 * 60 * 1000, max: 40,
  message: 'Demasiados intentos desde tu conexión. Esperá unos minutos o escribinos por WhatsApp o teléfono.',
});

router.post('/requests', attemptLimiter, async (req, res) => {
  await requestLimiter.check(req, res);
  const db = dbm.get();
  const b = req.body || {};
  // Campo trampa para bots: los humanos no lo ven ni lo completan.
  if (b.website) return res.status(201).json({ ok: true });

  const types = await eventTypes(db);
  const data = {
    full_name: v.str(b.full_name, 'El nombre y apellido', { required: true, min: 3, max: 120, field: 'full_name' }),
    phone: v.phone(b.phone, 'El teléfono', { required: true, field: 'phone' }),
    email: v.email(b.email, 'El correo electrónico', { field: 'email' }),
    event_type: v.str(b.event_type, 'El tipo de evento', { required: true, max: 60, field: 'event_type' }),
    event_date: v.date(b.event_date, 'La fecha del evento', { field: 'event_date' }),
    start_time: v.time(b.start_time, 'La hora de inicio', { field: 'start_time' }),
    duration_hours: v.number(b.duration_hours, 'La duración estimada', { min: 1, max: 12, field: 'duration_hours' }),
    guests: v.int(b.guests, 'La cantidad de invitados', { min: 1, max: 5000, field: 'guests' }),
    comments: v.str(b.comments, 'Los comentarios', { max: 1500 }),
    services: v.idList(b.services, 'La lista de servicios'),
  };
  if (types.length && !types.includes(data.event_type)) throw v.bad('Elegí un tipo de evento de la lista.', 'event_type');
  const t = today();
  if (data.event_date <= t) throw v.bad('La fecha del evento debe ser posterior a hoy.', 'event_date');
  if (data.event_date > addDays(t, 730)) throw v.bad('Solo se reciben solicitudes para los próximos 2 años.', 'event_date');

  const { startAt, endAt } = rangeFromDuration(data.event_date, data.start_time, data.duration_hours);
  if ((await findBlockingConflicts(db, startAt, endAt)).length) {
    throw new v.HttpError(409, 'La fecha y el horario elegidos ya están reservados. Probá con otra fecha u horario.', { field: 'event_date' });
  }
  const validServices = data.services.length
    ? (await db.all(`SELECT id FROM services WHERE active = 1 AND id IN (${data.services.map(() => '?').join(',')})`, ...data.services)).map((r) => r.id)
    : [];
  if (validServices.length !== data.services.length) throw v.bad('Alguno de los servicios elegidos no está disponible.', 'services');

  // Misma solicitud enviada otra vez (mismo teléfono, fecha y hora, todavía pendiente):
  // no se duplica; se responde con el número de la que ya estaba.
  const digits = (p) => String(p || '').replace(/\D/g, '');
  const same = (await db.all("SELECT id, phone FROM requests WHERE status = 'pendiente' AND event_date = ? AND start_time = ?", data.event_date, data.start_time))
    .find((r) => digits(r.phone) === digits(data.phone));
  if (same) return res.status(200).json({ ok: true, reference: same.id, duplicate: true });

  const id = await db.transaction(async (tx) => {
    const info = await tx.run(`
      INSERT INTO requests (full_name, phone, email, event_type, event_date, start_time, duration_hours, guests, comments)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, data.full_name, data.phone, data.email, data.event_type, data.event_date,
    data.start_time, data.duration_hours, data.guests, data.comments);
    for (const sid of validServices) await tx.run('INSERT INTO request_services (request_id, service_id) VALUES (?, ?)', info.lastInsertRowid, sid);
    return info.lastInsertRowid;
  });
  await requestLimiter.hit(req);
  res.status(201).json({ ok: true, reference: id });
});

router.requestLimiter = { clear: async () => { await requestLimiter.clear(); await attemptLimiter.clear(); } };
module.exports = router;
