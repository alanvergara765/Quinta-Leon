/*
 * Mensajes al cliente por WhatsApp (sin servicios pagos): el panel arma el texto y abre WhatsApp
 * con el mensaje escrito; el propietario lo revisa y lo envía desde su teléfono.
 */
import { h, api, modal, money, dateShort, KINDS, METHODS } from './core.js';

let settingsCache = null;
/** Datos del negocio (nombre, contacto) para los mensajes y documentos. Se piden una vez por sesión. */
export async function businessSettings() {
  if (!settingsCache) settingsCache = api('/api/admin/settings').then((r) => r.settings).catch((err) => { settingsCache = null; throw err; });
  return settingsCache;
}
export function forgetBusinessSettings() { settingsCache = null; }

export const waNumber = (phone) => window.qlWhatsApp.waNumber(phone);
export const waLink = (phone, text) => window.qlWhatsApp.waLink(phone, text);

/** Primer nombre para el saludo (ignora marcas como "(DEMO)"). */
const firstName = (full) => String(full || '').replace(/\([^)]*\)/g, ' ').trim().split(/\s+/)[0] || '';
const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
/** "martes 22 de diciembre de 2026" (fecha completa, sin abreviaturas, para mensajes y documentos). */
export function dateWords(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return `${DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} de ${MONTHS[m - 1]} de ${y}`;
}
const schedule = (e) => `de ${e.start_time} a ${e.end_time} h`;

/** Total pagado hasta un pago (inclusive), en el orden en que se registraron. */
export function paidUpTo(e, payment) {
  const ordered = [...e.payments].sort((a, b) => (a.payment_date < b.payment_date ? -1 : a.payment_date > b.payment_date ? 1 : a.id - b.id));
  let sum = 0;
  for (const p of ordered) { sum += p.amount_cents; if (p.id === payment.id) break; }
  return sum;
}

/* ---------- Plantillas ---------- */
export const templates = {
  budget(e, biz) {
    const lines = e.services.map((s) => `• ${s.name}${s.quantity > 1 ? ` (x${s.quantity})` : ''}: ${money(s.unit_price_cents * s.quantity)}`);
    return [
      `Hola ${firstName(e.client_name)}! Te paso el presupuesto de ${biz.business_name} para tu ${e.event_type.toLowerCase()} del ${dateWords(e.event_date)}, ${schedule(e)}, para ${e.guests} invitados.`,
      lines.length ? `\n${lines.join('\n')}` : '',
      `\nPrecio total: ${money(e.total_cents)}`,
      e.paid_cents > 0 ? `Pagado: ${money(e.paid_cents)} · Saldo: ${money(e.balance_cents)}` : '',
      '\nLa fecha queda reservada cuando se confirma la reserva. Cualquier consulta, escribinos.',
    ].filter(Boolean).join('\n');
  },
  confirmation(e, biz) {
    return [
      `Hola ${firstName(e.client_name)}! Te confirmamos la reserva en ${biz.business_name} para tu ${e.event_type.toLowerCase()} del ${dateWords(e.event_date)}, ${schedule(e)}.`,
      `\nPrecio total: ${money(e.total_cents)}`,
      `Pagado: ${money(e.paid_cents)}`,
      `Saldo pendiente: ${money(e.balance_cents)}`,
      '\n¡Gracias por elegirnos!',
    ].join('\n');
  },
  balance(e, biz) {
    return [
      `Hola ${firstName(e.client_name)}! Te escribimos de ${biz.business_name} por tu ${e.event_type.toLowerCase()} del ${dateWords(e.event_date)}.`,
      `Te recordamos que queda un saldo pendiente de ${money(e.balance_cents)} (precio total ${money(e.total_cents)}, pagado ${money(e.paid_cents)}).`,
      '\nCualquier consulta, escribinos.',
    ].join('\n');
  },
  receipt(e, p, biz) {
    const balanceAfter = e.total_cents - paidUpTo(e, p);
    if (p.amount_cents < 0) {
      return `Hola ${firstName(e.client_name)}! Registramos un ajuste de ${money(-p.amount_cents)} el ${dateShort(p.payment_date)} en tu reserva de ${biz.business_name} (${e.event_type.toLowerCase()} del ${dateWords(e.event_date)}).\nSaldo pendiente: ${money(Math.max(balanceAfter, 0))}`;
    }
    return [
      `Hola ${firstName(e.client_name)}! Registramos tu pago de ${money(p.amount_cents)} (${KINDS[p.kind].toLowerCase()}, ${METHODS[p.method].toLowerCase()}) del ${dateShort(p.payment_date)} para tu ${e.event_type.toLowerCase()} del ${dateWords(e.event_date)} en ${biz.business_name}.`,
      balanceAfter > 0 ? `Saldo pendiente: ${money(balanceAfter)}` : 'Con este pago la reserva quedó saldada.',
      '\n¡Gracias!',
    ].join('\n');
  },
  requestReceived(r, biz) {
    return `Hola ${firstName(r.full_name)}! Te escribimos de ${biz.business_name}. Recibimos tu solicitud para un ${r.event_type.toLowerCase()} el ${dateWords(r.event_date)}, de ${r.start_time} a ${r.end_time} h, para ${r.guests} invitados. La estamos revisando y te respondemos a la brevedad con la disponibilidad y el presupuesto.`;
  },
  requestUnavailable(r, biz) {
    return `Hola ${firstName(r.full_name)}! Te escribimos de ${biz.business_name} por tu solicitud del ${dateWords(r.event_date)}. Lamentablemente esa fecha ya está reservada en ese horario. Si te interesa, podés ver las fechas libres en ${location.origin}/#disponibilidad y te ayudamos a buscar otra.`;
  },
};

