import { h, api, empty, setTitle, toast, modal, confirmDialog, field, input, clearErrors, showFormError, withBusy, dateTime, can } from '../core.js';
import { forgetBusinessSettings } from '../comms.js';

const FIELDS = [
  ['business_name', 'Nombre del salón', { required: true }],
  ['tagline', 'Frase de presentación', { hint: 'Aparece debajo del nombre en la portada.' }],
  ['about_text', 'Descripción del salón (sección "Nosotros")', { textarea: true, span: 'span-2', hint: 'Separá párrafos con una línea en blanco.' }],
  ['address', 'Dirección', {}],
  ['city', 'Localidad', {}],
  ['phone', 'Teléfono', {}],
  ['whatsapp', 'WhatsApp (con código de país)', { hint: 'Ej.: +54 9 381 555-1234' }],
  ['email', 'Correo electrónico', {}],
  ['opening_hours', 'Horario de atención', { hint: 'Ej.: Lunes a viernes de 9 a 18 h' }],
  ['capacity', 'Capacidad', { hint: 'Ej.: Hasta 200 personas' }],
  ['instagram', 'Instagram (enlace https://)', {}],
  ['facebook', 'Facebook (enlace https://)', {}],
  ['maps_url', 'Mapa (enlace de Google Maps)', { span: 'span-2', hint: 'En Google Maps: Compartir → Insertar un mapa → copiar solo la dirección que empieza con https://www.google.com/maps/embed…' }],
  ['event_types', 'Tipos de evento (separados por coma)', { span: 'span-2' }],
  ['min_gap_hours', 'Margen mínimo entre eventos confirmados (horas)', { type: 'number', hint: 'Tiempo para limpieza/armado entre un evento y otro. 0 = sin margen.' }],
];

function businessCard(settings) {
  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'form-grid' }, FIELDS.map(([k, label, o]) => {
      const ctrl = o.textarea ? h('textarea', { name: k, rows: 5, value: settings[k] || '' })
        : input(k, { value: settings[k] || '', type: o.type || 'text', min: o.type === 'number' ? 0 : null, step: o.type === 'number' ? '0.5' : null });
      return field(label, ctrl, { hint: o.hint, span: o.span, required: o.required });
    })),
    h('div', { class: 'toolbar', style: { margin: 0 } }, h('span', { class: 'spacer' }), h('button', { perm: 'admin', class: 'btn btn--primary', type: 'submit', text: 'Guardar datos del negocio' })));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const body = Object.fromEntries(new FormData(form));
    if (!body.business_name.trim()) return showFormError(form, { message: 'El nombre del salón es obligatorio.', field: 'business_name' });
    await withBusy(form.querySelector('button[type=submit]'), async () => {
      try { await api('/api/admin/settings', { method: 'PUT', body }); forgetBusinessSettings(); toast('Datos guardados. Ya se ven en la página pública.'); } catch (err) { showFormError(form, err); }
    });
  });
  const missing = ['about_text', 'address', 'phone', 'whatsapp', 'email', 'capacity', 'opening_hours'].filter((k) => !settings[k]);
  return h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Datos del negocio' }), h('a', { href: '/', target: '_blank', rel: 'noopener', class: 'small', text: 'Ver sitio ↗' })),
    h('div', { class: 'card__body stack' },
      missing.length ? h('div', { class: 'alert alert--warn' }, h('strong', { text: 'Faltan datos para la página pública' }),
        `Completá: ${missing.map((k) => FIELDS.find((f) => f[0] === k)[1]).join(', ')}. Mientras tanto se muestra "A confirmar".`) : null,
      form));
}

