'use strict';
const config = require('../config');

/** Fecha y hora actual en la zona horaria del negocio. */
function nowParts() {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: config.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(fmt.formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

const today = () => nowParts().date;
const nowStamp = () => { const n = nowParts(); return `${n.date} ${n.time}`; };

function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addMinutesToStamp(stamp, minutes) {
  const d = new Date(`${stamp.replace(' ', 'T')}:00Z`);
  d.setUTCMinutes(d.getUTCMinutes() + minutes);
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

/**
 * Calcula el intervalo de un evento. Si la hora de fin es menor o igual a la de
 * inicio, se entiende que el evento termina al día siguiente (fiestas que pasan
 * la medianoche, por ejemplo 21:00 a 05:00).
 */
function eventRange(eventDate, startTime, endTime) {
  const startAt = `${eventDate} ${startTime}`;
  const endDate = endTime <= startTime ? addDays(eventDate, 1) : eventDate;
  return { startAt, endAt: `${endDate} ${endTime}` };
}

function rangeFromDuration(eventDate, startTime, hours) {
  const startAt = `${eventDate} ${startTime}`;
  const endAt = addMinutesToStamp(startAt, Math.round(hours * 60));
  return { startAt, endAt, endTime: endAt.slice(11) };
}

function monthBounds(ym) {
  const [y, m] = ym.split('-').map(Number);
  const first = `${ym}-01`;
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { first, last };
}

module.exports = { nowParts, today, nowStamp, addDays, addMinutesToStamp, eventRange, rangeFromDuration, monthBounds };
