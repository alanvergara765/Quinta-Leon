import { h, api, badge, dateShort, dateLong, dateTime, empty, setTitle, toast, modal, confirmDialog, field, input, select, clearErrors, showFormError, withBusy, money, STATUS, REQUEST_STATUS, limitNotice } from '../core.js';
import { businessSettings, whatsappDialog, templates, waAnchor } from '../comms.js';
import { refreshPendingBadge } from '../app.js';

export async function renderList(root, { query }) {
  setTitle('Solicitudes');
  let status = query.get('status') ?? 'pendiente';
  const box = h('div', { class: 'card' });
  const seg = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Estado' });

  async function load() {
    box.replaceChildren(h('div', { class: 'card__body' }, h('div', { class: 'skeleton' })));
    const res = await api(`/api/admin/requests${status ? `?status=${status}` : ''}`);
    const { requests, counts } = res;
    seg.replaceChildren(...[['pendiente', 'Pendientes'], ['aprobada', 'Aprobadas'], ['rechazada', 'Rechazadas'], ['', 'Todas']].map(([k, l]) => h('button', {
      type: 'button', class: status === k ? 'is-on' : '', 'aria-pressed': String(status === k),
      text: k ? `${l} (${counts[k] || 0})` : l, onclick: () => { status = k; load(); },
    })));
    if (!requests.length) {
      box.replaceChildren(empty(status === 'pendiente' ? 'No hay solicitudes pendientes' : 'No hay solicitudes', 'Las consultas enviadas desde la página web aparecerán aquí.'));
      return;
    }
    box.replaceChildren(...[limitNotice(res)].filter(Boolean), h('div', { class: 'table-wrap' }, h('table', { class: 'table table--cards' },
      h('thead', {}, h('tr', {}, ['Recibida', 'Solicitante', 'Evento', 'Fecha pedida', 'Invitados', 'Estado'].map((t) => h('th', { text: t })))),
      h('tbody', {}, requests.map((r) => h('tr', { class: 'is-link', tabindex: '0', onclick: () => { location.hash = `#/solicitudes/${r.id}`; }, onkeydown: (k) => { if (k.key === 'Enter') location.hash = `#/solicitudes/${r.id}`; } },
        h('td', { 'data-label': 'Recibida', class: 'cell-sub nowrap', text: dateTime(r.created_at) }),
        h('td', {}, h('div', { class: 'cell-main', text: r.full_name }), h('div', { class: 'cell-sub', text: r.phone })),
        h('td', { 'data-label': 'Evento', text: r.event_type }),
        h('td', { 'data-label': 'Fecha pedida', class: 'nowrap' }, dateShort(r.event_date), h('div', { class: 'cell-sub', text: `${r.start_time} · ${r.duration_hours} h` })),
        h('td', { 'data-label': 'Invitados', class: 'num', text: r.guests }),
        h('td', {}, badge(r.status))))))));
  }
  root.replaceChildren(h('div', { class: 'page-head' }, h('p', { text: 'Consultas recibidas desde el formulario web. Una solicitud no bloquea la fecha hasta que se confirma la reserva.' })),
    h('div', { class: 'toolbar' }, seg), box);
  await load();
}

