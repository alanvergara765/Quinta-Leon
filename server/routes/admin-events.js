'use strict';
/** Panel: reservas, calendario, solicitudes, pagos y finanzas. Requiere sesión (ver app.js). */
const express = require('express');
const dbm = require('../db');
const v = require('../lib/validate');
const ev = require('../lib/events');
const { today, addDays, rangeFromDuration, monthBounds } = require('../lib/time');
const { findBlockingConflicts, findTentativeOverlaps } = require('../lib/availability');

const router = express.Router();
const db = () => dbm.get();

/* ------------------------------ Reservas ------------------------------ */

const EVENT_LIST_SQL = `
  SELECT e.id, e.event_type, e.event_date, e.start_time, e.end_time, e.start_at, e.end_at, e.guests, e.status,
         e.total_price_cents, e.client_id, c.full_name AS client_name, c.phone AS client_phone,
         COALESCE((SELECT SUM(amount_cents) FROM payments p WHERE p.event_id = e.id), 0) AS paid_cents
  FROM events e JOIN clients c ON c.id = e.client_id`;

const withBalance = (rows) => rows.map((r) => ({ ...r, balance_cents: r.total_price_cents - r.paid_cents }));

router.get('/events', (req, res) => {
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
    const q = `%${String(req.query.q).trim().slice(0, 60)}%`;
    where.push('(c.full_name LIKE ? OR c.phone LIKE ? OR e.event_type LIKE ?)');
    params.push(q, q, q);
  }
  if (req.query.balance === 'pending') where.push("e.status NOT IN ('cancelada') AND e.total_price_cents > COALESCE((SELECT SUM(amount_cents) FROM payments p WHERE p.event_id = e.id), 0)");
  const order = req.query.when === 'past' ? 'e.start_at DESC' : 'e.start_at ASC';
  const rows = db().prepare(`${EVENT_LIST_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order} LIMIT 500`).all(...params);
  res.json({ events: withBalance(rows) });
});

router.get('/events/:id', (req, res) => {
  const id = v.id(req.params.id, 'La reserva');
  const event = ev.getEvent(db(), id);
  event.tentative_overlaps = event.status === 'cancelada' ? [] : findTentativeOverlaps(db(), event.start_at, event.end_at, id);
  event.request = event.request_id ? db().prepare('SELECT id, created_at, comments FROM requests WHERE id = ?').get(event.request_id) : null;
  res.json({ event });
});

router.post('/events', (req, res) => {
  const id = ev.createEvent(db(), req.body || {});
  res.status(201).json({ event: ev.getEvent(db(), id) });
});

router.put('/events/:id', (req, res) => {
  const id = v.id(req.params.id, 'La reserva');
  ev.updateEvent(db(), id, req.body || {});
  res.json({ event: ev.getEvent(db(), id) });
});

router.post('/events/:id/status', (req, res) => {
  const id = v.id(req.params.id, 'La reserva');
  ev.changeStatus(db(), id, req.body || {});
  res.json({ event: ev.getEvent(db(), id) });
});

router.delete('/events/:id', (req, res) => {
  ev.deleteEvent(db(), v.id(req.params.id, 'La reserva'));
  res.json({ ok: true });
});

/** Verifica disponibilidad antes de guardar (lo usa el formulario del panel). */
router.get('/availability/check', (req, res) => {
  const date = v.date(req.query.date);
  const start = v.time(req.query.start, 'La hora de inicio');
  const end = v.time(req.query.end, 'La hora de finalización');
  const exclude = req.query.exclude ? Number(req.query.exclude) : null;
  const { eventRange } = require('../lib/time');
  const r = eventRange(date, start, end);
  res.json({
    blocking: findBlockingConflicts(db(), r.startAt, r.endAt, exclude),
    tentative: findTentativeOverlaps(db(), r.startAt, r.endAt, exclude),
  });
});

/* ------------------------------ Calendario ------------------------------ */

