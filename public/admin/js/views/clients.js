import { h, api, money, badge, dateShort, dateTime, empty, setTitle, toast, modal, confirmDialog, field, input, clearErrors, showFormError, withBusy, debounce, limitNotice } from '../core.js';
import { waAnchor } from '../comms.js';

export function clientDialog(client, onSaved) {
  const c = client || {};
  const form = h('form', { class: 'form', id: 'clientForm', novalidate: true }, h('div', { class: 'form-grid' },
    field('Nombre y apellido', input('full_name', { required: true, maxlength: 120, value: c.full_name || '', autocomplete: 'off' }), { required: true, span: 'span-2' }),
    field('Teléfono', input('phone', { type: 'tel', required: true, maxlength: 30, value: c.phone || '' }), { required: true }),
    field('Correo electrónico', input('email', { type: 'email', maxlength: 120, value: c.email || '' })),
    field('DNI / CUIT', input('dni', { maxlength: 20, value: c.dni || '' })),
    field('Dirección', input('address', { maxlength: 200, value: c.address || '' })),
    field('Notas', h('textarea', { name: 'notes', rows: 3, maxlength: 2000, value: c.notes || '' }), { span: 'span-2' })));
  const btn = h('button', { class: 'btn btn--primary', type: 'submit', form: 'clientForm', text: client ? 'Guardar cambios' : 'Crear cliente' });
  let allowDuplicate = false;
  const m = modal({ title: client ? 'Editar cliente' : 'Nuevo cliente', body: form, footer: [h('button', { class: 'btn', type: 'button', text: 'Volver', onclick: () => m.close() }), btn] });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const data = Object.fromEntries(new FormData(form));
    if (data.full_name.trim().length < 3) return showFormError(form, { message: 'Ingresá el nombre y apellido.', field: 'full_name' });
    if (data.phone.replace(/\D/g, '').length < 6) return showFormError(form, { message: 'Ingresá un teléfono válido.', field: 'phone' });
    if (!client && allowDuplicate) data.allow_duplicate = true;
    await withBusy(btn, async () => {
      try {
        const r = await api(client ? `/api/admin/clients/${client.id}` : '/api/admin/clients', { method: client ? 'PUT' : 'POST', body: data });
        toast(client ? 'Cliente actualizado.' : 'Cliente creado.');
        m.close();
        onSaved(r.client);
      } catch (err) {
        if (err.existing_client && !client) {
          // Mismo teléfono que otro cliente: se ofrece abrir esa ficha o crear igual (si es otra persona)
          allowDuplicate = true;
          showFormError(form, { message: `${err.message} Si es la misma persona, abrí su ficha; si es otra, tocá "Crear de todos modos".`, field: 'phone' });
          form.querySelectorAll('.dup-link').forEach((x) => x.remove());
          const link = h('a', { class: 'btn btn--sm dup-link', href: `#/clientes/${err.existing_client.id}`, text: `Abrir la ficha de ${err.existing_client.full_name}`, onclick: () => m.close() });
          form.querySelector('.form-grid').after(link);
          return;
        }
        showFormError(form, err);
      }
    });
    // Después de withBusy (que devuelve el texto original al botón)
    if (!client) btn.textContent = allowDuplicate ? 'Crear de todos modos' : 'Crear cliente';
  });
  form.elements.phone.addEventListener('input', () => { allowDuplicate = false; btn.textContent = 'Crear cliente'; });
}

