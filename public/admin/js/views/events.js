import {
  h, api, money, badge, dateLong, dateShort, dateTime, empty, setTitle, progress, toast, modal, confirmDialog, field, input, select,
  clearErrors, showFormError, withBusy, debounce, centsToInput, todayLocal, STATUS, METHODS, KINDS, UNITS,
} from '../core.js';
import { businessSettings, whatsappDialog, eventTemplates, waAnchor } from '../comms.js';

/* ============================== LISTADO ============================== */

export async function renderList(root, { query }) {
  setTitle('Reservas');
  const state = {
    when: query.get('when') || 'upcoming',
    status: query.get('status') || '',
    q: query.get('q') || '',
    balance: query.get('balance') === 'pending',
  };
  const tableBox = h('div', { class: 'card' });

  async function load() {
    const p = new URLSearchParams();
    if (state.when !== 'all') p.set('when', state.when);
    if (state.status) p.set('status', state.status);
    if (state.q) p.set('q', state.q);
    if (state.balance) p.set('balance', 'pending');
    tableBox.replaceChildren(h('div', { class: 'card__body' }, h('div', { class: 'skeleton' }), h('br'), h('div', { class: 'skeleton' })));
    try {
      const { events } = await api(`/api/admin/events?${p}`);
      tableBox.replaceChildren(events.length ? eventsTable(events) : empty('No hay reservas con estos filtros', 'Probá cambiando los filtros o creá una reserva nueva.'));
    } catch (err) {
      tableBox.replaceChildren(h('div', { class: 'card__body' }, h('div', { class: 'alert alert--error', text: err.message })));
    }
  }

  const seg = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Período' },
    [['upcoming', 'Próximas'], ['past', 'Pasadas'], ['all', 'Todas']].map(([k, l]) => h('button', {
      type: 'button', class: state.when === k ? 'is-on' : '', text: l, 'aria-pressed': String(state.when === k),
      onclick: (e) => { state.when = k; seg.querySelectorAll('button').forEach((b) => { b.classList.toggle('is-on', b === e.target); b.setAttribute('aria-pressed', String(b === e.target)); }); load(); },
    })));
  const statusSel = select('status', { '': 'Todos los estados', ...STATUS }, state.status, { class: 'input', style: { width: 'auto' }, 'aria-label': 'Estado', onchange: (e) => { state.status = e.target.value; load(); } });
  const search = h('div', { class: 'search' }, h('input', { class: 'input', type: 'search', placeholder: 'Buscar cliente, teléfono o tipo…', value: state.q, 'aria-label': 'Buscar',
    oninput: debounce((e) => { state.q = e.target.value.trim(); load(); }) }));
  const bal = h('label', { class: 'check-inline' }, h('input', { type: 'checkbox', checked: state.balance, onchange: (e) => { state.balance = e.target.checked; load(); } }), 'Solo con saldo pendiente');

  root.replaceChildren(
    h('div', { class: 'page-head' }, h('p', { text: 'Todas las reservas del salón, con su estado y situación de pago.' }),
      h('a', { perm: 'create', class: 'btn btn--primary', href: '#/reservas/nueva', text: '+ Nueva reserva' })),
    h('div', { class: 'toolbar' }, seg, statusSel, search, bal),
    tableBox,
  );
  load();
}

