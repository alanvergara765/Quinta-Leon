'use strict';
/** Panel: reservas, calendario, solicitudes, pagos y finanzas. Requiere sesión (ver app.js). */
const express = require('express');
const dbm = require('../db');
const v = require('../lib/validate');
const ev = require('../lib/events');
const { today, addDays, rangeFromDuration, monthBounds, eventRange } = require('../lib/time');
const { findBlockingConflicts, findTentativeOverlaps } = require('../lib/availability');
const { allow } = require('../auth');
const phoneLib = require('../lib/phone');

const router = express.Router();
const db = () => dbm.get();

// Subconsulta reutilizable: total cobrado de una reserva
const PAID = '(SELECT COALESCE(SUM(amount_cents),0) FROM payments p WHERE p.event_id = e.id)';

/* ------------------------------ Reservas ------------------------------ */

const EVENT_LIST_SQL = `
  SELECT e.id, e.event_type, e.event_date, e.start_time, e.end_time, e.start_at, e.end_at, e.guests, e.status,
         e.total_price_cents, e.client_id, c.full_name AS client_name, c.phone AS client_phone,
         ${PAID} AS paid_cents
  FROM events e JOIN clients c ON c.id = e.client_id`;

/** Máximo de filas por lista. Si se alcanza, la respuesta lo indica (limit_reached) y el panel avisa. */
const LIST_LIMIT = 500;
const PAYMENTS_LIMIT = 1000;

const withBalance = (rows) => rows.map((r) => ({ ...r, balance_cents: r.total_price_cents - r.paid_cents }));

router.get('/events', async (req, res) => {
  const where = [];
  const params = [];
  if (req.query.status) {
    const statuses = String(req.query.status).split(',').filter((s) => dbm.EVENT_STATUSES.includes(s));
    if (statuses.length) { where.push(`e.status IN (${statuses.map(() => '?').join(',')})`); params.push(...statuses); }
  }
  if (req.query.from) { where.push('e.event_date >= ?'); params.push(v.date(req.query.from, 'Desde')); }
  if (req.query.to) { where.push('e.event_date <= ?'); params.push(v.date(req.query.to, 'Hasta')); }
  if (req.query.when === 'upcoming') { where.push('e.event_date >= ?'); params.push(today()); }
  if (req.query.when === 'past') { where.push('e.event_date < ?'); params.push(today()); }
  if (req.query.q) {
    const raw = String(req.query.q).trim().slice(0, 60);
    const q = `%${raw}%`;
    const d = phoneLib.digits(raw);
    // El teléfono se compara también por dígitos: "3815123456" encuentra "(381) 512-3456"
    where.push(`(c.full_name LIKE ? OR c.phone LIKE ? OR e.event_type LIKE ? OR (? <> '' AND ${phoneLib.digitsSql('c.phone')} LIKE ?))`);
    params.push(q, q, q, d, `%${d}%`);
  }
  if (req.query.balance === 'pending') where.push(`e.status NOT IN ('cancelada') AND e.total_price_cents > ${PAID}`);
  const order = req.query.when === 'past' ? 'e.start_at DESC' : 'e.start_at ASC';
  const rows = await db().all(`${EVENT_LIST_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order} LIMIT ${LIST_LIMIT}`, ...params);
  res.json({ events: withBalance(rows), limit: LIST_LIMIT, limit_reached: rows.length >= LIST_LIMIT });
});

router.get('/events/:id', async (req, res) => {
  const id = v.id(req.params.id, 'La reserva');
  const event = await ev.getEvent(db(), id);
  event.tentative_overlaps = event.status === 'cancelada' ? [] : await findTentativeOverlaps(db(), event.start_at, event.end_at, id);
  event.request = event.request_id ? await db().get('SELECT id, created_at, comments FROM requests WHERE id = ?', event.request_id) || null : null;
  res.json({ event });
});

router.post('/events', allow('staff'), async (req, res) => {
  const id = await ev.createEvent(db(), req.body || {});
  res.status(201).json({ event: await ev.getEvent(db(), id) });
});