export async function renderDetail(root, { id }) {
  const { request: r } = await api(`/api/admin/requests/${id}`);
  setTitle(`Solicitud #${r.id}`);
  const reload = () => renderDetail(root, { id });
  const alerts = [];
  if (r.status === 'pendiente' && r.blocking.length) {
    alerts.push(h('div', { class: 'alert alert--error' }, h('strong', { text: 'El horario pedido ya está ocupado por una reserva confirmada' }),
      r.blocking.map((c) => h('div', {}, h('a', { href: `#/reservas/${c.id}`, text: `#${c.id} ${c.event_type} · ${c.client_name} (${c.start_time}–${c.end_time})` }))),
      'Podés aprobarla cambiando la fecha u horario, o rechazarla.'));
  } else if (r.status === 'pendiente' && r.tentative.length) {
    alerts.push(h('div', { class: 'alert alert--warn' }, h('strong', { text: 'Hay reservas en trámite para ese horario' }),
      r.tentative.map((c) => h('div', {}, h('a', { href: `#/reservas/${c.id}`, text: `#${c.id} ${c.client_name} · ${STATUS[c.status]}` })))));
  }
  const actions = r.status === 'pendiente' ? [
    h('button', { class: 'btn btn--ok', text: 'Aprobar y crear reserva', onclick: () => approveDialog(r) }),
    h('button', { class: 'btn btn--danger', text: 'Rechazar', onclick: async () => {
      const res = await confirmDialog({ title: 'Rechazar solicitud', message: 'La solicitud quedará como rechazada. Recordá avisarle al cliente.', confirmText: 'Rechazar', danger: true, input: { label: 'Motivo (uso interno, opcional)', placeholder: 'Ej.: fecha no disponible' } });
      if (!res) return;
      try { await api(`/api/admin/requests/${r.id}/reject`, { method: 'POST', body: { reason: res.value } }); toast('Solicitud rechazada.'); refreshPendingBadge(); reload(); } catch (err) { toast(err.message, 'error'); }
    } }),
  ] : r.status === 'rechazada' ? [
    h('button', { class: 'btn', text: 'Volver a pendiente', onclick: async () => { try { await api(`/api/admin/requests/${r.id}/reopen`, { method: 'POST' }); toast('Solicitud reabierta.'); reload(); } catch (err) { toast(err.message, 'error'); } } }),
    h('button', { perm: 'owner', class: 'btn btn--ghost', text: 'Eliminar', onclick: async () => {
      if (!await confirmDialog({ title: 'Eliminar solicitud', message: 'Se eliminará definitivamente.', confirmText: 'Eliminar', danger: true })) return;
      try { await api(`/api/admin/requests/${r.id}`, { method: 'DELETE' }); toast('Solicitud eliminada.'); location.hash = '#/solicitudes'; } catch (err) { toast(err.message, 'error'); }
    } }),
  ] : [r.event_id ? h('a', { class: 'btn btn--primary', href: `#/reservas/${r.event_id}`, text: 'Ver reserva creada' }) : null];

  root.replaceChildren(h('div', { class: 'stack' },
    h('div', { class: 'page-head' },
      h('div', {}, h('a', { href: '#/solicitudes', class: 'small', text: '← Solicitudes' }),
        h('h2', { style: { fontSize: '1.4rem', margin: '.2rem 0' } }, `${r.event_type} · ${r.full_name} `, badge(r.status)),
        h('p', { text: `Recibida el ${dateTime(r.created_at)}` })),
      h('div', { class: 'toolbar', style: { margin: 0 } },
        h('button', { class: 'btn btn--ok', text: 'Responder por WhatsApp', onclick: async () => {
          try {
            const biz = await businessSettings();
            const options = [{ key: 'received', label: 'Solicitud recibida', text: templates.requestReceived(r, biz) },
              { key: 'unavailable', label: 'Fecha no disponible', text: templates.requestUnavailable(r, biz) }];
            whatsappDialog({ phone: r.phone, name: r.full_name, options, initial: r.status === 'pendiente' && r.blocking.length ? 'unavailable' : 'received' });
          } catch (err) { toast(err.message, 'error'); }
        } }),
        actions)),
    alerts,
    h('div', { class: 'grid-2' },
      h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Evento solicitado' })),
        h('div', { class: 'card__body' }, h('dl', { class: 'dl' },
          h('dt', { text: 'Tipo' }), h('dd', { text: r.event_type }),
          h('dt', { text: 'Fecha' }), h('dd', { text: dateLong(r.event_date) }),
          h('dt', { text: 'Horario' }), h('dd', { text: `${r.start_time} a ${r.end_time} (${r.duration_hours} h aprox.)` }),
          h('dt', { text: 'Invitados' }), h('dd', { text: r.guests }),
          h('dt', { text: 'Servicios' }), h('dd', { text: r.services.map((s) => s.name).join(', ') || 'Ninguno indicado' }),
          h('dt', { text: 'Comentarios' }), h('dd', { style: { whiteSpace: 'pre-wrap' }, text: r.comments || '—' }),
          r.admin_notes ? [h('dt', { text: 'Notas internas' }), h('dd', { text: r.admin_notes })] : null))),
      h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Contacto' })),
        h('div', { class: 'card__body' }, h('dl', { class: 'dl' },
          h('dt', { text: 'Nombre' }), h('dd', { text: r.full_name }),
          h('dt', { text: 'Teléfono' }), h('dd', {}, h('a', { href: `tel:${r.phone.replace(/[^\d+]/g, '')}`, text: r.phone }), waAnchor(r.phone) ? [' · ', waAnchor(r.phone)] : null),
          h('dt', { text: 'Correo' }), h('dd', {}, r.email ? h('a', { href: `mailto:${r.email}`, text: r.email }) : '—')),
          r.status === 'pendiente' && r.matching_clients.length ? h('div', { class: 'alert alert--info small', style: { marginTop: '1rem' } },
            h('strong', { text: 'Posible cliente ya registrado' }), r.matching_clients.map((c) => h('div', {}, h('a', { href: `#/clientes/${c.id}`, text: `${c.full_name} · ${c.phone}` })))) : null))),
  ));
}