export function eventsTable(events) {
  const rows = events.map((e) => h('tr', { class: 'is-link', tabindex: '0', onclick: () => { location.hash = `#/reservas/${e.id}`; }, onkeydown: (k) => { if (k.key === 'Enter') location.hash = `#/reservas/${e.id}`; } },
    h('td', { 'data-label': 'Fecha' }, h('div', { class: 'cell-main nowrap', text: dateShort(e.event_date) }), h('div', { class: 'cell-sub', text: `${e.start_time} a ${e.end_time}` })),
    h('td', {}, h('div', { class: 'cell-main', text: e.event_type }), h('div', { class: 'cell-sub', text: `${e.client_name} · ${e.client_phone || ''}` })),
    h('td', { 'data-label': 'Invitados', class: 'num hide-sm', text: e.guests }),
    h('td', {}, badge(e.status)),
    h('td', { 'data-label': 'Total', class: 'num right', text: money(e.total_price_cents) }),
    h('td', { 'data-label': 'Saldo', class: 'right' },
      e.status === 'cancelada' ? h('span', { class: 'muted small', text: '—' })
        : h('div', {}, h('div', { class: `num ${e.balance_cents > 0 ? 'money-due' : 'money-ok'}`, text: e.balance_cents > 0 ? money(e.balance_cents) : 'Pagado' }),
          e.total_price_cents > 0 ? progress(e.paid_cents, e.total_price_cents, true) : null))));
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table table--cards' },
    h('thead', {}, h('tr', {}, ['Fecha', 'Evento / Cliente', 'Invitados', 'Estado', 'Total', 'Saldo'].map((t, i) => h('th', { class: i >= 4 ? 'right' : '', text: t })))),
    h('tbody', {}, rows)));
}

/* ============================== DETALLE ============================== */

