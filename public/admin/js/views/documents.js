/*
 * Presupuesto y recibo de pago: una hoja tipo papel que se ve en pantalla y se imprime
 * o se guarda como PDF con la función de impresión del navegador (sin servicios externos).
 */
import { h, api, money, dateShort, todayLocal, setTitle, STATUS, KINDS, METHODS } from '../core.js';
import { businessSettings, whatsappDialog, templates, paidUpTo, dateWords } from '../comms.js';

const pad = (n, len = 5) => String(n).padStart(len, '0');

function letterhead(biz, title, number, date) {
  const contact = [biz.address, biz.city, biz.phone && `Tel. ${biz.phone}`, biz.whatsapp && `WhatsApp ${biz.whatsapp}`, biz.email]
    .filter(Boolean).join(' · ');
  return h('header', { class: 'doc__head' },
    h('div', { class: 'doc__brand' },
      h('span', { class: 'doc__mark', text: 'QL' }),
      h('div', {}, h('strong', { class: 'doc__name', text: biz.business_name || 'Quinta León' }),
        biz.tagline ? h('div', { class: 'doc__tag', text: biz.tagline }) : null,
        contact ? h('div', { class: 'doc__contact', text: contact }) : null)),
    h('div', { class: 'doc__meta' },
      h('div', { class: 'doc__title', text: title }),
      h('div', {}, 'N° ', h('strong', { text: number })),
      h('div', { text: `Fecha: ${date}` })));
}

function parties(e) {
  return h('div', { class: 'doc__cols' },
    h('section', {}, h('h3', { text: 'Cliente' }),
      h('p', {}, h('strong', { text: e.client_name })),
      h('p', { text: `Tel.: ${e.client_phone}` }),
      e.client_email ? h('p', { text: e.client_email }) : null),
    h('section', {}, h('h3', { text: 'Evento' }),
      h('p', {}, h('strong', { text: e.event_type })),
      h('p', { text: `${dateWords(e.event_date)}` }),
      h('p', { text: `De ${e.start_time} a ${e.end_time} h${e.end_at.slice(0, 10) !== e.event_date ? ' (termina al día siguiente)' : ''} · ${e.guests} invitados` })));
}

const row = (label, value, cls = '') => h('div', { class: `doc__total ${cls}` }, h('span', { text: label }), h('strong', { class: 'num', text: value }));

function toolbar(e, onWhatsApp, kind) {
  return h('div', { class: 'doc-toolbar no-print' },
    h('a', { class: 'btn', href: `#/reservas/${e.id}`, text: '← Volver a la reserva' }),
    h('div', { class: 'spacer' }),
    h('button', { class: 'btn btn--ok', type: 'button', text: 'Enviar por WhatsApp', onclick: onWhatsApp }),
    h('button', { class: 'btn btn--primary', type: 'button', text: 'Imprimir / Guardar PDF', onclick: () => window.print() }),
    h('p', { class: 'doc-toolbar__hint muted small', text: `Para enviar el ${kind} como archivo: tocá "Imprimir / Guardar PDF", elegí "Guardar como PDF" y compartilo desde el celular.` }));
}