async function approveDialog(r) {
  const { services } = await api('/api/admin/services');
  const reqServiceIds = new Set(r.services.map((s) => s.id));
  const suggested = services.filter((s) => reqServiceIds.has(s.id)).reduce((a, s) => a + (s.price_cents || 0) * (s.price_unit === 'invitado' ? r.guests : 1), 0);
  const clientOptions = { '': `Crear cliente nuevo: ${r.full_name}` };
  r.matching_clients.forEach((c) => { clientOptions[c.id] = `Usar existente: ${c.full_name} · ${c.phone}`; });
  const form = h('form', { class: 'form', id: 'approveForm', novalidate: true },
    h('p', { class: 'muted small', text: 'Se creará una reserva con los datos de la solicitud. Podés ajustarlos ahora o editarlos después.' }),
    h('div', { class: 'form-grid' },
      field('Cliente', select('client_id', clientOptions, r.matching_clients.length ? r.matching_clients[0].id : ''), { span: 'span-2' }),
      field('Fecha', input('event_date', { type: 'date', value: r.event_date, required: true }), { required: true }),
      field('Invitados', input('guests', { type: 'number', min: 1, value: r.guests, required: true }), { required: true }),
      field('Hora de inicio', input('start_time', { type: 'time', value: r.start_time, required: true }), { required: true }),
      field('Hora de finalización', input('end_time', { type: 'time', value: r.end_time, required: true }), { required: true }),
      field('Estado inicial', select('status', { presupuesto_enviado: STATUS.presupuesto_enviado, sena_pendiente: STATUS.sena_pendiente, confirmada: STATUS.confirmada, solicitud_pendiente: STATUS.solicitud_pendiente }, 'presupuesto_enviado'), { hint: 'Solo "Confirmada" bloquea la fecha.' }),
      field('Precio total ($)', input('total_price', { type: 'number', min: 0, step: '0.01', value: suggested ? String(suggested / 100) : '' }),
        { hint: suggested ? `Sugerido según precios de lista: ${money(suggested)}` : 'Podés completarlo más tarde.' })));
  const btn = h('button', { class: 'btn btn--primary', type: 'submit', form: 'approveForm', text: 'Crear reserva' });
  const m = modal({ title: `Aprobar solicitud #${r.id}`, body: form, footer: [h('button', { class: 'btn', type: 'button', text: 'Volver', onclick: () => m.close() }), btn] });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearErrors(form);
    const data = Object.fromEntries(new FormData(form));
    if (!data.client_id) delete data.client_id;
    if (!data.total_price) data.total_price = 0;
    await withBusy(btn, async () => {
      try {
        const res = await api(`/api/admin/requests/${r.id}/approve`, { method: 'POST', body: data });
        toast('Reserva creada a partir de la solicitud.');
        m.close();
        refreshPendingBadge();
        location.hash = `#/reservas/${res.event.id}`;
      } catch (err) { showFormError(form, err); }
    });
  });
}