export async function renderDetail(root, { id }) {
  const { event: e } = await api(`/api/admin/events/${id}`);
  setTitle(`Reserva #${e.id}`);
  const reload = () => renderDetail(root, { id });

  const actions = h('div', { class: 'toolbar', style: { margin: 0 } },
    h('button', { class: 'btn btn--ok', text: 'WhatsApp', onclick: async () => {
      try { const biz = await businessSettings(); whatsappDialog({ phone: e.client_phone, name: e.client_name, options: eventTemplates(e, biz), initial: e.status === 'confirmada' ? 'confirmation' : 'budget' }); } catch (err) { toast(err.message, 'error'); }
    } }),
    h('a', { class: 'btn', href: `#/reservas/${e.id}/presupuesto`, text: 'Presupuesto' }),
    h('a', { class: 'btn', href: `#/reservas/${e.id}/proveedores`, text: 'Hoja para proveedores' }),
    h('a', { perm: 'edit', class: 'btn', href: `#/reservas/${e.id}/editar`, text: 'Editar' }),
    h('button', { perm: 'edit', class: 'btn', text: 'Cambiar estado', onclick: () => statusDialog(e, reload) }),
    e.status !== 'cancelada' ? h('button', { perm: 'edit', class: 'btn btn--danger', text: 'Cancelar reserva', onclick: () => cancelEvent(e, reload) }) : null,
    !e.payments.length ? h('button', { perm: 'delete',
      class: 'btn btn--ghost', text: 'Eliminar',
      onclick: async () => {
        if (!await confirmDialog({ title: 'Eliminar reserva', message: 'La reserva se eliminará definitivamente. Si solo querés darla de baja, usá "Cancelar reserva".', confirmText: 'Eliminar', danger: true })) return;
        try { await api(`/api/admin/events/${e.id}`, { method: 'DELETE' }); toast('Reserva eliminada.'); location.hash = '#/reservas'; } catch (err) { toast(err.message, 'error'); }
      },
    }) : null);

  const alerts = [];
  if (e.status === 'cancelada') alerts.push(h('div', { class: 'alert alert--error' }, h('strong', { text: 'Reserva cancelada' }), e.cancel_reason || 'Sin motivo registrado.'));
  if (e.tentative_overlaps.length && e.status !== 'cancelada') {
    alerts.push(h('div', { class: 'alert alert--warn' }, h('strong', { text: 'Otras reservas en trámite para el mismo horario' }),
      'Solo una podrá confirmarse: ', ...e.tentative_overlaps.map((o, i) => [i ? ', ' : '', h('a', { href: `#/reservas/${o.id}`, text: `#${o.id} ${o.client_name} (${STATUS[o.status]})` })])));
  }
  if (e.status === 'sena_pendiente' && e.paid_cents > 0) {
    alerts.push(h('div', { class: 'alert alert--info' }, h('strong', { text: 'Ya se registró un pago' }), 'Si corresponde, confirmá la reserva para bloquear la fecha.',
      h('div', { style: { marginTop: '.5rem' } }, h('button', { perm: 'edit', class: 'btn btn--sm btn--ok', text: 'Confirmar reserva', onclick: () => setStatus(e, 'confirmada', reload) }))));
  }

  const services = e.services.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', {}, h('tr', {}, h('th', { text: 'Servicio' }), h('th', { class: 'right', text: 'Cant.' }), h('th', { class: 'right', text: 'Precio unit.' }), h('th', { class: 'right', text: 'Subtotal' }))),
    h('tbody', {}, e.services.map((s) => h('tr', {},
      h('td', {}, s.name, s.is_demo ? [' ', h('span', { class: 'badge badge--demo', text: 'demo' })] : null),
      h('td', { class: 'num right', text: s.quantity }), h('td', { class: 'num right', text: money(s.unit_price_cents) }),
      h('td', { class: 'num right', text: money(s.unit_price_cents * s.quantity) })))),
    h('tfoot', {}, h('tr', {}, h('td', { colspan: 3, text: 'Suma de servicios' }), h('td', { class: 'num right', text: money(e.services.reduce((a, s) => a + s.unit_price_cents * s.quantity, 0)) })))))
    : h('div', { class: 'card__body muted', text: 'No se asignaron servicios.' });

  const paymentsTable = e.payments.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table table--cards' },
    h('thead', {}, h('tr', {}, ['Fecha', 'Tipo', 'Método', 'Detalle', 'Importe', ''].map((t, i) => h('th', { class: i === 4 ? 'right' : '', text: t })))),
    h('tbody', {}, e.payments.map((p) => h('tr', {},
      h('td', { 'data-label': 'Fecha', class: 'nowrap', text: dateShort(p.payment_date) }),
      h('td', { 'data-label': 'Tipo', text: KINDS[p.kind] }),
      h('td', { 'data-label': 'Método', text: METHODS[p.method] }),
      h('td', { class: 'small' }, p.description || h('span', { class: 'muted', text: '—' }), h('div', { class: 'cell-sub', text: `Cargado por ${p.created_by_name || '—'} · ${dateTime(p.created_at)}` })),
      h('td', { 'data-label': 'Importe', class: `num right ${p.amount_cents < 0 ? 'money-due' : ''}`, text: money(p.amount_cents) }),
      h('td', { class: 'right nowrap' },
        h('a', { class: 'btn btn--sm btn--ghost', href: `#/reservas/${e.id}/recibo/${p.id}`, text: p.amount_cents < 0 ? 'Comprobante' : 'Recibo', 'aria-label': `Recibo del pago del ${dateShort(p.payment_date)}` }),
        h('button', { perm: 'edit', class: 'btn btn--sm btn--ghost', text: 'Editar', onclick: () => paymentDialog(e, reload, p) }),
        h('button', { perm: 'delete', class: 'btn btn--sm btn--ghost', text: 'Borrar', 'aria-label': `Borrar pago del ${dateShort(p.payment_date)}`,
          onclick: async () => {
            if (!await confirmDialog({ title: 'Borrar pago', message: `¿Borrar el pago de ${money(p.amount_cents)} del ${dateShort(p.payment_date)}? Usalo solo para corregir errores de carga.`, confirmText: 'Borrar', danger: true })) return;
            try { await api(`/api/admin/payments/${p.id}`, { method: 'DELETE' }); toast('Pago borrado.'); reload(); } catch (err) { toast(err.message, 'error'); }
          } })))))))
    : empty('Sin pagos registrados', 'Registrá la seña o el primer pago del cliente.');

  root.replaceChildren(h('div', { class: 'stack' },
    h('div', { class: 'page-head' },
      h('div', {}, h('a', { href: '#/reservas', class: 'small', text: '← Reservas' }),
        h('h2', { style: { fontSize: '1.4rem', margin: '.2rem 0' } }, `${e.event_type} · ${e.client_name} `, badge(e.status)),
        h('p', { text: `${dateLong(e.event_date)} · ${e.start_time} a ${e.end_time}${e.end_at.slice(0, 10) !== e.event_date ? ' (día siguiente)' : ''}` })),
      actions),
    alerts,
    h('div', { class: 'grid-2' },
      h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Datos del evento' })),
        h('div', { class: 'card__body' }, h('dl', { class: 'dl' },
          h('dt', { text: 'Tipo' }), h('dd', { text: e.event_type }),
          h('dt', { text: 'Fecha' }), h('dd', { text: dateLong(e.event_date) }),
          h('dt', { text: 'Horario' }), h('dd', { text: `${e.start_time} a ${e.end_time}` }),
          h('dt', { text: 'Invitados' }), h('dd', { text: e.guests }),
          h('dt', { text: 'Estado' }), h('dd', {}, badge(e.status)),
          h('dt', { text: 'Observaciones' }), h('dd', { style: { whiteSpace: 'pre-wrap' }, text: e.notes || '—' }),
          e.request ? [h('dt', { text: 'Origen' }), h('dd', {}, h('a', { href: `#/solicitudes/${e.request.id}`, text: `Solicitud web #${e.request.id}` }))] : null,
          h('dt', { text: 'Creada' }), h('dd', { text: dateTime(e.created_at) })))),
      h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Cliente' }), h('a', { class: 'small', href: `#/clientes/${e.client_id}`, text: 'Ver ficha' })),
        h('div', { class: 'card__body' }, h('dl', { class: 'dl' },
          h('dt', { text: 'Nombre' }), h('dd', { text: e.client_name }),
          h('dt', { text: 'Teléfono' }), h('dd', {}, h('a', { href: `tel:${e.client_phone.replace(/[^\d+]/g, '')}`, text: e.client_phone }),
            waAnchor(e.client_phone) ? [' · ', waAnchor(e.client_phone)] : null),
          h('dt', { text: 'Correo' }), h('dd', {}, e.client_email ? h('a', { href: `mailto:${e.client_email}`, text: e.client_email }) : '—'))))),
    h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Pagos' }),
      h('button', { perm: 'create', class: 'btn btn--accent', text: '+ Registrar pago', onclick: () => paymentDialog(e, reload) })),
      h('div', { class: 'card__body' },
        h('div', { class: 'money-summary' },
          h('div', {}, h('span', { text: 'Precio total' }), h('strong', { text: money(e.total_cents) })),
          h('div', {}, h('span', { text: 'Cobrado' }), h('strong', { class: 'money-ok', text: money(e.paid_cents) })),
          h('div', {}, h('span', { text: 'Saldo pendiente' }), h('strong', { class: e.balance_cents > 0 ? 'money-due' : 'money-ok', text: money(e.balance_cents) }))),
        h('div', { style: { marginTop: '.8rem' } }, progress(e.paid_cents, e.total_cents)),
        e.total_cents === 0 ? h('p', { class: 'muted small', style: { margin: '.6rem 0 0' }, text: 'Todavía no se cargó el precio total. Editá la reserva para indicarlo.' }) : null),
      paymentsTable),
    h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Servicios contratados' })), services),
  ));
}

