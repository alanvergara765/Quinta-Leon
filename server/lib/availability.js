'use strict';
/**
 * Reglas de disponibilidad.
 *  - Solo los eventos CONFIRMADOS o FINALIZADOS bloquean el horario.
 *  - Las solicitudes y los eventos en trámite (presupuesto / seña pendiente) no bloquean,
 *    pero no se los puede confirmar si chocan con un evento ya confirmado.
 *  - Se respeta un margen opcional entre eventos (configuración "min_gap_hours").
 */
const dbm = require('../db');
const { addMinutesToStamp, addDays, monthBounds } = require('./time');

const BLOCKING = dbm.BLOCKING_STATUSES.map((s) => `'${s}'`).join(',');

async function gapMinutes(db) {
  const row = await db.get("SELECT value FROM settings WHERE key = 'min_gap_hours'");
  const h = Number(row && row.value);
  return Number.isFinite(h) && h > 0 ? Math.round(h * 60) : 0;
}

/** Eventos que bloquean y se superponen con [startAt, endAt) (con margen). */
async function findBlockingConflicts(db, startAt, endAt, excludeEventId = null) {
  const gap = await gapMinutes(db);
  const from = gap ? addMinutesToStamp(startAt, -gap) : startAt;
  const to = gap ? addMinutesToStamp(endAt, gap) : endAt;
  return db.all(`
    SELECT e.id, e.event_date, e.start_time, e.end_time, e.start_at, e.end_at, e.event_type, e.status, c.full_name AS client_name
    FROM events e JOIN clients c ON c.id = e.client_id
    WHERE e.status IN (${BLOCKING})
      AND e.start_at < ? AND ? < e.end_at
      AND (? IS NULL OR e.id <> ?)
    ORDER BY e.start_at`, to, from, excludeEventId, excludeEventId);
}

/** Eventos no confirmados (en trámite) que se superponen: solo informativo para el panel. */
function findTentativeOverlaps(db, startAt, endAt, excludeEventId = null) {
  return db.all(`
    SELECT e.id, e.event_date, e.start_time, e.end_time, e.event_type, e.status, c.full_name AS client_name
    FROM events e JOIN clients c ON c.id = e.client_id
    WHERE e.status IN ('solicitud_pendiente','presupuesto_enviado','sena_pendiente')
      AND e.start_at < ? AND ? < e.end_at
      AND (? IS NULL OR e.id <> ?)
    ORDER BY e.start_at`, endAt, startAt, excludeEventId, excludeEventId);
}

/**
 * Disponibilidad pública de un mes. Devuelve SOLO fechas y franjas horarias ocupadas,
 * nunca nombres, teléfonos, tipos de evento ni importes.
 */
async function publicMonthAvailability(db, ym) {
  const { first, last } = monthBounds(ym);
  const rows = await db.all(`
    SELECT start_at, end_at FROM events
    WHERE status IN (${BLOCKING})
      AND start_at < ? AND ? < end_at
    ORDER BY start_at`, `${addDays(last, 1)} 00:00`, `${first} 00:00`);
  const days = {};
  const add = (day, desde, hasta) => {
    if (day < first || day > last) return;
    (days[day] = days[day] || []).push({ desde, hasta });
  };
  for (const r of rows) {
    const startDay = r.start_at.slice(0, 10);
    const endDay = r.end_at.slice(0, 10);
    const endTime = r.end_at.slice(11);
    // El día en que empieza: franja completa del evento (por ejemplo, 21:00 a 05:00).
    add(startDay, r.start_at.slice(11), endTime);
    // Si pasa la medianoche, los días siguientes también quedan ocupados
    // (la madrugada: de 00:00 a la hora de fin).
    for (let d = addDays(startDay, 1); d <= endDay; d = addDays(d, 1)) {
      if (d === endDay) { if (endTime > '00:00') add(d, '00:00', endTime); } else add(d, '00:00', '24:00');
    }
  }
  return days;
}

module.exports = { findBlockingConflicts, findTentativeOverlaps, publicMonthAvailability, gapMinutes };
