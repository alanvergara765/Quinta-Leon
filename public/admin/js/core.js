/* Utilidades compartidas del panel. Todo el texto se inserta con textContent (sin innerHTML con datos). */

export const STATUS = {
  solicitud_pendiente: 'Solicitud pendiente',
  presupuesto_enviado: 'Presupuesto enviado',
  sena_pendiente: 'Seña pendiente',
  confirmada: 'Confirmada',
  cancelada: 'Cancelada',
  finalizada: 'Finalizada',
};
export const REQUEST_STATUS = { pendiente: 'Pendiente', aprobada: 'Aprobada', rechazada: 'Rechazada' };
export const METHODS = { efectivo: 'Efectivo', transferencia: 'Transferencia', otro: 'Otro' };
export const KINDS = { sena: 'Seña', parcial: 'Pago parcial', cuota: 'Cuota', final: 'Pago final', ajuste: 'Ajuste / devolución' };
export const UNITS = { evento: 'por evento', invitado: 'por invitado', hora: 'por hora', unidad: 'por unidad' };
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DOW = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

/* ---------------- DOM ---------------- */
/* ---------------- Perfil del usuario ----------------
 * 'owner' (cuenta principal) o 'staff' (usuario adicional). El servidor es quien controla de verdad;
 * acá solo se ocultan los botones reservados al propietario: h('button', { perm: 'owner', … }).
 */
let role = null;
export const setRole = (r) => { role = r || null; };
export const can = (p) => p === 'owner' && role === 'owner';
export const isOwner = () => role === 'owner';

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'perm') { if (!can(v)) el.hidden = true; continue; }
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style' && typeof v === 'object') {
      for (const [sk, sv] of Object.entries(v)) {
        if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv;
      }
    }
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value' && (tag === 'input' || tag === 'textarea' || tag === 'select')) el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
}
export const $ = (sel, root = document) => root.querySelector(sel);

/* ---------------- API ---------------- */
export class ApiError extends Error {}
export async function api(url, { method = 'GET', body, form } = {}) {
  const headers = { 'X-Requested-With': 'fetch' };
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  let res;
  try {
    res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin' });
  } catch {
    throw new ApiError('No hay conexión con el servidor. Revisá tu conexión a internet.');
  }
  let data = {};
  try { data = await res.json(); } catch { /* vacío */ }
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    window.dispatchEvent(new CustomEvent('session-expired', { detail: data.error }));
  }
  if (!res.ok) {
    const err = new ApiError(data.error || `Error ${res.status}`);
    Object.assign(err, data, { status: res.status });
    throw err;
  }
  return data;
}

/** Aviso cuando una lista llegó al máximo de filas que devuelve el servidor. */
export function limitNotice(res) {
  if (!res || !res.limit_reached) return null;
  return h('div', { class: 'alert alert--warn', role: 'status' },
    `Se muestran los primeros ${res.limit} resultados. Usá la búsqueda, los filtros o un período más corto para ver el resto.`);
}