async function setStatus(e, status, reload, extra = {}) {
  try {
    await api(`/api/admin/events/${e.id}/status`, { method: 'POST', body: { status, ...extra } });
    toast(`Estado actualizado: ${STATUS[status]}.`);
    reload();
    return true;
  } catch (err) {
    if (err.needsForce) {
      if (await confirmDialog({ title: 'Corregir evento finalizado', message: err.message, confirmText: 'Sí, corregir' })) return setStatus(e, status, reload, { ...extra, force: true });
      return false;
    }
    toast(err.message, 'error');
    return false;
  }
}

async function cancelEvent(e, reload) {
  const r = await confirmDialog({
    title: 'Cancelar reserva', danger: true, confirmText: 'Cancelar reserva',
    message: 'La fecha quedará liberada. Los pagos registrados se conservan en el historial; si devolvés dinero, registralo como "Ajuste / devolución".',
    input: { label: 'Motivo (opcional)', placeholder: 'Ej.: el cliente desistió' },
  });
  if (r) setStatus(e, 'cancelada', reload, { reason: r.value });
}

function statusDialog(e, reload) {
  const sel = select('status', STATUS, e.status, {});
  const note = h('div', { class: 'alert alert--info small', text: 'Confirmada y Finalizada bloquean la fecha. El sistema impide confirmar si el horario se superpone con otra reserva confirmada.' });
  const btn = h('button', { class: 'btn btn--primary', text: 'Guardar estado' });
  const m = modal({ title: 'Cambiar estado', width: '440px', body: h('div', { class: 'form' }, field('Nuevo estado', sel), note), footer: [h('button', { class: 'btn', text: 'Volver', onclick: () => m.close() }), btn] });
  btn.addEventListener('click', async () => {
    if (sel.value === 'cancelada') { m.close(); cancelEvent(e, reload); return; }
    const ok = await withBusy(btn, () => setStatus(e, sel.value, reload));
    if (ok) m.close();
  });
}