export async function renderBudget(root, { id }) {
  const [{ event: e }, biz] = await Promise.all([api(`/api/admin/events/${id}`), businessSettings()]);
  const number = pad(e.id);
  setTitle(`Presupuesto N° ${number} – ${e.client_name}`);
  const servicesSum = e.services.reduce((a, s) => a + s.unit_price_cents * s.quantity, 0);
  const adjust = e.total_cents - servicesSum;

  // Si los servicios no tienen precio cargado, se listan como incluidos y se muestra solo el total.
  const priced = servicesSum > 0;
  const table = e.services.length ? h('table', { class: 'doc__table' },
    h('thead', {}, h('tr', {}, h('th', { text: priced ? 'Servicio' : 'Servicios incluidos' }), h('th', { class: 'num', text: 'Cant.' }),
      priced ? [h('th', { class: 'num', text: 'Precio unit.' }), h('th', { class: 'num', text: 'Subtotal' })] : null)),
    h('tbody', {}, e.services.map((s) => h('tr', {},
      h('td', {}, s.name, s.is_demo ? h('span', { class: 'doc__demo', text: ' (servicio de demostración)' }) : null),
      h('td', { class: 'num', text: s.quantity }),
      priced ? [h('td', { class: 'num', text: money(s.unit_price_cents) }), h('td', { class: 'num', text: money(s.unit_price_cents * s.quantity) })] : null))))
    : h('p', { class: 'doc__muted', text: 'Alquiler del salón para el evento (sin servicios adicionales detallados).' });

  const paper = h('article', { class: 'doc', 'aria-label': `Presupuesto N° ${number}` },
    letterhead(biz, 'Presupuesto', number, dateShort(todayLocal())),
    e.status === 'cancelada' ? h('div', { class: 'doc__void', text: 'Reserva cancelada — presupuesto sin validez' }) : null,
    parties(e),
    h('h3', { class: 'doc__section', text: 'Detalle' }),
    table,
    h('div', { class: 'doc__totals' },
      priced && adjust !== 0 ? [row('Suma de servicios', money(servicesSum)), row(adjust < 0 ? 'Bonificación' : 'Ajuste de precio', money(adjust))] : null,
      row('Precio total', money(e.total_cents), 'is-main'),
      e.paid_cents ? [row('Pagado a la fecha', money(e.paid_cents)), row('Saldo pendiente', money(e.balance_cents), 'is-due')] : null),
    h('div', { class: 'doc__notes' },
      h('p', { text: e.status === 'confirmada' || e.status === 'finalizada'
        ? `Reserva ${STATUS[e.status].toLowerCase()}: la fecha está reservada para este evento.`
        : 'Este presupuesto no reserva la fecha: la reserva se confirma cuando el salón la aprueba y se acuerda la seña.' }),
      h('p', { text: 'Documento no válido como factura.' })),
    h('footer', { class: 'doc__foot', text: `${biz.business_name || 'Quinta León'} · Presupuesto N° ${number} · Reserva #${e.id}` }));

  const onWhatsApp = () => whatsappDialog({ phone: e.client_phone, name: e.client_name, options: [{ key: 'budget', label: 'Presupuesto', text: templates.budget(e, biz) }] });
  root.replaceChildren(h('div', { class: 'doc-page' }, toolbar(e, onWhatsApp, 'presupuesto'), paper));
}