export async function renderList(root, { query }) {
  setTitle('Clientes');
  let q = query.get('q') || '';
  const box = h('div', { class: 'card' });
  async function load() {
    const res = await api(`/api/admin/clients?q=${encodeURIComponent(q)}`);
    const { clients } = res;
    if (!clients.length) {
      box.replaceChildren(q ? empty('Sin resultados', `No se encontraron clientes para "${q}".`)
        : empty('Todavía no hay clientes', 'Se crean al aprobar solicitudes o podés cargarlos a mano.', h('button', { class: 'btn btn--sm', text: 'Nuevo cliente', onclick: add })));
      return;
    }
    box.replaceChildren(...[limitNotice(res)].filter(Boolean), h('div', { class: 'table-wrap' }, h('table', { class: 'table table--cards' },
      h('thead', {}, h('tr', {}, ['Cliente', 'Contacto', 'Eventos', 'Último evento', 'Saldo'].map((t, i) => h('th', { class: i === 4 ? 'right' : '', text: t })))),
      h('tbody', {}, clients.map((c) => h('tr', { class: 'is-link', tabindex: '0', onclick: () => { location.hash = `#/clientes/${c.id}`; }, onkeydown: (k) => { if (k.key === 'Enter') location.hash = `#/clientes/${c.id}`; } },
        h('td', {}, h('div', { class: 'cell-main', text: c.full_name })),
        h('td', {}, h('div', { text: c.phone }), c.email ? h('div', { class: 'cell-sub', text: c.email }) : null),
        h('td', { 'data-label': 'Eventos', class: 'num', text: c.events_count }),
        h('td', { 'data-label': 'Último evento', class: 'hide-sm', text: c.last_event_date ? dateShort(c.last_event_date) : '—' }),
        h('td', { 'data-label': 'Saldo', class: `num right ${c.balance_cents > 0 ? 'money-due' : ''}`, text: c.balance_cents > 0 ? money(c.balance_cents) : '—' })))))));
  }
  const add = () => clientDialog(null, (c) => { location.hash = `#/clientes/${c.id}`; });
  root.replaceChildren(
    h('div', { class: 'toolbar' },
      h('div', { class: 'search' }, h('input', { class: 'input', type: 'search', placeholder: 'Buscar por nombre o teléfono…', value: q, 'aria-label': 'Buscar clientes',
        oninput: debounce((e) => { q = e.target.value.trim(); load(); }) })),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn--primary', text: '+ Nuevo cliente', onclick: add })),
    box);
  await load();
}

export async function renderDetail(root, { id }) {
  const { client: c } = await api(`/api/admin/clients/${id}`);
  setTitle(c.full_name);
  const reload = () => renderDetail(root, { id });
  const active = c.events.filter((e) => e.status !== 'cancelada');
  const total = active.reduce((a, e) => a + e.total_price_cents, 0);
  const paid = active.reduce((a, e) => a + e.paid_cents, 0);
  root.replaceChildren(h('div', { class: 'stack' },
    h('div', { class: 'page-head' },
      h('div', {}, h('a', { href: '#/clientes', class: 'small', text: '← Clientes' }), h('h2', { style: { fontSize: '1.4rem', margin: '.2rem 0' }, text: c.full_name }),
        h('p', { text: `Cliente desde ${dateTime(c.created_at).slice(0, 10)}` })),
      h('div', { class: 'toolbar', style: { margin: 0 } },
        h('a', { class: 'btn btn--primary', href: `#/reservas/nueva?client=${c.id}`, text: '+ Nueva reserva' }),
        h('button', { class: 'btn', text: 'Editar', onclick: () => clientDialog(c, reload) }),
        !c.events.length ? h('button', { perm: 'owner', class: 'btn btn--ghost', text: 'Eliminar', onclick: async () => {
          if (!await confirmDialog({ title: 'Eliminar cliente', message: `¿Eliminar a ${c.full_name}? Esta acción no se puede deshacer.`, confirmText: 'Eliminar', danger: true })) return;
          try { await api(`/api/admin/clients/${c.id}`, { method: 'DELETE' }); toast('Cliente eliminado.'); location.hash = '#/clientes'; } catch (err) { toast(err.message, 'error'); }
        } }) : null)),
    h('div', { class: 'grid-2' },
      h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Datos de contacto' })),
        h('div', { class: 'card__body' }, h('dl', { class: 'dl' },
          h('dt', { text: 'Teléfono' }), h('dd', {}, h('a', { href: `tel:${c.phone.replace(/[^\d+]/g, '')}`, text: c.phone }), waAnchor(c.phone) ? [' · ', waAnchor(c.phone)] : null),
          h('dt', { text: 'Correo' }), h('dd', {}, c.email ? h('a', { href: `mailto:${c.email}`, text: c.email }) : '—'),
          h('dt', { text: 'DNI / CUIT' }), h('dd', { text: c.dni || '—' }),
          h('dt', { text: 'Dirección' }), h('dd', { text: c.address || '—' }),
          h('dt', { text: 'Notas' }), h('dd', { style: { whiteSpace: 'pre-wrap' }, text: c.notes || '—' })))),
      h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Resumen' })),
        h('div', { class: 'card__body' }, h('div', { class: 'money-summary' },
          h('div', {}, h('span', { text: 'Contratado' }), h('strong', { text: money(total) })),
          h('div', {}, h('span', { text: 'Pagado' }), h('strong', { class: 'money-ok', text: money(paid) })),
          h('div', {}, h('span', { text: 'Saldo' }), h('strong', { class: total - paid > 0 ? 'money-due' : '', text: money(total - paid) }))),
        h('p', { class: 'muted small', style: { margin: '.8rem 0 0' }, text: `${c.events.length} evento(s) en total · ${c.requests.length} solicitud(es) web.` })))),
    h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Historial de eventos' })),
      c.events.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table table--cards' },
        h('thead', {}, h('tr', {}, ['Fecha', 'Evento', 'Estado', 'Total', 'Saldo'].map((t, i) => h('th', { class: i >= 3 ? 'right' : '', text: t })))),
        h('tbody', {}, c.events.map((e) => h('tr', { class: 'is-link', onclick: () => { location.hash = `#/reservas/${e.id}`; } },
          h('td', { 'data-label': 'Fecha', class: 'nowrap', text: `${dateShort(e.event_date)} ${e.start_time}` }),
          h('td', {}, h('a', { href: `#/reservas/${e.id}`, class: 'cell-main', text: e.event_type })),
          h('td', {}, badge(e.status)),
          h('td', { 'data-label': 'Total', class: 'num right', text: money(e.total_price_cents) }),
          h('td', { 'data-label': 'Saldo', class: `num right ${e.balance_cents > 0 && e.status !== 'cancelada' ? 'money-due' : ''}`, text: e.status === 'cancelada' ? '—' : money(e.balance_cents) }))))))
        : empty('Sin eventos', 'Este cliente todavía no tiene reservas.'))));
}