/* ------------------------------ Pagos ------------------------------ */

export function paymentDialog(e, reload, payment = null) {
  const balanceExcl = e.balance_cents + (payment ? payment.amount_cents : 0);
  const defaultKind = payment ? payment.kind : (e.paid_cents === 0 ? 'sena' : 'parcial');
  const amount = input('amount', { type: 'number', step: '0.01', inputmode: 'decimal', required: true, value: payment ? centsToInput(payment.amount_cents) : '' });
  const kind = select('kind', KINDS, defaultKind);
  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'alert alert--info small' }, `Saldo pendiente: `, h('strong', { style: { display: 'inline' }, text: money(balanceExcl) }), ` de ${money(e.total_cents)}.`),
    h('div', { class: 'form-grid' },
      field('Tipo de movimiento', kind, { required: true }),
      field('Importe ($)', amount, { required: true, hint: 'Los ajustes pueden ser negativos (devoluciones).' }),
      field('Fecha del pago', input('payment_date', { type: 'date', required: true, max: todayLocal(), value: payment ? payment.payment_date : todayLocal() }), { required: true }),
      field('Método de pago', select('method', METHODS, payment ? payment.method : 'efectivo'), { required: true }),
      field('Descripción u observación', h('textarea', { name: 'description', rows: 2, maxlength: 500, value: payment ? payment.description || '' : '' }), { span: 'span-2', hint: 'Obligatoria para ajustes.' })),
    balanceExcl > 0 ? h('button', { type: 'button', class: 'btn btn--sm', style: { justifySelf: 'start' }, text: `Completar saldo (${money(balanceExcl)})`,
      onclick: () => { amount.value = centsToInput(balanceExcl); kind.value = 'final'; } }) : null);
  const btn = h('button', { class: 'btn btn--primary', type: 'submit', text: payment ? 'Guardar cambios' : 'Registrar pago' });
  btn.setAttribute('form', 'payForm');
  form.id = 'payForm';
  const m = modal({ title: payment ? 'Editar pago' : `Registrar pago · Reserva #${e.id}`, body: form, footer: [h('button', { class: 'btn', type: 'button', text: 'Volver', onclick: () => m.close() }), btn] });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearErrors(form);
    const data = Object.fromEntries(new FormData(form));
    const n = Number(data.amount);
    if (!data.amount || !Number.isFinite(n) || n === 0) return showFormError(form, { message: 'Ingresá un importe válido.', field: 'amount' });
    if (n < 0 && data.kind !== 'ajuste') return showFormError(form, { message: 'Solo los ajustes pueden tener importe negativo.', field: 'amount' });
    if (n > 0 && Math.round(n * 100) > balanceExcl) return showFormError(form, { message: `El importe supera el saldo pendiente (${money(balanceExcl)}).`, field: 'amount' });
    if (data.kind === 'ajuste' && !data.description.trim()) return showFormError(form, { message: 'Describí el motivo del ajuste.', field: 'description' });
    await withBusy(btn, async () => {
      try {
        await api(payment ? `/api/admin/payments/${payment.id}` : `/api/admin/events/${e.id}/payments`, { method: payment ? 'PUT' : 'POST', body: data });
        toast(payment ? 'Pago actualizado.' : 'Pago registrado.');
        m.close();
        reload();
      } catch (err) { showFormError(form, err); }
    });
  });
}