export async function renderReceipt(root, { id, pid }) {
  const [{ event: e }, biz] = await Promise.all([api(`/api/admin/events/${id}`), businessSettings()]);
  const p = e.payments.find((x) => String(x.id) === String(pid));
  if (!p) throw new Error('El pago no existe o fue borrado.');
  const number = `R-${pad(p.id, 6)}`;
  const isAdjust = p.amount_cents < 0;
  setTitle(`${isAdjust ? 'Comprobante' : 'Recibo'} ${number} – ${e.client_name}`);
  const paidAfter = paidUpTo(e, p);
  const balanceAfter = e.total_cents - paidAfter;

  const paper = h('article', { class: 'doc', 'aria-label': `Recibo ${number}` },
    letterhead(biz, isAdjust ? 'Comprobante de ajuste' : 'Recibo de pago', number, dateShort(p.payment_date)),
    h('p', { class: 'doc__lead' }, isAdjust
      ? ['Se registra un ajuste / devolución de ', h('strong', { text: money(-p.amount_cents) }), ` a favor de ${e.client_name}, correspondiente al evento ${e.event_type.toLowerCase()} del ${dateWords(e.event_date)}.`]
      : ['Recibimos de ', h('strong', { text: e.client_name }), ' la suma de ', h('strong', { text: money(p.amount_cents) }),
        ` en concepto de ${KINDS[p.kind].toLowerCase()}, correspondiente al evento ${e.event_type.toLowerCase()} del ${dateWords(e.event_date)}.`]),
    h('div', { class: 'doc__cols' },
      h('section', {}, h('h3', { text: 'Pago' }),
        h('p', { text: `Tipo: ${KINDS[p.kind]}` }),
        h('p', { text: `Método: ${METHODS[p.method]}` }),
        h('p', { text: `Fecha: ${dateWords(p.payment_date)}` }),
        p.description ? h('p', { text: `Detalle: ${p.description}` }) : null),
      h('section', {}, h('h3', { text: 'Evento' }),
        h('p', {}, h('strong', { text: e.event_type })),
        h('p', { text: dateWords(e.event_date) }),
        h('p', { text: `De ${e.start_time} a ${e.end_time} h · Reserva #${e.id}` }))),
    h('div', { class: 'doc__totals' },
      row('Precio total del evento', money(e.total_cents)),
      row('Total pagado (incluye este movimiento)', money(paidAfter)),
      row('Saldo pendiente', money(Math.max(balanceAfter, 0)), balanceAfter > 0 ? 'is-due is-main' : 'is-main')),
    h('div', { class: 'doc__sign' }, h('span', { text: 'Firma y aclaración' })),
    h('div', { class: 'doc__notes' }, h('p', { text: 'Comprobante interno, no válido como factura.' })),
    h('footer', { class: 'doc__foot', text: `${biz.business_name || 'Quinta León'} · ${number} · Reserva #${e.id}` }));

  const onWhatsApp = () => whatsappDialog({ phone: e.client_phone, name: e.client_name, options: [{ key: 'receipt', label: 'Recibo', text: templates.receipt(e, p, biz) }] });
  root.replaceChildren(h('div', { class: 'doc-page' }, toolbar(e, onWhatsApp, 'recibo'), paper));
}

/*
 * Hoja del evento para proveedores (catering, sonido, decoración, etc.).
 * Muestra solo lo que necesitan para trabajar: fecha, horario, invitados y servicios.
 * Nunca incluye importes ni pagos. El contacto del cliente y las observaciones
 * se agregan solo si el propietario lo marca; las indicaciones no se guardan.
 */
