'use strict';
/**
 * Lógica de negocio de eventos (reservas) y pagos.
 * Todas las escrituras se hacen dentro de transacciones.
 */
const dbm = require('../db');
const v = require('./validate');
const { HttpError } = v;
const { eventRange, today } = require('./time');
const { findBlockingConflicts, findTentativeOverlaps } = require('./availability');

const STATUS_LABELS = {
  solicitud_pendiente: 'Solicitud pendiente',
  presupuesto_enviado: 'Presupuesto enviado',
  sena_pendiente: 'Seña pendiente',
  confirmada: 'Confirmada',
  cancelada: 'Cancelada',
  finalizada: 'Finalizada',
};

/** Totales financieros de un evento. */
async function financials(db, eventId) {
  const ev = await db.get('SELECT total_price_cents, status FROM events WHERE id = ?', eventId);
  const paid = (await db.get('SELECT COALESCE(SUM(amount_cents),0) AS s FROM payments WHERE event_id = ?', eventId)).s;
  return {
    total_cents: ev.total_price_cents,
    paid_cents: paid,
    balance_cents: ev.total_price_cents - paid,
  };
}

async function getEvent(db, id) {
  const ev = await db.get(`
    SELECT e.*, c.full_name AS client_name, c.phone AS client_phone, c.email AS client_email
    FROM events e JOIN clients c ON c.id = e.client_id WHERE e.id = ?`, id);
  if (!ev) throw new HttpError(404, 'La reserva no existe.');
  ev.services = await db.all(`
    SELECT es.service_id, es.quantity, es.unit_price_cents, s.name, s.active, s.is_demo, s.price_unit
    FROM event_services es JOIN services s ON s.id = es.service_id
    WHERE es.event_id = ? ORDER BY s.sort_order, s.name`, id);
  ev.payments = await db.all(`
    SELECT p.*, u.full_name AS created_by_name FROM payments p
    LEFT JOIN users u ON u.id = p.created_by
    WHERE p.event_id = ? ORDER BY p.payment_date, p.id`, id);
  Object.assign(ev, await financials(db, id));
  ev.status_label = STATUS_LABELS[ev.status];
  return ev;
}

/** Valida y normaliza los datos de un evento recibidos del panel. */
function parseEventInput(body, { partialStatus } = {}) {
  const data = {
    event_type: v.str(body.event_type, 'El tipo de evento', { required: true, max: 60, field: 'event_type' }),
    event_date: v.date(body.event_date, 'La fecha', { field: 'event_date' }),
    start_time: v.time(body.start_time, 'La hora de inicio', { field: 'start_time' }),
    end_time: v.time(body.end_time, 'La hora de finalización', { field: 'end_time' }),
    guests: v.int(body.guests, 'La cantidad de invitados', { min: 1, max: 5000, field: 'guests' }),
    total_price_cents: v.money(body.total_price, 'El precio total', { field: 'total_price' }),
    notes: v.str(body.notes, 'Las observaciones', { max: 2000 }),
    status: partialStatus || v.oneOf(body.status, dbm.EVENT_STATUSES, 'El estado', { field: 'status' }),
  };
  if (data.start_time === data.end_time) throw v.bad('La hora de inicio y la de finalización no pueden ser iguales.', 'end_time');
  const r = eventRange(data.event_date, data.start_time, data.end_time);
  data.start_at = r.startAt;
  data.end_at = r.endAt;
  const hours = (new Date(r.endAt.replace(' ', 'T') + 'Z') - new Date(r.startAt.replace(' ', 'T') + 'Z')) / 3.6e6;
  if (hours > 24) throw v.bad('Un evento no puede durar más de 24 horas.', 'end_time');

  data.services = [];
  if (body.services !== undefined) {
    if (!Array.isArray(body.services)) throw v.bad('La lista de servicios no es válida.');
    const seen = new Set();
    for (const s of body.services) {
      const serviceId = v.int(s && s.service_id, 'El servicio', { min: 1 });
      if (seen.has(serviceId)) continue;
      seen.add(serviceId);
      data.services.push({
        service_id: serviceId,
        quantity: v.int(s.quantity ?? 1, 'La cantidad del servicio', { min: 1, max: 10000 }),
        unit_price_cents: v.money(s.unit_price ?? 0, 'El precio del servicio'),
      });
    }
  }
  return data;
}