/** Opciones de mensaje para una reserva, según su estado y saldo. */
export function eventTemplates(e, biz) {
  const list = [{ key: 'budget', label: 'Presupuesto', text: templates.budget(e, biz) }];
  if (e.status === 'confirmada') list.push({ key: 'confirmation', label: 'Confirmación de la reserva', text: templates.confirmation(e, biz) });
  if (e.balance_cents > 0 && e.status !== 'cancelada') list.push({ key: 'balance', label: 'Recordatorio de saldo', text: templates.balance(e, biz) });
  return list;
}

/**
 * Ventana para revisar y editar el mensaje antes de abrir WhatsApp.
 * options: [{ key, label, text }]
 */
export function whatsappDialog({ phone, name, options, initial }) {
  const number = waNumber(phone);
  let current = options.find((o) => o.key === initial) || options[0];
  const text = h('textarea', { class: 'input', rows: 10, maxlength: 3000, 'aria-label': 'Mensaje' });
  text.value = current.text;
  const open = h('a', { class: 'btn btn--ok', target: '_blank', rel: 'noopener', text: 'Abrir WhatsApp' });
  const update = () => {
    const link = number ? window.qlWhatsApp.waLink(phone, text.value) : null;
    if (link) open.setAttribute('href', link); else open.removeAttribute('href');
    open.setAttribute('aria-disabled', link ? 'false' : 'true');
  };
  text.addEventListener('input', update);
  const chooser = options.length > 1 ? h('div', { class: 'segmented', role: 'group', 'aria-label': 'Tipo de mensaje' },
    options.map((o) => h('button', {
      type: 'button', class: o === current ? 'is-on' : '', text: o.label,
      onclick: (ev) => {
        current = o;
        text.value = o.text;
        ev.currentTarget.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('is-on', b === ev.currentTarget));
        update();
      },
    }))) : null;
  update();
  const m = modal({
    title: `WhatsApp a ${name}`,
    width: '560px',
    body: [
      chooser,
      number
        ? h('p', { class: 'muted small', style: { margin: '.8rem 0 .5rem' }, text: `Se abre WhatsApp con este mensaje para ${phone}. Podés modificarlo antes; el envío lo hacés vos desde WhatsApp.` })
        : h('div', { class: 'alert alert--error', style: { margin: '.8rem 0' } }, h('strong', { text: 'El teléfono no parece un celular válido' }),
          `"${phone}" no se puede usar en WhatsApp. Corregilo en la ficha del cliente (código de área y número, por ejemplo 381 555-0102).`),
      text,
    ],
    footer: [h('button', { class: 'btn', text: 'Cerrar', onclick: () => m.close() }), open],
  });
  open.addEventListener('click', (ev) => { if (!open.getAttribute('href')) { ev.preventDefault(); return; } setTimeout(() => m.close(), 300); });
  return m;
}

/** Enlace simple "WhatsApp" para un teléfono (sin mensaje), o null si el número no sirve. */
export function waAnchor(phone) {
  const link = waLink(phone);
  return link ? h('a', { href: link, target: '_blank', rel: 'noopener', text: 'WhatsApp' }) : null;
}
