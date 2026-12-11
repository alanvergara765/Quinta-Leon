import { h, api, money, empty, setTitle, toast, modal, confirmDialog, field, input, select, clearErrors, showFormError, withBusy, centsToInput, UNITS } from '../core.js';

function serviceDialog(s, reload) {
  const form = h('form', { class: 'form', id: 'svcForm', novalidate: true }, h('div', { class: 'form-grid' },
    field('Nombre', input('name', { required: true, maxlength: 80, value: s ? s.name : '' }), { required: true, span: 'span-2' }),
    field('Descripción', h('textarea', { name: 'description', rows: 3, maxlength: 500, value: s ? s.description || '' : '' }), { span: 'span-2', hint: 'Se muestra en la página pública.' }),
    field('Precio de lista ($)', input('price', { type: 'number', min: 0, step: '0.01', value: s ? centsToInput(s.price_cents) : '' }), { hint: 'Opcional. Uso interno: no se publica.' }),
    field('Unidad de precio', select('price_unit', UNITS, s ? s.price_unit : 'evento')),
    field('Orden', input('sort_order', { type: 'number', min: 0, value: s ? s.sort_order : 0 })),
    h('div', { class: 'field', style: { alignSelf: 'end', gap: '.6rem' } },
      h('label', { class: 'check-inline' }, h('input', { type: 'checkbox', name: 'active', checked: s ? Boolean(s.active) : true }), 'Activo (visible y asignable)'),
      h('label', { class: 'check-inline' }, h('input', { type: 'checkbox', name: 'is_demo', checked: s ? Boolean(s.is_demo) : false }), 'Dato de demostración'))));
  const btn = h('button', { class: 'btn btn--primary', type: 'submit', form: 'svcForm', text: s ? 'Guardar cambios' : 'Crear servicio' });
  const m = modal({ title: s ? 'Editar servicio' : 'Nuevo servicio', body: form, footer: [h('button', { class: 'btn', type: 'button', text: 'Volver', onclick: () => m.close() }), btn] });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const f = form.elements;
    if (!f.name.value.trim()) return showFormError(form, { message: 'Ingresá el nombre del servicio.', field: 'name' });
    if (f.price.value && Number(f.price.value) < 0) return showFormError(form, { message: 'El precio no puede ser negativo.', field: 'price' });
    const body = { name: f.name.value, description: f.description.value, price: f.price.value, price_unit: f.price_unit.value, sort_order: f.sort_order.value || 0, active: f.active.checked, is_demo: f.is_demo.checked };
    await withBusy(btn, async () => {
      try {
        await api(s ? `/api/admin/services/${s.id}` : '/api/admin/services', { method: s ? 'PUT' : 'POST', body });
        toast(s ? 'Servicio actualizado.' : 'Servicio creado.');
        m.close();
        reload();
      } catch (err) { showFormError(form, err); }
    });
  });
}

export async function render(root) {
  setTitle('Servicios');
  const { services } = await api('/api/admin/services');
  const reload = () => render(root);
  const anyDemo = services.some((s) => s.is_demo);
  const toggle = async (s) => {
    try {
      await api(`/api/admin/services/${s.id}`, { method: 'PUT', body: { ...s, price: centsToInput(s.price_cents), active: !s.active, is_demo: Boolean(s.is_demo) } });
      toast(s.active ? 'Servicio desactivado.' : 'Servicio activado.');
      reload();
    } catch (err) { toast(err.message, 'error'); }
  };
  root.replaceChildren(h('div', { class: 'stack' },
    h('div', { class: 'page-head' }, h('p', { text: 'Servicios que ofrece el salón. Los activos se muestran en la web y se pueden asignar a las reservas.' }),
      h('button', { perm: 'create', class: 'btn btn--primary', text: '+ Nuevo servicio', onclick: () => serviceDialog(null, reload) })),
    anyDemo ? h('div', { class: 'alert alert--warn' }, h('strong', { text: 'Hay servicios de demostración' }),
      'Los servicios marcados como "demo" son ejemplos: editalos con los servicios reales de Quinta León (y desmarcá "Dato de demostración"), o desactivalos.') : null,
    h('div', { class: 'card' }, services.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table table--cards' },
      h('thead', {}, h('tr', {}, ['Servicio', 'Precio de lista', 'Uso', 'Estado', ''].map((t) => h('th', { text: t })))),
      h('tbody', {}, services.map((s) => h('tr', {},
        h('td', {}, h('div', { class: 'cell-main' }, s.name, s.is_demo ? [' ', h('span', { class: 'badge badge--demo', text: 'demo' })] : null),
          s.description ? h('div', { class: 'cell-sub', text: s.description }) : null),
        h('td', { 'data-label': 'Precio', class: 'num', text: s.price_cents != null ? `${money(s.price_cents)} ${UNITS[s.price_unit]}` : '—' }),
        h('td', { 'data-label': 'Usado en', class: 'num', text: `${s.usage_count} reserva(s)` }),
        h('td', {}, s.active ? h('span', { class: 'badge st-confirmada', text: 'Activo' }) : h('span', { class: 'badge badge--off', text: 'Inactivo' })),
        h('td', { class: 'right nowrap' },
          h('button', { perm: 'edit', class: 'btn btn--sm btn--ghost', text: 'Editar', onclick: () => serviceDialog(s, reload) }),
          h('button', { perm: 'edit', class: 'btn btn--sm btn--ghost', text: s.active ? 'Desactivar' : 'Activar', onclick: () => toggle(s) }),
          !s.usage_count ? h('button', { perm: 'delete', class: 'btn btn--sm btn--ghost', text: 'Eliminar', onclick: async () => {
            if (!await confirmDialog({ title: 'Eliminar servicio', message: `¿Eliminar "${s.name}"?`, confirmText: 'Eliminar', danger: true })) return;
            try { await api(`/api/admin/services/${s.id}`, { method: 'DELETE' }); toast('Servicio eliminado.'); reload(); } catch (err) { toast(err.message, 'error'); }
          } }) : null)))))) : empty('No hay servicios', 'Agregá los servicios que ofrece el salón.')),
  ));
}