router.put('/events/:id', allow('staff'), async (req, res) => {
  const id = v.id(req.params.id, 'La reserva');
  await ev.updateEvent(db(), id, req.body || {});
  res.json({ event: await ev.getEvent(db(), id) });
});

router.post('/events/:id/status', allow('staff'), async (req, res) => {
  const id = v.id(req.params.id, 'La reserva');
  await ev.changeStatus(db(), id, req.body || {});
  res.json({ event: await ev.getEvent(db(), id) });
});

router.delete('/events/:id', allow('owner'), async (req, res) => {
  await ev.deleteEvent(db(), v.id(req.params.id, 'La reserva'));
  res.json({ ok: true });
});

/** Verifica disponibilidad antes de guardar (lo usa el formulario del panel). */
router.get('/availability/check', async (req, res) => {
  const date = v.date(req.query.date);
  const start = v.time(req.query.start, 'La hora de inicio');
  const end = v.time(req.query.end, 'La hora de finalización');
  const exclude = req.query.exclude ? Number(req.query.exclude) : null;
  const r = eventRange(date, start, end);
  res.json({
    blocking: await findBlockingConflicts(db(), r.startAt, r.endAt, exclude),
    tentative: await findTentativeOverlaps(db(), r.startAt, r.endAt, exclude),
  });
});

/* ------------------------------ Calendario ------------------------------ */

router.get('/calendar', async (req, res) => {
  const from = v.date(req.query.from, 'Desde');
  const to = v.date(req.query.to, 'Hasta');
  if (to < from || addDays(from, 62) < to) throw v.bad('Rango de fechas inválido.');
  const includeCancelled = req.query.cancelled === '1';
  const events = await db().all(`${EVENT_LIST_SQL}
    WHERE e.event_date BETWEEN ? AND ? ${includeCancelled ? '' : "AND e.status <> 'cancelada'"}
    ORDER BY e.start_at`, from, to);
  const requests = await db().all(`
    SELECT id, full_name, event_type, event_date, start_time, duration_hours, guests
    FROM requests WHERE status = 'pendiente' AND event_date BETWEEN ? AND ? ORDER BY event_date, start_time`, from, to);
  res.json({ events: withBalance(events), requests, today: today() });
});

/* ------------------------------ Solicitudes ------------------------------ */

const requestServices = (d, id) => d.all(`SELECT s.id, s.name, s.price_cents, s.price_unit, s.active FROM request_services rs
    JOIN services s ON s.id = rs.service_id WHERE rs.request_id = ? ORDER BY s.sort_order, s.name`, id);

router.get('/requests', async (req, res) => {
  const status = req.query.status && dbm.REQUEST_STATUSES.includes(req.query.status) ? req.query.status : null;
  const rows = await db().all(`
    SELECT r.*, (SELECT COUNT(*) FROM request_services rs WHERE rs.request_id = r.id) AS services_count
    FROM requests r WHERE (? IS NULL OR r.status = ?)
    ORDER BY CASE r.status WHEN 'pendiente' THEN 0 ELSE 1 END, r.created_at DESC LIMIT ${LIST_LIMIT}`, status, status);
  const counts = Object.fromEntries((await db().all('SELECT status, COUNT(*) n FROM requests GROUP BY status')).map((r) => [r.status, r.n]));
  res.json({ requests: rows, counts, limit: LIST_LIMIT, limit_reached: rows.length >= LIST_LIMIT });
});