async function galleryCard() {
  const { images } = await api('/api/admin/gallery');
  const card = h('div', { class: 'card' });
  const reload = async () => card.replaceWith(await galleryCard());
  const fileI = h('input', { type: 'file', name: 'image', accept: 'image/jpeg,image/png,image/webp', required: true });
  const capI = input('caption', { maxlength: 160, placeholder: 'Ej.: Salón principal' });
  const form = h('form', { class: 'form-grid', novalidate: true },
    field('Foto (JPG, PNG o WEBP, hasta 4 MB)', fileI), field('Descripción (opcional)', capI),
    h('div', { class: 'span-all' }, h('button', { perm: 'admin', class: 'btn btn--accent', type: 'submit', text: 'Subir foto' })));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!fileI.files.length) { toast('Elegí una imagen.', 'error'); return; }
    if (fileI.files[0].size > 4 * 1024 * 1024) { toast('La imagen supera los 4 MB. Reducí su tamaño e intentá de nuevo.', 'error'); return; }
    const fd = new FormData(form);
    await withBusy(form.querySelector('button'), async () => {
      try { await api('/api/admin/gallery', { method: 'POST', form: fd }); toast('Foto subida.'); reload(); } catch (err) { toast(err.message, 'error'); }
    });
  });
  card.append(h('div', { class: 'card__head' }, h('h2', { text: 'Galería de fotos' }), h('span', { class: 'muted small', text: 'Reemplaza las imágenes provisionales del sitio' })),
    h('div', { class: 'card__body stack' },
      images.length ? null : h('div', { class: 'alert alert--info', text: 'Todavía no hay fotos reales: el sitio muestra imágenes provisionales identificadas como tales. La primera foto se usa también en la portada.' }),
      form,
      images.length ? h('div', { class: 'thumbs' }, images.map((img) => {
        const cap = h('input', { class: 'input', value: img.caption || '', maxlength: 160, 'aria-label': 'Descripción' });
        const ord = h('input', { class: 'input', type: 'number', min: 0, inputmode: 'numeric', value: img.sort_order, 'aria-label': 'Orden' });
        return h('div', { class: 'thumb' }, h('img', { src: img.url, alt: img.caption || 'Foto de la galería', loading: 'lazy' }),
          h('div', { class: 'thumb__body' },
            h('label', { class: 'thumb__label' }, h('span', { text: 'Descripción' }), cap),
            h('div', { class: 'thumb__row' }, h('label', { class: 'thumb__label thumb__order', title: 'Las fotos se muestran de menor a mayor número' }, h('span', { text: 'Orden' }), ord),
            h('button', { perm: 'admin', class: 'btn btn--sm', text: 'Guardar', onclick: async () => { try { await api(`/api/admin/gallery/${img.id}`, { method: 'PUT', body: { caption: cap.value, sort_order: ord.value || 0 } }); toast('Foto actualizada.'); } catch (err) { toast(err.message, 'error'); } } }),
            h('button', { perm: 'admin', class: 'btn btn--sm btn--danger', text: 'Quitar', onclick: async () => {
              if (!await confirmDialog({ title: 'Quitar foto', message: 'La foto se eliminará del sitio.', confirmText: 'Quitar', danger: true })) return;
              try { await api(`/api/admin/gallery/${img.id}`, { method: 'DELETE' }); toast('Foto eliminada.'); reload(); } catch (err) { toast(err.message, 'error'); }
            } }))));
      })) : null));
  return card;
}

/* Usuarios del panel: permisos y acceso temporal */
const PERMS = [
  ['create', 'Crear', 'Cargar reservas, clientes, pagos y servicios; aprobar solicitudes.'],
  ['edit', 'Modificar', 'Editar datos, cambiar estados, cancelar reservas, rechazar solicitudes.'],
  ['delete', 'Borrar', 'Eliminar reservas, pagos, clientes, servicios y solicitudes.'],
  ['admin', 'Configuración y usuarios', 'Cambiar los datos del sitio, las fotos y los usuarios del panel.'],
];
const PRESETS = [['Solo ver', []], ['Ver, crear y modificar', ['create', 'edit']], ['Todo', ['create', 'edit', 'delete', 'admin']]];
const QUICK_TIMES = [['30 min', 30], ['1 h', 60], ['2 h', 120], ['8 h', 480], ['24 h', 1440]];

function permSummary(perms) {
  if (!perms.length) return 'Solo ver';
  if (perms.length === 4) return 'Todo';
  return `Ver, ${PERMS.filter(([k]) => perms.includes(k)).map(([, l]) => l.toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' y $1')}`;
}

function timeLeft(ms) {
  const min = Math.ceil(ms / 60000);
  const hh = Math.floor(min / 60);
  const mm = min % 60;
  return hh ? `${hh} h${mm ? ` ${mm} min` : ''}` : `${mm} min`;
}

