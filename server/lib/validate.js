'use strict';
/**
 * Validación de datos en el servidor. Nunca confiar en la validación del navegador.
 * Cada función devuelve el valor normalizado o lanza un HttpError 400 con un mensaje claro.
 */

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const bad = (msg, field) => new HttpError(400, msg, field ? { field } : undefined);

function str(value, label, { required = false, max = 200, min = 0, field } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string' && typeof value !== 'number') throw bad(`${label}: formato inválido.`, field);
  const v = String(value).trim().replace(/\s+/g, (m) => (m.includes('\n') ? m : ' '));
  if (!v) {
    if (required) throw bad(`${label} es obligatorio.`, field);
    return null;
  }
  if (v.length < min) throw bad(`${label} debe tener al menos ${min} caracteres.`, field);
  if (v.length > max) throw bad(`${label} no puede superar los ${max} caracteres.`, field);
  return v;
}

function phone(value, label = 'El teléfono', opts = {}) {
  const v = str(value, label, { max: 30, ...opts });
  if (v === null) return null;
  const digits = v.replace(/\D/g, '');
  if (!/^\+?[\d\s()\-.]+$/.test(v) || digits.length < 6 || digits.length > 15) {
    throw bad(`${label} no es válido. Usá solo números (ej.: 381 555-1234).`, opts.field);
  }
  return v;
}

function email(value, label = 'El correo electrónico', opts = {}) {
  const v = str(value, label, { max: 120, ...opts });
  if (v === null) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) throw bad(`${label} no es válido.`, opts.field);
  return v.toLowerCase();
}

function date(value, label = 'La fecha', { required = true, field } = {}) {
  if (!value) {
    if (required) throw bad(`${label} es obligatoria.`, field);
    return null;
  }
  const v = String(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad(`${label} no es válida.`, field);
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw bad(`${label} no es válida.`, field);
  return v;
}

function time(value, label = 'La hora', { required = true, field } = {}) {
  if (!value) {
    if (required) throw bad(`${label} es obligatoria.`, field);
    return null;
  }
  const v = String(value);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad(`${label} no es válida (formato HH:MM).`, field);
  return v;
}

function int(value, label, { required = true, min = -Infinity, max = Infinity, field } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw bad(`${label} es obligatorio.`, field);
    return null;
  }
  const n = Number(value);
  if (!Number.isInteger(n)) throw bad(`${label} debe ser un número entero.`, field);
  if (n < min) throw bad(`${label} debe ser como mínimo ${min}.`, field);
  if (n > max) throw bad(`${label} no puede superar ${max}.`, field);
  return n;
}

function number(value, label, { required = true, min = -Infinity, max = Infinity, field } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw bad(`${label} es obligatorio.`, field);
    return null;
  }
  const n = Number(value);
  if (!Number.isFinite(n)) throw bad(`${label} debe ser un número.`, field);
  if (n < min) throw bad(`${label} debe ser como mínimo ${min}.`, field);
  if (n > max) throw bad(`${label} no puede superar ${max}.`, field);
  return n;
}

/**
 * Convierte un importe en pesos (número o texto "12500.50") a centavos enteros.
 * Rechaza más de 2 decimales y valores fuera de rango.
 */
function money(value, label = 'El importe', { required = true, allowNegative = false, allowZero = true, field } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw bad(`${label} es obligatorio.`, field);
    return null;
  }
  const s = String(value).trim().replace(',', '.');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw bad(`${label} no es válido (usar hasta 2 decimales).`, field);
  const cents = Math.round(Number(s) * 100);
  if (!allowNegative && cents < 0) throw bad(`${label} no puede ser negativo.`, field);
  if (!allowZero && cents === 0) throw bad(`${label} debe ser distinto de cero.`, field);
  if (Math.abs(cents) > 1e13) throw bad(`${label} es demasiado grande.`, field);
  return cents;
}

function oneOf(value, list, label, { field } = {}) {
  if (!list.includes(value)) throw bad(`${label} no es válido.`, field);
  return value;
}

function idList(value, label = 'La lista') {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw bad(`${label} no es válida.`);
  const ids = value.map((v) => Number(v));
  if (ids.some((n) => !Number.isInteger(n) || n <= 0)) throw bad(`${label} contiene valores inválidos.`);
  return [...new Set(ids)];
}

function id(value, label = 'El identificador') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, `${label} no existe.`);
  return n;
}

module.exports = { HttpError, bad, str, phone, email, date, time, int, number, money, oneOf, idList, id };
