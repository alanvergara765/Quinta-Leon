import { h, api, empty, setTitle, toast, modal, confirmDialog, field, input, clearErrors, showFormError, withBusy, dateTime } from '../core.js';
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
    h('div', { class: 'toolbar', style: { margin: 0 } }, h('span', { class: 'spacer' }), h('button', { class: 'btn btn--primary', type: 'submit', text: 'Guardar datos del negocio' })));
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
    h('div', { class: 'span-all' }, h('button', { class: 'btn btn--accent', type: 'submit', text: 'Subir foto' })));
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
            h('button', { class: 'btn btn--sm', text: 'Guardar', onclick: async () => { try { await api(`/api/admin/gallery/${img.id}`, { method: 'PUT', body: { caption: cap.value, sort_order: ord.value || 0 } }); toast('Foto actualizada.'); } catch (err) { toast(err.message, 'error'); } } }),
            h('button', { class: 'btn btn--sm btn--danger', text: 'Quitar', onclick: async () => {
              if (!await confirmDialog({ title: 'Quitar foto', message: 'La foto se eliminará del sitio.', confirmText: 'Quitar', danger: true })) return;
              try { await api(`/api/admin/gallery/${img.id}`, { method: 'DELETE' }); toast('Foto eliminada.'); reload(); } catch (err) { toast(err.message, 'error'); }
            } }))));
      })) : null));
  return card;
}

async function usersCard() {
  const [{ users }, { user: me }] = await Promise.all([api('/api/admin/users'), api('/api/admin/me')]);
  const card = h('div', { class: 'card' });
  const reload = async () => card.replaceWith(await usersCard());
  const addUser = () => {
    const form = h('form', { class: 'form', id: 'userForm', novalidate: true },
      field('Nombre', input('full_name', { required: true, maxlength: 80 }), { required: true }),
      field('Usuario', input('username', { required: true, maxlength: 40, autocomplete: 'off' }), { required: true, hint: 'Letras, números, punto, guion.' }),
      field('Contraseña', input('password', { type: 'password', required: true, autocomplete: 'new-password' }), { required: true, hint: 'Mínimo 10 caracteres, con letras y números.' }));
    const btn = h('button', { class: 'btn btn--primary', type: 'submit', form: 'userForm', text: 'Crear usuario' });
    const m = modal({ title: 'Nuevo usuario administrador', width: '460px', body: form, footer: [h('button', { class: 'btn', type: 'button', text: 'Volver', onclick: () => m.close() }), btn] });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      await withBusy(btn, async () => {
        try { await api('/api/admin/users', { method: 'POST', body: Object.fromEntries(new FormData(form)) }); toast('Usuario creado.'); m.close(); reload(); } catch (err) { showFormError(form, err); }
      });
    });
  };
  card.append(h('div', { class: 'card__head' }, h('h2', { text: 'Usuarios del panel' }), h('button', { class: 'btn btn--sm', text: '+ Nuevo usuario', onclick: addUser })),
    users.length ? h('ul', { class: 'list' }, users.map((u) => h('li', {},
      h('div', { class: 'grow' }, h('div', { class: 'cell-main' }, u.full_name, u.id === me.id ? h('span', { class: 'muted small', text: ' (vos)' }) : null),
        h('div', { class: 'cell-sub', text: `Usuario: ${u.username} · Último ingreso: ${u.last_login_at ? dateTime(u.last_login_at) : 'nunca'}` })),
      u.active ? h('span', { class: 'badge st-confirmada', text: 'Activo' }) : h('span', { class: 'badge badge--off', text: 'Inactivo' }),
      u.id !== me.id ? h('button', { class: 'btn btn--sm btn--ghost', text: u.active ? 'Desactivar' : 'Activar', onclick: async () => {
        try { await api(`/api/admin/users/${u.id}/active`, { method: 'PUT', body: { active: !u.active } }); toast('Usuario actualizado.'); reload(); } catch (err) { toast(err.message, 'error'); }
      } }) : null))) : empty('Sin usuarios'));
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
  root.replaceChildren(h('div', { class: 'stack' }, businessCard(settings), gallery, h('div', { class: 'grid-2' }, users, passwordCard())));
}