/** Valida las reglas de disponibilidad para un estado dado. Lanza 409 si hay conflicto. */
async function assertAvailability(db, { status, start_at, end_at }, excludeId = null) {
  if (status === 'cancelada') return;
  const conflicts = await findBlockingConflicts(db, start_at, end_at, excludeId);
  if (conflicts.length) {
    const c = conflicts[0];
    throw new HttpError(409,
      `El horario se superpone con una reserva confirmada (${c.event_type} de ${c.client_name}, ${c.event_date} ${c.start_time}–${c.end_time}). No se pueden confirmar dos eventos en el mismo horario.`,
      { conflicts });
  }
}

function assertStatusRules(status, eventDate, startAt) {
  if (status === 'finalizada') {
    const t = today();
    if (eventDate > t) throw v.bad('No se puede marcar como finalizado un evento que todavía no ocurrió.');
  }
  return startAt;
}

async function saveServices(db, eventId, services) {
  await db.run('DELETE FROM event_services WHERE event_id = ?', eventId);
  for (const s of services) {
    const exists = await db.get('SELECT id FROM services WHERE id = ?', s.service_id);
    if (!exists) throw v.bad('Uno de los servicios seleccionados no existe.');
    await db.run('INSERT INTO event_services (event_id, service_id, quantity, unit_price_cents) VALUES (?, ?, ?, ?)',
      eventId, s.service_id, s.quantity, s.unit_price_cents);
  }
}

/** Crea un cliente nuevo o valida uno existente. */
async function resolveClient(db, body) {
  if (body.client_id) {
    const id = v.int(body.client_id, 'El cliente', { min: 1 });
    if (!await db.get('SELECT id FROM clients WHERE id = ?', id)) throw v.bad('El cliente seleccionado no existe.', 'client_id');
    return id;
  }
  if (body.new_client) {
    const c = parseClientInput(body.new_client);
    return (await db.run('INSERT INTO clients (full_name, phone, email, dni, address, notes) VALUES (?, ?, ?, ?, ?, ?)',
      c.full_name, c.phone, c.email, c.dni, c.address, c.notes)).lastInsertRowid;
  }
  throw v.bad('Seleccioná un cliente o cargá uno nuevo.', 'client_id');
}

function parseClientInput(body) {
  return {
    full_name: v.str(body.full_name, 'El nombre y apellido', { required: true, min: 3, max: 120, field: 'full_name' }),
    phone: v.phone(body.phone, 'El teléfono', { required: true, field: 'phone' }),
    email: v.email(body.email, 'El correo electrónico', { field: 'email' }),
    dni: v.str(body.dni, 'El DNI / CUIT', { max: 20 }),
    address: v.str(body.address, 'La dirección', { max: 200 }),
    notes: v.str(body.notes, 'Las notas', { max: 2000 }),
  };
}