router.get('/requests/:id', async (req, res) => {
  const id = v.id(req.params.id, 'La solicitud');
  const r = await db().get('SELECT * FROM requests WHERE id = ?', id);
  if (!r) throw new v.HttpError(404, 'La solicitud no existe.');
  r.services = await requestServices(db(), id);
  const range = rangeFromDuration(r.event_date, r.start_time, r.duration_hours);
  r.end_time = range.endTime;
  r.blocking = await findBlockingConflicts(db(), range.startAt, range.endAt);
  r.tentative = await findTentativeOverlaps(db(), range.startAt, range.endAt);
  const digits = r.phone.replace(/\D/g, '').slice(-8);
  r.matching_clients = await db().all(`
    SELECT id, full_name, phone, email FROM clients
    WHERE ${phoneLib.digitsSql('phone')} LIKE ? OR full_name = ? COLLATE NOCASE LIMIT 5`,
  `%${digits}`, r.full_name);
  res.json({ request: r });
});

/**
 * Aprobar: crea (o reutiliza) el cliente y crea la reserva con el estado elegido.
 * Solo si el estado es "confirmada" la fecha queda bloqueada.
 */
router.post('/requests/:id/approve', allow('staff'), async (req, res) => {
  const id = v.id(req.params.id, 'La solicitud');
  const r = await db().get('SELECT * FROM requests WHERE id = ?', id);
  if (!r) throw new v.HttpError(404, 'La solicitud no existe.');
  if (r.status !== 'pendiente') throw new v.HttpError(409, 'La solicitud ya fue procesada.');
  const b = req.body || {};
  const range = rangeFromDuration(r.event_date, r.start_time, r.duration_hours);
  const reqServices = await requestServices(db(), id);
  const body = {
    client_id: b.client_id || null,
    new_client: b.client_id ? null : { full_name: r.full_name, phone: r.phone, email: r.email },
    event_type: b.event_type ?? r.event_type,
    event_date: b.event_date ?? r.event_date,
    start_time: b.start_time ?? r.start_time,
    end_time: b.end_time ?? range.endTime,
    guests: b.guests ?? r.guests,
    total_price: b.total_price ?? 0,
    status: b.status || 'presupuesto_enviado',
    notes: b.notes ?? (r.comments ? `Comentario del cliente: ${r.comments}` : null),
    services: b.services ?? reqServices.map((s) => ({ service_id: s.id, quantity: 1, unit_price: (s.price_cents || 0) / 100 })),
  };
  if (body.status === 'cancelada' || body.status === 'finalizada') throw v.bad('Elegí un estado válido para la nueva reserva.');
  const adminNotes = v.str(b.admin_notes, 'Las notas', { max: 1000 });
  const eventId = await db().transaction(async (tx) => {
    const newId = await ev.createEvent(tx, body, { requestId: id });
    const clientId = (await tx.get('SELECT client_id FROM events WHERE id = ?', newId)).client_id;
    await tx.run(`UPDATE requests SET status = 'aprobada', event_id = ?, client_id = ?, admin_notes = ?, updated_at = datetime('now') WHERE id = ?`,
      newId, clientId, adminNotes, id);
    return newId;
  });
  res.status(201).json({ event: await ev.getEvent(db(), eventId) });
});

router.post('/requests/:id/reject', allow('staff'), async (req, res) => {
  const id = v.id(req.params.id, 'La solicitud');
  const r = await db().get('SELECT status FROM requests WHERE id = ?', id);
  if (!r) throw new v.HttpError(404, 'La solicitud no existe.');
  if (r.status !== 'pendiente') throw new v.HttpError(409, 'La solicitud ya fue procesada.');
  await db().run(`UPDATE requests SET status = 'rechazada', admin_notes = ?, updated_at = datetime('now') WHERE id = ?`,
    v.str((req.body || {}).reason, 'El motivo', { max: 1000 }), id);
  res.json({ ok: true });
});

router.post('/requests/:id/reopen', allow('staff'), async (req, res) => {
  const id = v.id(req.params.id, 'La solicitud');
  const r = await db().get('SELECT status FROM requests WHERE id = ?', id);
  if (!r) throw new v.HttpError(404, 'La solicitud no existe.');
  if (r.status !== 'rechazada') throw new v.HttpError(409, 'Solo se pueden reabrir solicitudes rechazadas.');
  await db().run(`UPDATE requests SET status = 'pendiente', updated_at = datetime('now') WHERE id = ?`, id);
  res.json({ ok: true });
});