function userDialog(u, reload, skew) {
  const isNew = !u;
  const wasTemp = Boolean(u && u.expires_at);
  const checks = PERMS.map(([k, label, desc]) => h('label', { class: 'perm-check' },
    h('input', { type: 'checkbox', name: 'perm', value: k, checked: u ? u.permissions.includes(k) : false }),
    h('span', {}, h('strong', { text: label }), h('small', { text: desc }))));
  const setPerms = (list) => checks.forEach((c) => { c.querySelector('input').checked = list.includes(c.querySelector('input').value); });
  const presetBar = h('div', { class: 'chips' }, h('span', { class: 'small muted', text: 'Rápido:' }),
    PRESETS.map(([label, list]) => h('button', { type: 'button', class: 'chip', text: label, onclick: () => setPerms(list) })));

  const hoursI = input('hours', { type: 'number', min: 0, max: 24, inputmode: 'numeric', value: wasTemp ? '' : 2 });
  const minsI = input('minutes', { type: 'number', min: 0, max: 59, inputmode: 'numeric', value: wasTemp ? '' : 0 });
  const setTime = (total) => { hoursI.value = Math.floor(total / 60); minsI.value = total % 60; };
  if (wasTemp) setTime(Math.min(1440, Math.max(1, Math.round((u.expires_at - (Date.now() + skew)) / 60000))));
  const tempBox = h('div', { class: 'temp-box' },
    h('div', { class: 'form-grid' }, field('Horas', hoursI), field('Minutos', minsI)),
    h('div', { class: 'chips' }, QUICK_TIMES.map(([label, total]) => h('button', { type: 'button', class: 'chip', text: label, onclick: () => setTime(total) }))),
    h('p', { class: 'small muted', style: { margin: 0 }, text: 'Máximo 24 horas. El tiempo empieza a contar cuando tocás Guardar; al terminar, el usuario sale del panel y ya no puede entrar.' }));
  const accessSel = h('select', { name: 'access' }, h('option', { value: 'temp', text: 'Temporal (de 1 minuto a 24 horas)' }), h('option', { value: 'perm', text: 'Permanente (sin vencimiento)' }));
  accessSel.value = isNew || wasTemp ? 'temp' : 'perm';

  const pwHint = h('small', { class: 'field__hint' });
  const pw = input('password', { type: 'text', autocomplete: 'new-password', placeholder: isNew ? '' : 'Dejala vacía para no cambiarla' });
  const syncAccess = () => {
    const temp = accessSel.value === 'temp';
    tempBox.hidden = !temp;
    pwHint.textContent = temp ? 'Mínimo 5 caracteres (ej.: 12345). Como el acceso vence solo, se permite una contraseña simple.'
      : 'Mínimo 10 caracteres, con letras y números.';
  };
  accessSel.addEventListener('change', syncAccess);
  syncAccess();

  const form = h('form', { class: 'form', id: 'userForm', novalidate: true },
    field('Nombre', input('full_name', { required: true, maxlength: 80, value: u ? u.full_name : '' }), { required: true }),
    isNew ? field('Usuario', input('username', { required: true, maxlength: 40, autocomplete: 'off', autocapitalize: 'none' }), { required: true, hint: 'Con este nombre entra al panel. Letras, números, punto o guion.' }) : null,
    h('fieldset', { class: 'perm-set' }, h('legend', { text: 'Qué puede hacer' }), presetBar,
      h('label', { class: 'perm-check is-fixed' }, h('input', { type: 'checkbox', checked: true, disabled: true }),
        h('span', {}, h('strong', { text: 'Ver' }), h('small', { text: 'Siempre: puede ver todo el panel, incluidos pagos y clientes.' }))),
      checks),
    field('Tiempo de acceso', accessSel),
    tempBox,
    field(isNew ? 'Contraseña' : 'Nueva contraseña', h('div', { class: 'stack-xs' }, pw, pwHint), { required: isNew }));

  const btn = h('button', { class: 'btn btn--primary', type: 'submit', form: 'userForm', text: isNew ? 'Crear usuario' : 'Guardar cambios' });
  const m = modal({ title: isNew ? 'Nuevo usuario del panel' : `Editar a ${u.full_name}`, width: '520px', body: form, footer: [h('button', { class: 'btn', type: 'button', text: 'Volver', onclick: () => m.close() }), btn] });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const f = form.elements;
    const temporary = accessSel.value === 'temp';
    const total = (Number(hoursI.value) || 0) * 60 + (Number(minsI.value) || 0);
    if (!f.full_name.value.trim()) return showFormError(form, { message: 'Escribí el nombre.', field: 'full_name' });
    if (isNew && !f.username.value.trim()) return showFormError(form, { message: 'Escribí el nombre de usuario.', field: 'username' });
    if (temporary && (total < 1 || total > 1440 || !Number.isInteger(total))) return showFormError(form, { message: 'El tiempo de acceso debe ser de 1 minuto a 24 horas.', field: 'hours' });
    if (isNew && !pw.value) return showFormError(form, { message: 'Escribí una contraseña.', field: 'password' });
    const body = {
      full_name: f.full_name.value, permissions: checks.map((c) => c.querySelector('input')).filter((i) => i.checked).map((i) => i.value),
      temporary, access_minutes: temporary ? total : null,
    };
    if (isNew) body.username = f.username.value.trim();
    if (pw.value) body.password = pw.value;
    await withBusy(btn, async () => {
      try {
        await api(isNew ? '/api/admin/users' : `/api/admin/users/${u.id}`, { method: isNew ? 'POST' : 'PUT', body });
        toast(isNew ? 'Usuario creado.' : 'Usuario actualizado. Si tenía la sesión abierta, tiene que volver a entrar.');
        m.close();
        reload();
      } catch (err) { showFormError(form, err); }
    });
  });
}