async function createEvent(db, body, { requestId = null } = {}) {
  const data = parseEventInput(body);
  return db.transaction(async (tx) => {
    const clientId = await resolveClient(tx, body);
    assertStatusRules(data.status, data.event_date);
    await assertAvailability(tx, data);
    const info = await tx.run(`
      INSERT INTO events (client_id, request_id, event_type, event_date, start_time, end_time, start_at, end_at,
                          guests, total_price_cents, status, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    clientId, requestId, data.event_type, data.event_date, data.start_time, data.end_time, data.start_at, data.end_at,
    data.guests, data.total_price_cents, data.status, data.notes);
    await saveServices(tx, info.lastInsertRowid, data.services);
    return info.lastInsertRowid;
  });
}

async function updateEvent(db, id, body) {
  const current = await db.get('SELECT * FROM events WHERE id = ?', id);
  if (!current) throw new HttpError(404, 'La reserva no existe.');
  const data = parseEventInput(body);
  return db.transaction(async (tx) => {
    const clientId = body.client_id || body.new_client ? await resolveClient(tx, body) : current.client_id;
    assertStatusRules(data.status, data.event_date);
    await assertAvailability(tx, data, id);
    const paid = (await financials(tx, id)).paid_cents;
    if (data.total_price_cents < paid) {
      throw v.bad(`El precio total no puede ser menor a lo ya cobrado (${(paid / 100).toLocaleString('es-AR')}). Registrá primero un ajuste/devolución.`, 'total_price');
    }
    await tx.run(`
      UPDATE events SET client_id = ?, event_type = ?, event_date = ?, start_time = ?, end_time = ?, start_at = ?, end_at = ?,
        guests = ?, total_price_cents = ?, status = ?, notes = ?,
        cancel_reason = CASE WHEN ? = 'cancelada' THEN cancel_reason ELSE NULL END,
        updated_at = datetime('now')
      WHERE id = ?`,
    clientId, data.event_type, data.event_date, data.start_time, data.end_time, data.start_at, data.end_at,
    data.guests, data.total_price_cents, data.status, data.notes, data.status, id);
    if (body.services !== undefined) await saveServices(tx, id, data.services);
    return id;
  });
}

async function changeStatus(db, id, body) {
  const current = await db.get('SELECT * FROM events WHERE id = ?', id);
  if (!current) throw new HttpError(404, 'La reserva no existe.');
  const status = v.oneOf(body.status, dbm.EVENT_STATUSES, 'El estado');
  const reason = v.str(body.reason, 'El motivo', { max: 500 });
  if (current.status === status) return id;
  if (current.status === 'finalizada' && status !== 'finalizada') {
    // Permitido solo para corregir errores de carga
    if (!body.force) throw new HttpError(409, 'El evento ya está finalizado. Confirmá la corrección para cambiar su estado.', { needsForce: true });
  }
  await db.transaction(async (tx) => {
    assertStatusRules(status, current.event_date);
    await assertAvailability(tx, { status, start_at: current.start_at, end_at: current.end_at }, id);
    await tx.run(`UPDATE events SET status = ?, cancel_reason = ?, updated_at = datetime('now') WHERE id = ?`,
      status, status === 'cancelada' ? reason : null, id);
  });
  return id;
}

async function deleteEvent(db, id) {
  const ev = await db.get('SELECT id FROM events WHERE id = ?', id);
  if (!ev) throw new HttpError(404, 'La reserva no existe.');
  const n = (await db.get('SELECT COUNT(*) AS n FROM payments WHERE event_id = ?', id)).n;
  if (n > 0) throw new HttpError(409, 'La reserva tiene pagos registrados: no se puede eliminar. Podés cancelarla para conservar el historial.');
  await db.transaction(async (tx) => {
    await tx.run("UPDATE requests SET event_id = NULL, status = 'pendiente', updated_at = datetime('now') WHERE event_id = ?", id);
    await tx.run('DELETE FROM events WHERE id = ?', id);
  });
}

/* ------------------------------- Pagos -------------------------------- */

function parsePaymentInput(body) {
  const kind = v.oneOf(body.kind, dbm.PAYMENT_KINDS, 'El tipo de pago', { field: 'kind' });
  const isAdjustment = kind === 'ajuste';
  const data = {
    kind,
    amount_cents: v.money(body.amount, 'El importe', { allowNegative: isAdjustment, allowZero: false, field: 'amount' }),
    payment_date: v.date(body.payment_date, 'La fecha del pago', { field: 'payment_date' }),
    method: v.oneOf(body.method, dbm.PAYMENT_METHODS, 'El método de pago', { field: 'method' }),
    description: v.str(body.description, 'La descripción', { max: 500, required: isAdjustment, field: 'description' }),
  };
  if (data.payment_date > today()) throw v.bad('La fecha del pago no puede ser futura.', 'payment_date');
  return data;
}

/**
 * Reglas:
 *  - Importes positivos y que no superen el saldo pendiente.
 *  - Los "ajustes" (devoluciones o correcciones autorizadas) pueden ser negativos,
 *    requieren descripción y nunca dejan el total cobrado por debajo de 0 ni por encima del precio.
 *  - En reservas canceladas solo se admiten ajustes.
 */
async function assertPaymentFits(db, eventId, data, excludePaymentId = null) {
  const ev = await db.get('SELECT total_price_cents, status FROM events WHERE id = ?', eventId);
  if (!ev) throw new HttpError(404, 'La reserva no existe.');
  if (ev.status === 'cancelada' && data.kind !== 'ajuste') {
    throw v.bad('La reserva está cancelada: solo se pueden registrar ajustes o devoluciones.', 'kind');
  }
  const paid = (await db.get('SELECT COALESCE(SUM(amount_cents),0) AS s FROM payments WHERE event_id = ? AND (? IS NULL OR id <> ?)',
    eventId, excludePaymentId, excludePaymentId)).s;
  const balance = ev.total_price_cents - paid;
  const fmt = (c) => (c / 100).toLocaleString('es-AR', { style: 'currency', currency: 'ARS' });
  if (data.amount_cents > 0 && data.amount_cents > balance) {
    throw v.bad(`El pago (${fmt(data.amount_cents)}) supera el saldo pendiente (${fmt(balance)}).`, 'amount');
  }
  if (paid + data.amount_cents < 0) {
    throw v.bad(`El ajuste deja el total cobrado en negativo. Cobrado actual: ${fmt(paid)}.`, 'amount');
  }
}

async function addPayment(db, eventId, body, userId) {
  const data = parsePaymentInput(body);
  return db.transaction(async (tx) => {
    await assertPaymentFits(tx, eventId, data);
    return (await tx.run(`
      INSERT INTO payments (event_id, amount_cents, payment_date, method, kind, description, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)`, eventId, data.amount_cents, data.payment_date, data.method, data.kind, data.description, userId)).lastInsertRowid;
  });
}

async function updatePayment(db, paymentId, body) {
  const p = await db.get('SELECT * FROM payments WHERE id = ?', paymentId);
  if (!p) throw new HttpError(404, 'El pago no existe.');
  const data = parsePaymentInput(body);
  await db.transaction(async (tx) => {
    await assertPaymentFits(tx, p.event_id, data, paymentId);
    await tx.run('UPDATE payments SET amount_cents = ?, payment_date = ?, method = ?, kind = ?, description = ? WHERE id = ?',
      data.amount_cents, data.payment_date, data.method, data.kind, data.description, paymentId);
  });
  return p.event_id;
}

async function deletePayment(db, paymentId) {
  const p = await db.get('SELECT * FROM payments WHERE id = ?', paymentId);
  if (!p) throw new HttpError(404, 'El pago no existe.');
  await db.transaction(async (tx) => {
    const f = await financials(tx, p.event_id);
    const after = f.paid_cents - p.amount_cents;
    if (after < 0) throw v.bad('No se puede eliminar: el total cobrado quedaría negativo. Eliminá primero el ajuste.');
    if (after > f.total_cents) throw v.bad('No se puede eliminar: el total cobrado superaría el precio del evento.');
    await tx.run('DELETE FROM payments WHERE id = ?', paymentId);
  });
  return p.event_id;
}

module.exports = {
  STATUS_LABELS, financials, getEvent, parseEventInput, parseClientInput, createEvent, updateEvent, changeStatus, deleteEvent,
  addPayment, updatePayment, deletePayment, assertAvailability, findTentativeOverlaps,
};