router.delete('/requests/:id', allow('owner'), async (req, res) => {
  const id = v.id(req.params.id, 'La solicitud');
  const r = await db().get('SELECT status FROM requests WHERE id = ?', id);
  if (!r) throw new v.HttpError(404, 'La solicitud no existe.');
  if (r.status === 'aprobada') throw new v.HttpError(409, 'La solicitud ya generó una reserva: no se puede eliminar.');
  await db().run('DELETE FROM requests WHERE id = ?', id);
  res.json({ ok: true });
});

/* ------------------------------ Pagos ------------------------------ */

router.post('/events/:id/payments', allow('staff'), async (req, res) => {
  const id = v.id(req.params.id, 'La reserva');
  await ev.addPayment(db(), id, req.body || {}, req.user.id);
  res.status(201).json({ event: await ev.getEvent(db(), id) });
});

router.put('/payments/:id', allow('staff'), async (req, res) => {
  const eventId = await ev.updatePayment(db(), v.id(req.params.id, 'El pago'), req.body || {});
  res.json({ event: await ev.getEvent(db(), eventId) });
});

router.delete('/payments/:id', allow('owner'), async (req, res) => {
  const eventId = await ev.deletePayment(db(), v.id(req.params.id, 'El pago'));
  res.json({ event: await ev.getEvent(db(), eventId) });
});

function periodParams(q) {
  const t = today();
  const from = q.from ? v.date(q.from, 'Desde') : `${t.slice(0, 4)}-01-01`;
  const to = q.to ? v.date(q.to, 'Hasta') : t;
  if (to < from) throw v.bad('La fecha "hasta" debe ser posterior a "desde".');
  return { from, to };
}

router.get('/payments', async (req, res) => {
  const { from, to } = periodParams(req.query);
  const method = dbm.PAYMENT_METHODS.includes(req.query.method) ? req.query.method : null;
  const rows = await db().all(`
    SELECT p.*, e.event_type, e.event_date, c.full_name AS client_name
    FROM payments p JOIN events e ON e.id = p.event_id JOIN clients c ON c.id = e.client_id
    WHERE p.payment_date BETWEEN ? AND ? AND (? IS NULL OR p.method = ?)
    ORDER BY p.payment_date DESC, p.id DESC LIMIT ${PAYMENTS_LIMIT}`, from, to, method, method);
  res.json({ payments: rows, from, to, limit: PAYMENTS_LIMIT, limit_reached: rows.length >= PAYMENTS_LIMIT });
});

/** Resumen financiero del período + estado general de cobranzas. */
router.get('/finance/summary', async (req, res) => {
  const { from, to } = periodParams(req.query);
  const d = db();
  // Ingresos efectivamente cobrados en el período (por fecha de pago)
  const collected = await d.get('SELECT COALESCE(SUM(amount_cents),0) s, COUNT(*) n FROM payments WHERE payment_date BETWEEN ? AND ?', from, to);
  const byMethod = await d.all('SELECT method, COALESCE(SUM(amount_cents),0) s FROM payments WHERE payment_date BETWEEN ? AND ? GROUP BY method', from, to);
  const byMonth = await d.all(`SELECT substr(payment_date,1,7) month, COALESCE(SUM(amount_cents),0) s FROM payments
    WHERE payment_date BETWEEN ? AND ? GROUP BY month ORDER BY month`, from, to);
  // Eventos del período (por fecha del evento), sin cancelados
  const budget = await d.get(`SELECT COALESCE(SUM(e.total_price_cents),0) total,
      COALESCE(SUM(${PAID}),0) paid, COUNT(*) n
    FROM events e WHERE e.status <> 'cancelada' AND e.event_date BETWEEN ? AND ?`, from, to);
  // Saldo pendiente global (todas las reservas activas)
  const pending = (await d.get(`SELECT COALESCE(SUM(e.total_price_cents - ${PAID}),0) s
    FROM events e WHERE e.status NOT IN ('cancelada')`)).s;
  const debtors = withBalance(await d.all(`${EVENT_LIST_SQL} WHERE e.status NOT IN ('cancelada') ORDER BY e.start_at`))
    .filter((r) => r.balance_cents > 0);
  res.json({
    from, to,
    collected_cents: collected.s, payments_count: collected.n,
    by_method: byMethod, by_month: byMonth,
    period_budget_cents: budget.total, period_paid_cents: budget.paid, period_pending_cents: budget.total - budget.paid, period_events: budget.n,
    pending_total_cents: pending,
    debtors,
  });
});