/* ---------------- Formato ---------------- */
const moneyFmt = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const money = (cents) => moneyFmt.format((cents || 0) / 100);
export const moneyShort = (cents) => {
  const v = (cents || 0) / 100;
  if (Math.abs(v) >= 1e6) return `$${(v / 1e6).toLocaleString('es-AR', { maximumFractionDigits: 1 })} M`;
  if (Math.abs(v) >= 1e3) return `$${(v / 1e3).toLocaleString('es-AR', { maximumFractionDigits: 0 })} mil`;
  return money(cents);
};
export const centsToInput = (cents) => (cents === null || cents === undefined ? '' : String(cents / 100));
export function dateLong(iso) {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const dow = DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${dow} ${d} de ${MONTHS[m - 1]} de ${y}`;
}
export function dateShort(iso) {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}
export function dateTime(stamp) {
  if (!stamp) return '—';
  // Las marcas "created_at" se guardan en UTC
  const d = new Date(`${stamp.replace(' ', 'T')}Z`);
  return d.toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: businessTimeZone });
}
/** Hora (HH:MM) de un instante en milisegundos, en la zona horaria del salón. */
export function timeOfDay(ms) {
  return new Date(ms).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: businessTimeZone });
}
export const monthName = (i) => MONTHS[i];
export function dateChip(iso) {
  const [, m, d] = iso.split('-').map(Number);
  return h('div', { class: 'date-chip' }, h('b', { text: d }), h('small', { text: MONTHS[m - 1].slice(0, 3) }));
}
/* La fecha de "hoy" es la del salón (zona horaria del servidor), no la del dispositivo:
   así un pago cargado a la noche desde un equipo con otra zona horaria no queda "en el futuro". */
let businessTimeZone = 'America/Argentina/Tucuman';
export function setBusinessTimeZone(tz) { if (tz) businessTimeZone = tz; }
export function todayLocal() {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: businessTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
}

/* ---------------- Componentes ---------------- */
export const badge = (status, label) => h('span', { class: `badge st-${status}`, text: label || STATUS[status] || REQUEST_STATUS[status] || status });

export function progress(paid, total, small = false) {
  const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((paid / total) * 100))) : 0;
  return h('span', { class: `progress${small ? ' progress--sm' : ''}`, role: 'img', 'aria-label': `Cobrado ${pct}%`, title: `Cobrado ${pct}%` },
    h('span', { style: { width: `${pct}%` } }));
}

export const loading = () => h('div', { class: 'loading' }, h('div', { class: 'spinner', 'aria-label': 'Cargando' }));

export function empty(title, text, action) {
  return h('div', { class: 'empty' }, h('div', { class: 'empty__icon', text: '○' }), h('strong', { text: title }), text ? h('p', { text }) : null, action || null);
}

export function errorBox(err, retry) {
  return h('div', { class: 'alert alert--error' }, h('strong', { text: 'No se pudo cargar la información' }), err.message,
    retry ? h('div', { style: { marginTop: '.6rem' } }, h('button', { class: 'btn btn--sm', onclick: retry, text: 'Reintentar' })) : null);
}

export function toast(message, type = 'ok') {
  const t = h('div', { class: `toast${type === 'error' ? ' toast--error' : ''}`, role: type === 'error' ? 'alert' : 'status', text: message });
  $('#toasts').append(t);
  setTimeout(() => t.remove(), type === 'error' ? 6000 : 3500);
}

/** Modal accesible. Devuelve { close, el, body }. */
export function modal({ title, body, footer, width, onClose }) {
  const prev = document.activeElement;
  const close = () => { backdrop.remove(); document.removeEventListener('keydown', onKey); if (prev && prev.focus) prev.focus(); if (onClose) onClose(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, style: width ? { '--w': width } : null },
    h('div', { class: 'modal__head' }, h('h2', { text: title }), h('button', { class: 'icon-btn', 'aria-label': 'Cerrar', onclick: close, text: '×' })),
    h('div', { class: 'modal__body' }, body),
    footer ? h('div', { class: 'modal__foot' }, footer) : null);
  const backdrop = h('div', { class: 'modal-backdrop', onmousedown: (e) => { if (e.target === backdrop) close(); } }, box);
  $('#modalRoot').append(backdrop);
  document.addEventListener('keydown', onKey);
  setTimeout(() => { const f = box.querySelector('input:not([type=hidden]), select, textarea, .modal__foot .btn--primary'); (f || box).focus(); }, 30);
  return { close, el: box };
}

/** Confirmación. Resuelve true/false (o el texto ingresado si se pide motivo). */
export function confirmDialog({ title, message, confirmText = 'Confirmar', danger = false, input }) {
  return new Promise((resolve) => {
    let done = false;
    const field = input ? h('textarea', { class: 'input', rows: 3, placeholder: input.placeholder || '', maxlength: 500 }) : null;
    const finish = (v) => { if (done) return; done = true; m.close(); resolve(v); };
    const m = modal({
      title,
      width: '460px',
      body: [h('p', { text: message }), field ? h('label', { class: 'field' }, h('span', { text: input.label }), field) : null],
      footer: [
        h('button', { class: 'btn', onclick: () => finish(false), text: 'Volver' }),
        h('button', { class: `btn ${danger ? 'btn--danger' : 'btn--primary'}`, onclick: () => finish(field ? { value: field.value } : true), text: confirmText }),
      ],
      onClose: () => { if (!done) { done = true; resolve(false); } },
    });
  });
}

/* ---------------- Formularios ---------------- */
export function field(label, control, { hint, span, required } = {}) {
  return h('label', { class: `field${span ? ` ${span}` : ''}` },
    h('span', {}, label, required ? h('span', { style: { color: 'var(--bad)' }, text: ' *' }) : null), control,
    hint ? h('small', { class: 'field__hint', text: hint }) : null);
}
export const input = (name, attrs = {}) => h('input', { name, ...attrs });
export function select(name, options, value, attrs = {}) {
  const s = h('select', { name, ...attrs }, Object.entries(options).map(([k, v]) => h('option', { value: k, text: v })));
  if (value !== undefined && value !== null) s.value = value;
  return s;
}
export function clearErrors(form) {
  form.querySelectorAll('.is-invalid').forEach((el) => el.classList.remove('is-invalid'));
  form.querySelectorAll('.field__error, .form-alert').forEach((el) => el.remove());
}
/** Muestra el error del servidor junto al campo correspondiente (si lo hay) y arriba del formulario. */
export function showFormError(form, err) {
  clearErrors(form);
  const el = err.field && form.elements[err.field];
  if (el && el.closest) {
    el.classList.add('is-invalid');
    el.closest('.field').append(h('small', { class: 'field__error', text: err.message }));
    el.focus();
  }
  const alert = h('div', { class: 'alert alert--error form-alert', role: 'alert' }, err.message);
  if (err.conflicts && err.conflicts.length) {
    alert.append(h('div', { class: 'small', style: { marginTop: '.4rem' } },
      'Ver reserva en conflicto: ', ...err.conflicts.map((c) => h('a', { href: `#/reservas/${c.id}`, text: `#${c.id} ` }))));
  }
  form.prepend(alert);
}
export async function withBusy(btn, fn) {
  const text = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Guardando…';
  try { return await fn(); } finally { btn.disabled = false; btn.textContent = text; }
}

export function debounce(fn, ms = 250) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function setTitle(t) {
  $('#pageTitle').textContent = t;
  document.title = `${t} · Quinta León`;
}