router.get('/calendar', (req, res) => {
  const from = v.date(req.query.from, 'Desde');
  const to = v.date(req.query.to, 'Hasta');
  if (to < from || addDays(from, 62) < to) throw v.bad('Rango de fechas inválido.');
  const includeCancelled = req.query.cancelled === '1';
  const events = db().prepare(`${EVENT_LIST_SQL}
    WHERE e.event_date BETWEEN ? AND ? ${includeCancelled ? '' : "AND e.status <> 'cancelada'"}
    ORDER BY e.start_at`).all(from, to);
  const requests = db().prepare(`
    SELECT id, full_name, event_type, event_date, start_time, duration_hours, guests
    FROM requests WHERE status = 'pendiente' AND event_date BETWEEN ? AND ? ORDER BY event_date, start_time`).all(from, to);
  res.json({ events: withBalance(events), requests, today: today() });
});

/* ------------------------------ Solicitudes ------------------------------ */

function requestServices(id) {
  return db().prepare(`SELECT s.id, s.name, s.price_cents, s.price_unit, s.active FROM request_services rs
    JOIN services s ON s.id = rs.service_id WHERE rs.request_id = ? ORDER BY s.sort_order, s.name`).all(id);
}

router.get('/requests', (req, res) => {
  const status = req.query.status && dbm.REQUEST_STATUSES.includes(req.query.status) ? req.query.status : null;
  const rows = db().prepare(`
    SELECT r.*, (SELECT COUNT(*) FROM request_services rs WHERE rs.request_id = r.id) AS services_count
    FROM requests r WHERE (? IS NULL OR r.status = ?)
    ORDER BY CASE r.status WHEN 'pendiente' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 500`).all(status, status);
  const counts = Object.fromEntries(db().prepare('SELECT status, COUNT(*) n FROM requests GROUP BY status').all().map((r) => [r.status, r.n]));
  res.json({ requests: rows, counts });
});

router.get('/requests/:id', (req, res) => {
  const id = v.id(req.params.id, 'La solicitud');
  const r = db().prepare('SELECT * FROM requests WHERE id = ?').get(id);
  if (!r) throw new v.HttpError(404, 'La solicitud no existe.');
  r.services = requestServices(id);
  const range = rangeFromDuration(r.event_date, r.start_time, r.duration_hours);
  r.end_time = range.endTime;
  r.blocking = findBlockingConflicts(db(), range.startAt, range.endAt);
  r.tentative = findTentativeOverlaps(db(), range.startAt, range.endAt);
  const digits = r.phone.replace(/\D/g, '').slice(-8);
  r.matching_clients = db().prepare(`
    SELECT id, full_name, phone, email FROM clients
    WHERE replace(replace(replace(replace(phone,' ',''),'-',''),'(',''),')','') LIKE ? OR full_name = ? COLLATE NOCASE LIMIT 5`)
    .all(`%${digits}`, r.full_name);
  res.json({ request: r });
});

/**
 * Aprobar: crea (o reutiliza) el cliente y crea la reserva con el estado elegido.
 * Solo si el estado es "confirmada" la fecha queda bloqueada.
 */