export async function renderSupplierSheet(root, { id }) {
  const [{ event: e }, biz] = await Promise.all([api(`/api/admin/events/${id}`), businessSettings()]);
  setTitle(`Hoja para proveedores – Reserva #${e.id}`);
  const nextDay = e.end_at.slice(0, 10) !== e.event_date;
  const opts = { contact: false, notes: false, extra: '' };

  const paperWrap = h('div');
  const build = () => h('article', { class: 'doc', 'aria-label': 'Hoja del evento para proveedores' },
    letterhead(biz, 'Hoja del evento', `${pad(e.id)}`, dateShort(todayLocal())),
    e.status === 'cancelada' ? h('div', { class: 'doc__void', text: 'Evento cancelado' }) : null,
    h('div', { class: 'doc__facts' },
      fact('Evento', e.event_type),
      fact('Fecha', dateWords(e.event_date)),
      fact('Horario', `De ${e.start_time} a ${e.end_time} h${nextDay ? ' (termina al día siguiente)' : ''}`),
      fact('Invitados', `${e.guests} (aprox.)`),
      fact('Lugar', [biz.business_name || 'Quinta León', biz.address, biz.city].filter(Boolean).join(' – ')),
      fact('Estado', STATUS[e.status])),
    h('h3', { class: 'doc__section', text: 'Servicios del evento' }),
    e.services.length
      ? h('table', { class: 'doc__table' },
        h('thead', {}, h('tr', {}, h('th', { text: 'Servicio' }), h('th', { class: 'num', text: 'Cant.' }))),
        h('tbody', {}, e.services.map((s) => h('tr', {}, h('td', { text: s.name }), h('td', { class: 'num', text: s.quantity })))))
      : h('p', { class: 'doc__muted', text: 'Sin servicios adicionales cargados.' }),
    opts.contact ? [h('h3', { class: 'doc__section', text: 'Contacto del cliente' }),
      h('p', { text: `${e.client_name} · Tel. ${e.client_phone}` })] : null,
    opts.notes && e.notes ? [h('h3', { class: 'doc__section', text: 'Observaciones' }), h('p', { class: 'doc__pre', text: e.notes })] : null,
    opts.extra.trim() ? [h('h3', { class: 'doc__section', text: 'Indicaciones para el proveedor' }), h('p', { class: 'doc__pre', text: opts.extra.trim() })] : null,
    h('div', { class: 'doc__notes' },
      h('p', { text: `Consultas: ${[biz.phone && `Tel. ${biz.phone}`, biz.whatsapp && `WhatsApp ${biz.whatsapp}`].filter(Boolean).join(' · ') || 'comunicarse con el salón'}.` })),
    h('footer', { class: 'doc__foot', text: `${biz.business_name || 'Quinta León'} · Hoja para proveedores · Reserva #${e.id}` }));
  const redraw = () => paperWrap.replaceChildren(build());

  const shareText = () => [
    `*${biz.business_name || 'Quinta León'} – ${e.event_type}*`,
    `Fecha: ${dateWords(e.event_date)}`,
    `Horario: de ${e.start_time} a ${e.end_time} h${nextDay ? ' (termina al día siguiente)' : ''}`,
    `Invitados: ${e.guests} aprox.`,
    biz.address ? `Lugar: ${[biz.address, biz.city].filter(Boolean).join(', ')}` : null,
    e.services.length ? `Servicios: ${e.services.map((s) => (s.quantity > 1 ? `${s.name} x${s.quantity}` : s.name)).join(', ')}` : null,
    opts.contact ? `Cliente: ${e.client_name} (${e.client_phone})` : null,
    opts.notes && e.notes ? `Observaciones: ${e.notes}` : null,
    opts.extra.trim() ? `Indicaciones: ${opts.extra.trim()}` : null,
  ].filter(Boolean).join('\n');
  const waBtn = h('a', { class: 'btn btn--ok', target: '_blank', rel: 'noopener', text: 'Enviar por WhatsApp' });
  const refresh = () => { redraw(); waBtn.href = `https://wa.me/?text=${encodeURIComponent(shareText())}`; };

  const check = (key, label) => h('label', { class: 'check-inline' },
    h('input', { type: 'checkbox', onchange: (ev) => { opts[key] = ev.target.checked; refresh(); } }), label);
  const options = h('div', { class: 'card no-print doc-options' }, h('div', { class: 'card__body' },
    h('p', { class: 'small muted', style: { marginTop: 0 }, text: 'Esta hoja no muestra precios ni pagos. Elegí qué más querés compartir:' }),
    check('contact', 'Incluir nombre y teléfono del cliente'),
    e.notes ? check('notes', 'Incluir las observaciones de la reserva') : null,
    h('label', { class: 'field', style: { marginTop: '.6rem' } }, h('span', { text: 'Indicaciones para el proveedor (opcional, no se guardan)' }),
      h('textarea', { rows: 2, maxlength: 600, placeholder: 'Ej.: llegar a las 18 h para armar; ingreso por el portón lateral.', oninput: (ev) => { opts.extra = ev.target.value; refresh(); } }))));

  const bar = h('div', { class: 'doc-toolbar no-print' },
    h('a', { class: 'btn', href: `#/reservas/${e.id}`, text: '← Volver a la reserva' }),
    h('div', { class: 'spacer' }),
    waBtn,
    h('button', { class: 'btn btn--primary', type: 'button', text: 'Imprimir / Guardar PDF', onclick: () => window.print() }),
    h('p', { class: 'doc-toolbar__hint muted small', text: '"Enviar por WhatsApp" abre WhatsApp para que elijas el contacto del proveedor.' }));
  refresh();
  root.replaceChildren(h('div', { class: 'doc-page' }, bar, options, paperWrap));
}

const fact = (label, value) => h('div', { class: 'doc__fact' }, h('span', { text: label }), h('strong', { text: value }));