async function usersCard() {
  const [{ users, now }, { user: me }] = await Promise.all([api('/api/admin/users'), api('/api/admin/me')]);
  const skew = (now || Date.now()) - Date.now();
  const card = h('div', { class: 'card' });
  const reload = async () => card.replaceWith(await usersCard());
  const admin = can('admin');
  const row = (u) => {
    const left = u.expires_at ? u.expires_at - (Date.now() + skew) : null;
    const expired = left !== null && left <= 0;
    let status;
    if (!u.active) status = h('span', { class: 'badge badge--off', text: 'Inactivo' });
    else if (expired) status = h('span', { class: 'badge badge--off', text: 'Acceso vencido' });
    else if (left !== null) status = h('span', { class: 'badge st-sena_pendiente', text: `Temporal · ${timeLeft(left)}` });
    else status = h('span', { class: 'badge st-confirmada', text: 'Activo' });
    const isMe = u.id === me.id;
    return h('li', { class: 'user-row' },
      h('div', { class: 'grow' }, h('div', { class: 'cell-main' }, u.full_name, isMe ? h('span', { class: 'muted small', text: ' (vos)' }) : null),
        h('div', { class: 'cell-sub', text: `Usuario: ${u.username} · Permisos: ${permSummary(u.permissions)}` }),
        h('div', { class: 'cell-sub', text: `Último ingreso: ${u.last_login_at ? dateTime(u.last_login_at) : 'nunca'}` })),
      status,
      !isMe && admin ? h('div', { class: 'user-row__actions' },
        h('button', { class: 'btn btn--sm', text: expired ? 'Renovar' : 'Editar', onclick: () => userDialog(u, reload, skew) }),
        h('button', { class: 'btn btn--sm btn--ghost', text: u.active ? 'Desactivar' : 'Activar', onclick: async () => {
          try { await api(`/api/admin/users/${u.id}/active`, { method: 'PUT', body: { active: !u.active } }); toast('Usuario actualizado.'); reload(); } catch (err) { toast(err.message, 'error'); }
        } }),
        h('button', { class: 'btn btn--sm btn--ghost', text: 'Borrar', onclick: async () => {
          if (!await confirmDialog({ title: 'Borrar usuario', message: `¿Borrar el usuario "${u.username}"? Ya no va a poder entrar. Los pagos que haya cargado quedan registrados.`, confirmText: 'Borrar', danger: true })) return;
          try { await api(`/api/admin/users/${u.id}`, { method: 'DELETE' }); toast('Usuario borrado.'); reload(); } catch (err) { toast(err.message, 'error'); }
        } })) : null);
  };
  card.append(h('div', { class: 'card__head' }, h('h2', { text: 'Usuarios del panel' }),
    h('button', { perm: 'admin', class: 'btn btn--sm', text: '+ Nuevo usuario', onclick: () => userDialog(null, reload, skew) })),
    users.length ? h('ul', { class: 'list' }, users.map(row)) : empty('Sin usuarios'));
  return card;
}

function passwordCard() {
  const form = h('form', { class: 'form', novalidate: true },
    field('Contraseña actual', input('current_password', { type: 'password', autocomplete: 'current-password', required: true }), { required: true }),
    field('Nueva contraseña', input('new_password', { type: 'password', autocomplete: 'new-password', required: true }), { required: true, hint: 'Mínimo 10 caracteres, con letras y números.' }),
    field('Repetir nueva contraseña', input('confirm', { type: 'password', autocomplete: 'new-password', required: true }), { required: true }),
    h('button', { class: 'btn btn--primary', type: 'submit', style: { justifySelf: 'start' }, text: 'Cambiar contraseña' }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const d = Object.fromEntries(new FormData(form));
    if (d.new_password !== d.confirm) return showFormError(form, { message: 'Las contraseñas nuevas no coinciden.', field: 'confirm' });
    await withBusy(form.querySelector('button'), async () => {
      try { await api('/api/admin/me/password', { method: 'POST', body: d }); toast('Contraseña actualizada. Se cerraron las demás sesiones.'); form.reset(); } catch (err) { showFormError(form, err); }
    });
  });
  return h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Mi contraseña' })), h('div', { class: 'card__body' }, form));
}

export async function render(root) {
  setTitle('Configuración');
  const { settings } = await api('/api/admin/settings');
  const [gallery, users] = await Promise.all([galleryCard(), usersCard()]);
  const business = businessCard(settings);
  if (!can('admin')) {
    business.querySelectorAll('input, textarea, select').forEach((el) => { el.disabled = true; });
    gallery.querySelectorAll('input, textarea, select').forEach((el) => { el.disabled = true; });
  }
  root.replaceChildren(h('div', { class: 'stack' }, business, gallery, h('div', { class: 'grid-2' }, users, passwordCard())));
}