router.post('/requests/:id/approve', (req, res) => {
  const id = v.id(req.params.id, 'La solicitud');
  const r = db().prepare('SELECT * FROM requests WHERE id = ?').get(id);
  if (!r) throw new v.HttpError(404, 'La solicitud no existe.');
  if (r.status !== 'pendiente') throw new v.HttpError(409, 'La solicitud ya fue procesada.');
  const b = req.body || {};
  const range = rangeFromDuration(r.event_date, r.start_time, r.duration_hours);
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
    services: b.services ?? requestServices(id).map((s) => ({ service_id: s.id, quantity: 1, unit_price: (s.price_cents || 0) / 100 })),
  };
  if (body.status === 'cancelada' || body.status === 'finalizada') throw v.bad('Elegí un estado válido para la nueva reserva.');
  const eventId = db().transaction(() => {
    const newId = ev.createEvent(db(), body, { requestId: id });
    const clientId = db().prepare('SELECT client_id FROM events WHERE id = ?').get(newId).client_id;
    db().prepare(`UPDATE requests SET status = 'aprobada', event_id = ?, client_id = ?, admin_notes = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(newId, clientId, v.str(b.admin_notes, 'Las notas', { max: 1000 }), id);
    return newId;
  })();
  res.status(201).json({ event: ev.getEvent(db(), eventId) });
});

router.post('/requests/:id/reject', (req, res) => {
  const id = v.id(req.params.id, 'La solicitud');
  const r = db().prepare('SELECT status FROM requests WHERE id = ?').get(id);
  if (!r) throw new v.HttpError(404, 'La solicitud no existe.');
  if (r.status !== 'pendiente') throw new v.HttpError(409, 'La solicitud ya fue procesada.');
  db().prepare(`UPDATE requests SET status = 'rechazada', admin_notes = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(v.str((req.body || {}).reason, 'El motivo', { max: 1000 }), id);
  res.json({ ok: true });
});

router.post('/requests/:id/reopen', (req, res) => {
  const id = v.id(req.params.id, 'La solicitud');
  const r = db().prepare('SELECT status FROM requests WHERE id = ?').get(id);
  if (!r) throw new v.HttpError(404, 'La solicitud no existe.');
  if (r.status !== 'rechazada') throw new v.HttpError(409, 'Solo se pueden reabrir solicitudes rechazadas.');
  db().prepare(`UPDATE requests SET status = 'pendiente', updated_at = datetime('now') WHERE id = ?`).run(id);
  res.json({ ok: true });
});

router.delete('/requests/:id', (req, res) => {
  const id = v.id(req.params.id, 'La solicitud');
  const r = db().prepare('SELECT status FROM requests WHERE id = ?').get(id);
  if (!r) throw new v.HttpError(404, 'La solicitud no existe.');
  if (r.status === 'aprobada') throw new v.HttpError(409, 'La solicitud ya generó una reserva: no se puede eliminar.');
  db().prepare('DELETE FROM requests WHERE id = ?').run(id);
  res.json({ ok: true });
});

/* ------------------------------ Pagos ------------------------------ */

router.post('/events/:id/payments', (req, res) => {
  const id = v.id(req.params.id, 'La reserva');
  ev.addPayment(db(), id, req.body || {}, req.user.id);
  res.status(201).json({ event: ev.getEvent(db(), id) });
});

router.put('/payments/:id', (req, res) => {
  const eventId = ev.updatePayment(db(), v.id(req.params.id, 'El pago'), req.body || {});
  res.json({ event: ev.getEvent(db(), eventId) });
});

router.delete('/payments/:id', (req, res) => {
  const eventId = ev.deletePayment(db(), v.id(req.params.id, 'El pago'));
  res.json({ event: ev.getEvent(db(), eventId) });
});

function periodParams(q) {
  const t = today();
  const from = q.from ? v.date(q.from, 'Desde') : `${t.slice(0, 4)}-01-01`;
  const to = q.to ? v.date(q.to, 'Hasta') : t;
  if (to < from) throw v.bad('La fecha "hasta" debe ser posterior a "desde".');
  return { from, to };
}

router.get('/payments', (req, res) => {
  const { from, to } = periodParams(req.query);
  const method = dbm.PAYMENT_METHODS.includes(req.query.method) ? req.query.method : null;
  const rows = db().prepare(`
    SELECT p.*, e.event_type, e.event_date, c.full_name AS client_name
    FROM payments p JOIN events e ON e.id = p.event_id JOIN clients c ON c.id = e.client_id
    WHERE p.payment_date BETWEEN ? AND ? AND (? IS NULL OR p.method = ?)
    ORDER BY p.payment_date DESC, p.id DESC LIMIT 1000`).all(from, to, method, method);
  res.json({ payments: rows, from, to });
});

/** Resumen financiero del período + estado general de cobranzas. */
router.get('/finance/summary', (req, res) => {
  const { from, to } = periodParams(req.query);
  const d = db();
  // Ingresos efectivamente cobrados en el período (por fecha de pago)
  const collected = d.prepare('SELECT COALESCE(SUM(amount_cents),0) s, COUNT(*) n FROM payments WHERE payment_date BETWEEN ? AND ?').get(from, to);
  const byMethod = d.prepare('SELECT method, COALESCE(SUM(amount_cents),0) s FROM payments WHERE payment_date BETWEEN ? AND ? GROUP BY method').all(from, to);
  const byMonth = d.prepare(`SELECT substr(payment_date,1,7) month, COALESCE(SUM(amount_cents),0) s FROM payments
    WHERE payment_date BETWEEN ? AND ? GROUP BY month ORDER BY month`).all(from, to);
  // Eventos del período (por fecha del evento), sin cancelados
  const budget = d.prepare(`SELECT COALESCE(SUM(e.total_price_cents),0) total,
      COALESCE(SUM((SELECT COALESCE(SUM(amount_cents),0) FROM payments p WHERE p.event_id = e.id)),0) paid, COUNT(*) n
    FROM events e WHERE e.status <> 'cancelada' AND e.event_date BETWEEN ? AND ?`).get(from, to);
  // Saldo pendiente global (todas las reservas activas)
  const pending = d.prepare(`SELECT COALESCE(SUM(e.total_price_cents - (SELECT COALESCE(SUM(amount_cents),0) FROM payments p WHERE p.event_id = e.id)),0) s
    FROM events e WHERE e.status NOT IN ('cancelada')`).get().s;
  const debtors = withBalance(d.prepare(`${EVENT_LIST_SQL} WHERE e.status NOT IN ('cancelada') ORDER BY e.start_at`).all())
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

router.get('/dashboard', (req, res) => {
  const d = db();
  const t = today();
  const month = t.slice(0, 7);
  const { first, last } = monthBounds(month);
  const count = (sql, ...p) => d.prepare(sql).get(...p).n;

  const upcoming = withBalance(d.prepare(`${EVENT_LIST_SQL}
    WHERE e.event_date >= ? AND e.status IN ('solicitud_pendiente','presupuesto_enviado','sena_pendiente','confirmada')
    ORDER BY e.start_at LIMIT 8`).all(t));

  // Últimos 6 meses: ingresos cobrados y eventos realizados/confirmados
  const months = [];
  let [y, m] = month.split('-').map(Number);
  for (let i = 0; i < 6; i++) {
    months.unshift(`${y}-${String(m).padStart(2, '0')}`);
    m -= 1; if (m === 0) { m = 12; y -= 1; }
  }
  const income = Object.fromEntries(d.prepare(`SELECT substr(payment_date,1,7) mo, SUM(amount_cents) s FROM payments
    WHERE payment_date >= ? GROUP BY mo`).all(`${months[0]}-01`).map((r) => [r.mo, r.s]));
  const evCount = Object.fromEntries(d.prepare(`SELECT substr(event_date,1,7) mo, COUNT(*) n FROM events
    WHERE event_date >= ? AND status IN ('confirmada','finalizada') GROUP BY mo`).all(`${months[0]}-01`).map((r) => [r.mo, r.n]));

  res.json({
    today: t,
    stats: {
      upcoming_events: count(`SELECT COUNT(*) n FROM events WHERE event_date >= ? AND status IN ('solicitud_pendiente','presupuesto_enviado','sena_pendiente','confirmada')`, t),
      confirmed_upcoming: count(`SELECT COUNT(*) n FROM events WHERE event_date >= ? AND status = 'confirmada'`, t),
      pending_requests: count(`SELECT COUNT(*) n FROM requests WHERE status = 'pendiente'`),
      in_progress: count(`SELECT COUNT(*) n FROM events WHERE status IN ('solicitud_pendiente','presupuesto_enviado','sena_pendiente') AND event_date >= ?`, t),
      income_month_cents: d.prepare('SELECT COALESCE(SUM(amount_cents),0) n FROM payments WHERE payment_date BETWEEN ? AND ?').get(first, last).n,
      income_total_cents: d.prepare('SELECT COALESCE(SUM(amount_cents),0) n FROM payments').get().n,
      pending_balance_cents: d.prepare(`SELECT COALESCE(SUM(e.total_price_cents - (SELECT COALESCE(SUM(amount_cents),0) FROM payments p WHERE p.event_id = e.id)),0) n
        FROM events e WHERE e.status <> 'cancelada'`).get().n,
      events_this_month: count(`SELECT COUNT(*) n FROM events WHERE event_date BETWEEN ? AND ? AND status IN ('confirmada','finalizada')`, first, last),
    },
    upcoming,
    to_finalize: withBalance(d.prepare(`${EVENT_LIST_SQL} WHERE e.status = 'confirmada' AND e.end_at < ? ORDER BY e.start_at LIMIT 10`)
      .all(`${t} 00:00`)),
    monthly: months.map((mo) => ({ month: mo, income_cents: income[mo] || 0, events: evCount[mo] || 0 })),
  });
});

module.exports = router;