/* ============================== FORMULARIO ============================== */

export async function renderForm(root, { id, query }) {
  const editing = Boolean(id);
  setTitle(editing ? `Editar reserva #${id}` : 'Nueva reserva');
  const [{ clients }, { services }, { settings }, current] = await Promise.all([
    api('/api/admin/clients'), api('/api/admin/services'), api('/api/admin/settings'),
    editing ? api(`/api/admin/events/${id}`).then((r) => r.event) : Promise.resolve(null),
  ]);
  const e = current || {
    event_date: query.get('date') || '', start_time: '21:00', end_time: '04:00', guests: '', status: 'presupuesto_enviado',
    total_price_cents: 0, notes: '', services: [], client_id: query.get('client') ? Number(query.get('client')) : '', event_type: '',
  };
  const types = settings.event_types.split(',').map((s) => s.trim()).filter(Boolean);

  /* Cliente */
  let newClient = !editing && clients.length === 0;
  const clientSel = select('client_id', { '': 'Elegí un cliente…', ...Object.fromEntries(clients.map((c) => [c.id, `${c.full_name} · ${c.phone}`])) }, e.client_id);
  const newClientBox = h('div', { class: 'form-grid' },
    field('Nombre y apellido', input('nc_full_name', { maxlength: 120 }), { required: true }),
    field('Teléfono', input('nc_phone', { type: 'tel', maxlength: 30 }), { required: true }),
    field('Correo (opcional)', input('nc_email', { type: 'email', maxlength: 120 }), { span: 'span-2' }));
  const existingBox = field('Cliente', clientSel, { required: true });
  const toggle = h('button', { type: 'button', class: 'btn btn--sm', style: { justifySelf: 'start' } });
  const syncClient = () => {
    existingBox.hidden = newClient;
    newClientBox.hidden = !newClient;
    toggle.textContent = newClient ? 'Elegir un cliente existente' : '+ Cargar cliente nuevo';
    toggle.hidden = clients.length === 0;
  };
  toggle.addEventListener('click', () => { newClient = !newClient; syncClient(); });
  syncClient();

  /* Servicios */
  const selected = new Map(e.services.map((s) => [s.service_id, s]));
  const serviceList = services.filter((s) => s.active || selected.has(s.id));
  const serviceRows = serviceList.map((s) => {
    const sel = selected.get(s.id);
    const chk = h('input', { type: 'checkbox', checked: Boolean(sel), 'aria-label': `Incluir ${s.name}` });
    const qty = h('input', { type: 'number', min: 1, step: 1, class: 'input', value: sel ? sel.quantity : (s.price_unit === 'invitado' ? (e.guests || 1) : 1), 'aria-label': `Cantidad de ${s.name}` });
    const price = h('input', { type: 'number', min: 0, step: '0.01', class: 'input', value: sel ? centsToInput(sel.unit_price_cents) : centsToInput(s.price_cents ?? 0), 'aria-label': `Precio unitario de ${s.name}` });
    const row = h('div', { class: `service-row${sel ? ' is-on' : ''}` }, chk,
      h('div', {}, h('div', { class: 'cell-main' }, s.name, s.is_demo ? [' ', h('span', { class: 'badge badge--demo', text: 'demo' })] : null, !s.active ? [' ', h('span', { class: 'badge badge--off', text: 'inactivo' })] : null),
        h('div', { class: 'cell-sub', text: s.price_cents != null ? `Precio de lista ${money(s.price_cents)} ${UNITS[s.price_unit]}` : `Sin precio de lista · ${UNITS[s.price_unit]}` })),
      h('div', { class: 'sr-extra', 'data-label': 'Cantidad' }, qty), h('div', { class: 'sr-extra', 'data-label': 'Precio unitario ($)' }, price));
    chk.addEventListener('change', () => row.classList.toggle('is-on', chk.checked));
    return { s, chk, qty, price, row };
  });
  const servicesTotal = () => serviceRows.filter((r) => r.chk.checked).reduce((a, r) => a + Math.round(Number(r.price.value || 0) * 100) * Number(r.qty.value || 1), 0);

  const totalInput = input('total_price', { type: 'number', min: 0, step: '0.01', inputmode: 'decimal', value: centsToInput(e.total_price_cents) });
  const availBox = h('div', { 'aria-live': 'polite' });

  const form = h('form', { class: 'stack', novalidate: true },
    h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Cliente' })),
      h('div', { class: 'card__body form' }, existingBox, newClientBox, toggle)),
    h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Evento' })),
      h('div', { class: 'card__body form' },
        h('div', { class: 'form-grid form-grid--3' },
          field('Tipo de evento', h('input', { name: 'event_type', list: 'eventTypes', required: true, maxlength: 60, value: e.event_type }), { required: true }),
          h('datalist', { id: 'eventTypes' }, types.map((t) => h('option', { value: t }))),
          field('Fecha', input('event_date', { type: 'date', required: true, value: e.event_date }), { required: true }),
          field('Invitados', input('guests', { type: 'number', min: 1, max: 5000, required: true, value: e.guests }), { required: true }),
          field('Hora de inicio', input('start_time', { type: 'time', required: true, value: e.start_time }), { required: true }),
          field('Hora de finalización', input('end_time', { type: 'time', required: true, value: e.end_time }), { required: true, hint: 'Si es menor que la de inicio, termina al día siguiente.' }),
          field('Estado', select('status', STATUS, e.status), { required: true })),
        availBox,
        field('Observaciones', h('textarea', { name: 'notes', rows: 3, maxlength: 2000, value: e.notes || '' })))),
    h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Servicios y precio' }),
      h('a', { href: '#/servicios', class: 'small', text: 'Administrar servicios' })),
      h('div', { class: 'card__body form' },
        serviceRows.length ? h('div', { class: 'service-rows' },
          h('div', { class: 'cell-sub sr-head', style: { display: 'grid', gridTemplateColumns: 'auto 1fr 90px 130px', gap: '.6rem', padding: '0 .7rem' } }, h('span', { style: { width: '17px' } }), h('span', { text: 'Servicio' }), h('span', { text: 'Cantidad' }), h('span', { text: 'Precio unit. ($)' })),
          serviceRows.map((r) => r.row)) : h('p', { class: 'muted', text: 'No hay servicios activos cargados.' }),
        h('div', { class: 'form-grid' },
          field('Precio total ($)', totalInput, { required: true, hint: 'Podés ajustarlo (descuentos, recargos).' }),
          h('div', { class: 'field', style: { alignSelf: 'end' } }, h('button', { type: 'button', class: 'btn', text: 'Calcular desde servicios',
            onclick: () => { totalInput.value = centsToInput(servicesTotal()); } }))))),
    h('div', { class: 'toolbar' }, h('span', { class: 'spacer' }),
      h('a', { class: 'btn', href: editing ? `#/reservas/${id}` : '#/reservas', text: 'Volver' }),
      h('button', { class: 'btn btn--primary', type: 'submit', text: editing ? 'Guardar cambios' : 'Crear reserva' })),
  );

  const checkAvailability = debounce(async () => {
    const f = form.elements;
    if (!f.event_date.value || !f.start_time.value || !f.end_time.value) { availBox.replaceChildren(); return; }
    try {
      const p = new URLSearchParams({ date: f.event_date.value, start: f.start_time.value, end: f.end_time.value });
      if (editing) p.set('exclude', id);
      const r = await api(`/api/admin/availability/check?${p}`);
      const out = [];
      if (r.blocking.length) {
        out.push(h('div', { class: 'alert alert--error' }, h('strong', { text: 'Horario ocupado por una reserva confirmada' }),
          r.blocking.map((c) => h('div', {}, h('a', { href: `#/reservas/${c.id}`, text: `#${c.id} ${c.event_type} · ${c.client_name} (${c.start_time}–${c.end_time})` })))));
      } else if (r.tentative.length) {
        out.push(h('div', { class: 'alert alert--warn' }, h('strong', { text: 'Hay otras reservas en trámite en ese horario' }),
          'No bloquean la fecha, pero solo una podrá confirmarse: ',
          r.tentative.map((c, i) => [i ? ', ' : '', h('a', { href: `#/reservas/${c.id}`, text: `#${c.id} ${c.client_name}` })])));
      } else {
        out.push(h('div', { class: 'alert alert--ok', text: '✓ El horario está disponible.' }));
      }
      availBox.replaceChildren(...out);
    } catch { availBox.replaceChildren(); }
  }, 300);
  ['event_date', 'start_time', 'end_time'].forEach((n) => form.elements[n].addEventListener('change', checkAvailability));
  checkAvailability();

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearErrors(form);
    const f = form.elements;
    const body = {
      event_type: f.event_type.value, event_date: f.event_date.value, start_time: f.start_time.value, end_time: f.end_time.value,
      guests: f.guests.value, status: f.status.value, notes: f.notes.value, total_price: f.total_price.value || 0,
      services: serviceRows.filter((r) => r.chk.checked).map((r) => ({ service_id: r.s.id, quantity: Number(r.qty.value) || 1, unit_price: r.price.value || 0 })),
    };
    if (newClient) body.new_client = { full_name: f.nc_full_name.value, phone: f.nc_phone.value, email: f.nc_email.value };
    else body.client_id = f.client_id.value;
    // Validación en el navegador (el servidor vuelve a validar todo)
    const errs = [];
    if (newClient && f.nc_full_name.value.trim().length < 3) errs.push(['nc_full_name', 'Ingresá el nombre del cliente.']);
    if (newClient && f.nc_phone.value.replace(/\D/g, '').length < 6) errs.push(['nc_phone', 'Ingresá un teléfono válido.']);
    if (!newClient && !body.client_id) errs.push(['client_id', 'Elegí un cliente.']);
    if (!body.event_type.trim()) errs.push(['event_type', 'Indicá el tipo de evento.']);
    if (!body.event_date) errs.push(['event_date', 'Elegí la fecha.']);
    if (!(Number(body.guests) >= 1)) errs.push(['guests', 'Indicá la cantidad de invitados.']);
    if (Number(body.total_price) < 0) errs.push(['total_price', 'El precio no puede ser negativo.']);
    if (errs.length) return showFormError(form, { message: errs[0][1], field: errs[0][0] });
    const btn = form.querySelector('button[type=submit]');
    await withBusy(btn, async () => {
      try {
        const r = await api(editing ? `/api/admin/events/${id}` : '/api/admin/events', { method: editing ? 'PUT' : 'POST', body });
        toast(editing ? 'Reserva actualizada.' : 'Reserva creada.');
        location.hash = `#/reservas/${r.event.id}`;
      } catch (err) {
        showFormError(form, err.field === 'full_name' ? { ...err, field: 'nc_full_name' } : err.field === 'phone' ? { ...err, field: 'nc_phone' } : err);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  });

  root.replaceChildren(h('div', { class: 'page-head' },
    h('div', {}, h('a', { href: editing ? `#/reservas/${id}` : '#/reservas', class: 'small', text: '← Volver' }),
      h('p', { text: editing ? `${e.event_type} · ${e.client_name}` : 'Cargá una reserva recibida por teléfono, WhatsApp o en persona.' }))), form);
}