/* ------------------------------ Dashboard ------------------------------ */

router.get('/dashboard', async (req, res) => {
  const d = db();
  const t = today();
  const month = t.slice(0, 7);
  const { first, last } = monthBounds(month);
  const count = async (sql, ...p) => (await d.get(sql, ...p)).n;

  const upcoming = withBalance(await d.all(`${EVENT_LIST_SQL}
    WHERE e.event_date >= ? AND e.status IN ('solicitud_pendiente','presupuesto_enviado','sena_pendiente','confirmada')
    ORDER BY e.start_at LIMIT 8`, t));

  // Últimos 6 meses: ingresos cobrados y eventos realizados/confirmados
  const months = [];
  let [y, m] = month.split('-').map(Number);
  for (let i = 0; i < 6; i++) {
    months.unshift(`${y}-${String(m).padStart(2, '0')}`);
    m -= 1; if (m === 0) { m = 12; y -= 1; }
  }
  const income = Object.fromEntries((await d.all(`SELECT substr(payment_date,1,7) mo, SUM(amount_cents) s FROM payments
    WHERE payment_date >= ? GROUP BY mo`, `${months[0]}-01`)).map((r) => [r.mo, r.s]));
  const evCount = Object.fromEntries((await d.all(`SELECT substr(event_date,1,7) mo, COUNT(*) n FROM events
    WHERE event_date >= ? AND status IN ('confirmada','finalizada') GROUP BY mo`, `${months[0]}-01`)).map((r) => [r.mo, r.n]));

  const stats = {
    upcoming_events: await count(`SELECT COUNT(*) n FROM events WHERE event_date >= ? AND status IN ('solicitud_pendiente','presupuesto_enviado','sena_pendiente','confirmada')`, t),
    confirmed_upcoming: await count(`SELECT COUNT(*) n FROM events WHERE event_date >= ? AND status = 'confirmada'`, t),
    pending_requests: await count(`SELECT COUNT(*) n FROM requests WHERE status = 'pendiente'`),
    in_progress: await count(`SELECT COUNT(*) n FROM events WHERE status IN ('solicitud_pendiente','presupuesto_enviado','sena_pendiente') AND event_date >= ?`, t),
    income_month_cents: (await d.get('SELECT COALESCE(SUM(amount_cents),0) n FROM payments WHERE payment_date BETWEEN ? AND ?', first, last)).n,
    income_total_cents: (await d.get('SELECT COALESCE(SUM(amount_cents),0) n FROM payments')).n,
    pending_balance_cents: (await d.get(`SELECT COALESCE(SUM(e.total_price_cents - ${PAID}),0) n FROM events e WHERE e.status <> 'cancelada'`)).n,
    events_this_month: await count(`SELECT COUNT(*) n FROM events WHERE event_date BETWEEN ? AND ? AND status IN ('confirmada','finalizada')`, first, last),
  };
  const toFinalize = withBalance(await d.all(`${EVENT_LIST_SQL} WHERE e.status = 'confirmada' AND e.end_at < ? ORDER BY e.start_at LIMIT 10`, `${t} 00:00`));

  res.json({
    today: t,
    stats,
    upcoming,
    to_finalize: toFinalize,
    monthly: months.map((mo) => ({ month: mo, income_cents: income[mo] || 0, events: evCount[mo] || 0 })),
  });
});

module.exports = router;
