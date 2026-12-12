/* Quinta León — sitio público. Sin dependencias. */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  /** Crea elementos de forma segura (el texto se asigna con textContent, nunca como HTML). */
  function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  }

  async function api(url, options = {}) {
    let res;
    try {
      res = await fetch(url, {
        ...options,
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', ...(options.headers || {}) },
      });
    } catch {
      // Sin internet o servidor inaccesible: mensaje claro (los datos del formulario no se borran)
      throw new Error('No hay conexión a internet. Revisá tu conexión e intentá de nuevo; tus datos siguen cargados.');
    }
    let data = {};
    try { data = await res.json(); } catch { /* respuesta vacía */ }
    if (!res.ok) {
      const err = new Error(data.error || 'No pudimos conectar con el servidor. Intentá nuevamente.');
      err.field = data.field;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  let toastTimer;
  function toast(msg, isError = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.toggle('is-error', isError);
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 4500);
  }

  /* ---------------- Navegación ---------------- */
  const navToggle = $('#navToggle');
  const nav = $('#mainNav');
  navToggle.addEventListener('click', () => {
    const open = navToggle.getAttribute('aria-expanded') !== 'true';
    navToggle.setAttribute('aria-expanded', String(open));
    nav.classList.toggle('is-open', open);
  });
  nav.addEventListener('click', (e) => {
    if (e.target.closest('a')) { navToggle.setAttribute('aria-expanded', 'false'); nav.classList.remove('is-open'); }
  });
  $('#year').textContent = new Date().getFullYear();

  /* ---------------- Información del negocio ---------------- */
  let info = { settings: {}, services: [], gallery: [], today: new Date().toISOString().slice(0, 10) };
  const PENDING = 'A confirmar';

  function renderInfo() {
    const s = info.settings;
    document.querySelectorAll('[data-setting]').forEach((el) => {
      const v = s[el.dataset.setting];
      if (v) el.textContent = v;
    });
    if (s.business_name) document.title = `${s.business_name} · ${s.tagline || 'Salón de fiestas'}`;

    // Nosotros: solo se muestra el texto que cargue el propietario.
    const about = $('#aboutText');
    about.replaceChildren();
    if (s.about_text) {
      s.about_text.split(/\n{2,}|\r\n\r\n/).forEach((p) => about.append(h('p', { text: p.trim() })));
    } else {
      about.append(
        h('p', { text: `${s.business_name || 'Quinta León'} es un salón de fiestas ubicado en ${s.city || 'Famaillá, Tucumán'}.` }),
        h('p', { class: 'pending', text: 'Pronto vas a encontrar aquí más información sobre el salón y sus instalaciones.' }),
      );
    }
    const facts = {
      location: [s.address, s.city].filter(Boolean).join(', '),
      capacity: s.capacity,
      opening_hours: s.opening_hours,
      event_types: (s.event_types || []).filter((t) => t !== 'Otro').join(' · '),
    };
    document.querySelectorAll('[data-fact]').forEach((dd) => {
      const v = facts[dd.dataset.fact];
      dd.textContent = v || PENDING;
      dd.classList.toggle('pending', !v);
    });

    renderGallery();
    renderServices();
    renderContact();

    const sel = $('#eventTypeSelect');
    sel.replaceChildren(h('option', { value: '', text: 'Elegí una opción' }), ...(s.event_types || []).map((t) => h('option', { value: t, text: t })));
  }

  function renderGallery() {
    const g = $('#gallery');
    g.replaceChildren();
    const real = info.gallery.length > 0;
    $('#galleryNote').hidden = real;
    if (real) {
      info.gallery.forEach((img, i) => g.append(h('figure', { class: 'gallery__item' },
        h('img', { src: img.url, alt: img.caption || `Foto ${i + 1} de las instalaciones`, loading: 'lazy' }),
        img.caption ? h('figcaption', { text: img.caption }) : null)));
      const hero = info.gallery[0];
      $('#heroImg').src = hero.url;
      $('#heroImg').alt = hero.caption || 'Instalaciones del salón';
      $('#heroTag').hidden = true;
    } else {
      for (let i = 1; i <= 6; i++) {
        g.append(h('figure', { class: 'gallery__item' },
          h('img', { src: `/img/provisional/foto-${i}.svg`, alt: 'Imagen provisional, se reemplazará por una foto real', loading: 'lazy' }),
          h('figcaption', { class: 'tag-provisional', text: 'Imagen provisional' })));
      }
    }
  }

  function renderServices() {
    const box = $('#services');
    const checks = $('#serviceChecks');
    box.replaceChildren();
    checks.replaceChildren();
    if (!info.services.length) {
      box.append(h('p', { class: 'muted', text: 'Consultanos por los servicios disponibles.' }));
      checks.append(h('p', { class: 'muted small', text: 'Contanos en los comentarios qué necesitás.' }));
      return;
    }
    $('#servicesNote').hidden = !info.services.some((s) => s.is_demo);
    info.services.forEach((s) => {
      box.append(h('article', { class: 'service' },
        s.is_demo ? h('span', { class: 'badge-demo', text: 'Ejemplo' }) : null,
        h('h3', { text: s.name }),
        s.description ? h('p', { text: s.description }) : null));
      checks.append(h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'services', value: s.id }), h('span', { text: s.name })));
    });
  }

  function renderContact() {
    const s = info.settings;
    const list = $('#contactList');
    list.replaceChildren();
    const waNumber = window.qlWhatsApp ? window.qlWhatsApp.waNumber(s.whatsapp) : null;
    const telNumber = (s.phone || '').replace(/[^\d+]/g, '');
    const items = [
      ['Teléfono', s.phone ? h('a', { href: `tel:${telNumber}`, text: s.phone }) : null],
      ['WhatsApp', waNumber ? h('a', { href: `https://wa.me/${waNumber}`, target: '_blank', rel: 'noopener', text: s.whatsapp }) : null],
      ['Correo', s.email ? h('a', { href: `mailto:${s.email}`, text: s.email }) : null],
      ['Dirección', [s.address, s.city].filter(Boolean).join(', ') ? h('span', { class: 'v', text: [s.address, s.city].filter(Boolean).join(', ') }) : null],
      ['Horario de atención', s.opening_hours ? h('span', { class: 'v', text: s.opening_hours }) : null],
      ['Instagram', s.instagram ? h('a', { href: s.instagram, target: '_blank', rel: 'noopener', text: s.instagram.replace(/^https:\/\/(www\.)?instagram\.com\//, '@').replace(/\/$/, '') }) : null],
      ['Facebook', s.facebook ? h('a', { href: s.facebook, target: '_blank', rel: 'noopener', text: 'Ver página' }) : null],
    ];
    for (const [k, v] of items) {
      if (!v && (k === 'Instagram' || k === 'Facebook' || k === 'Horario de atención')) continue;
      list.append(h('li', {}, h('span', { class: 'k', text: k }), v || h('span', { class: 'pending', text: PENDING })));
    }
    list.append(h('li', {}, h('a', { href: '#solicitar', class: 'btn btn--gold btn--sm', text: 'Solicitar evento online' })));

    const map = $('#contactMap');
    map.replaceChildren();
    if (s.maps_url && /^https:\/\/(www\.)?google\.com\/maps\/embed/.test(s.maps_url)) {
      map.append(h('iframe', { src: s.maps_url, title: 'Mapa de ubicación', loading: 'lazy', referrerpolicy: 'no-referrer-when-downgrade' }));
    } else if (s.maps_url) {
      map.append(h('p', {}, h('a', { href: s.maps_url, target: '_blank', rel: 'noopener', class: 'btn btn--ghost', text: 'Ver ubicación en el mapa' })));
    } else {
      map.append(h('p', { text: 'El mapa de ubicación estará disponible próximamente.' }));
    }
  }

  /* ---------------- Calendario de disponibilidad ---------------- */
  const cal = { year: 0, month: 0, occupied: {}, selected: null, cache: {} };
  const ymKey = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}`;
  const durationH = (r) => {
    const [a, b] = [r.desde, r.hasta].map((t) => { const [hh, mm] = t.split(':').map(Number); return hh * 60 + mm; });
    return ((b - a + 1440) % 1440 || 1440) / 60;
  };
  /** Un evento largo (5 h o más) ocupa la fecha completa; uno corto la deja parcialmente libre. */
  function dayState(date) {
    if (date <= info.today) return 'past';
    const r = cal.occupied[date];
    if (!r) return 'free';
    return r.some((x) => durationH(x) >= 5) || r.length > 1 ? 'busy' : 'partial';
  }

  async function loadMonth() {
    const key = ymKey(cal.year, cal.month);
    $('#calTitle').textContent = `${MONTHS[cal.month]} ${cal.year}`;
    const todayYm = info.today.slice(0, 7);
    $('#calPrev').disabled = key <= todayYm;
    const root = $('#publicCal');
    root.classList.add('is-loading');
    try {
      if (!cal.cache[key]) cal.cache[key] = (await api(`/api/public/availability?month=${key}`)).occupied;
      cal.occupied = cal.cache[key];
      renderMonth();
    } catch (e) {
      $('#calDetail').textContent = 'No se pudo cargar la disponibilidad. Revisá tu conexión e intentá de nuevo.';
    } finally {
      root.classList.remove('is-loading');
    }
  }

  function renderMonth() {
    const grid = $('#calGrid');
    grid.replaceChildren();
    const first = new Date(Date.UTC(cal.year, cal.month, 1));
    const offset = (first.getUTCDay() + 6) % 7; // lunes primero
    const days = new Date(Date.UTC(cal.year, cal.month + 1, 0)).getUTCDate();
    for (let i = 0; i < offset; i++) grid.append(h('span', { class: 'cal__day cal__day--empty', 'aria-hidden': 'true' }));
    for (let d = 1; d <= days; d++) {
      const date = `${ymKey(cal.year, cal.month)}-${String(d).padStart(2, '0')}`;
      const state = dayState(date);
      const label = { free: 'disponible', busy: 'reservado', partial: 'reservado en parte del día', past: 'fecha pasada' }[state];
      const cls = ['cal__day', `cal__day--${state}`];
      if (date === info.today) cls.push('cal__day--today');
      if (date === cal.selected) cls.push('cal__day--selected');
      grid.append(h('button', {
        type: 'button', class: cls.join(' '), 'aria-label': `${d} de ${MONTHS[cal.month]}: ${label}`,
        disabled: state === 'past', 'data-date': date, text: String(d),
        onclick: () => pickDate(date),
      }));
    }
    $('#calDetail').textContent = '';
  }

  function describe(date) {
    const [y, m, d] = date.split('-').map(Number);
    return `${d} de ${MONTHS[m - 1]} de ${y}`;
  }

  function pickDate(date) {
    const state = dayState(date);
    const detail = $('#calDetail');
    if (state === 'busy') {
      detail.textContent = `El ${describe(date)} ya está reservado. Elegí otra fecha.`;
      return;
    }
    cal.selected = date;
    renderMonth();
    const r = cal.occupied[date];
    detail.textContent = r
      ? `El ${describe(date)} tiene horario ocupado de ${r.map((x) => `${x.desde} a ${x.hasta}`).join(', ')}. El resto del día está disponible.`
      : `El ${describe(date)} está disponible.`;
    const input = $('#reqDate');
    input.value = date;
    checkDate();
    detail.append(' ', h('a', { href: '#solicitar', text: 'Solicitar esta fecha →' }));
  }

  $('#calPrev').addEventListener('click', () => { cal.month -= 1; if (cal.month < 0) { cal.month = 11; cal.year -= 1; } loadMonth(); });
  $('#calNext').addEventListener('click', () => { cal.month += 1; if (cal.month > 11) { cal.month = 0; cal.year += 1; } loadMonth(); });

  /* ---------------- Formulario de solicitud ---------------- */
  const form = $('#requestForm');
  const dateInput = $('#reqDate');

  async function checkDate() {
    const hint = $('#dateHint');
    hint.className = 'field__hint';
    hint.textContent = '';
    const date = dateInput.value;
    if (!date) return;
    if (date <= info.today) { hint.textContent = 'Elegí una fecha posterior a hoy.'; hint.classList.add('is-bad'); return; }
    const key = date.slice(0, 7);
    try {
      if (!cal.cache[key]) cal.cache[key] = (await api(`/api/public/availability?month=${key}`)).occupied;
      const r = cal.cache[key][date];
      if (!r) { hint.textContent = '✓ Fecha disponible.'; hint.classList.add('is-ok'); }
      else {
        hint.textContent = `Atención: horario ocupado de ${r.map((x) => `${x.desde} a ${x.hasta}`).join(', ')}.`;
        hint.classList.add('is-bad');
      }
    } catch { /* sin conexión: el servidor validará al enviar */ }
  }
  dateInput.addEventListener('change', checkDate);

  function setFieldError(name, msg) {
    const el = form.elements[name];
    if (!el || !el.closest) return;
    const field = el.closest('.field');
    el.classList.add('is-invalid');
    el.setAttribute('aria-invalid', 'true');
    let err = field.querySelector('.field__error');
    if (!err) { err = h('small', { class: 'field__error' }); field.append(err); }
    err.textContent = msg;
  }

  function clearErrors() {
    form.querySelectorAll('.is-invalid').forEach((el) => { el.classList.remove('is-invalid'); el.removeAttribute('aria-invalid'); });
    form.querySelectorAll('.field__error').forEach((el) => el.remove());
    $('#formError').hidden = true;
  }

  function validate(data) {
    const errors = {};
    if (!data.full_name || data.full_name.trim().length < 3) errors.full_name = 'Ingresá tu nombre y apellido.';
    const digits = (data.phone || '').replace(/\D/g, '');
    if (digits.length < 6 || digits.length > 15) errors.phone = 'Ingresá un teléfono válido (solo números).';
    if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email)) errors.email = 'El correo no es válido.';
    if (!data.event_type) errors.event_type = 'Elegí el tipo de evento.';
    if (!data.event_date) errors.event_date = 'Elegí una fecha.';
    else if (data.event_date <= info.today) errors.event_date = 'La fecha debe ser posterior a hoy.';
    if (!data.start_time) errors.start_time = 'Indicá la hora de inicio.';
    const g = Number(data.guests);
    if (!Number.isInteger(g) || g < 1 || g > 5000) errors.guests = 'Indicá una cantidad de invitados válida.';
    return errors;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors();
    const fd = new FormData(form);
    const data = Object.fromEntries(fd.entries());
    data.services = fd.getAll('services').map(Number);
    data.guests = data.guests ? Number(data.guests) : '';
    data.duration_hours = Number(data.duration_hours);
    const errors = validate(data);
    if (Object.keys(errors).length) {
      Object.entries(errors).forEach(([k, m]) => setFieldError(k, m));
      form.querySelector('.is-invalid').focus();
      return;
    }
    const btn = $('#submitBtn');
    btn.disabled = true;
    btn.textContent = 'Enviando…';
    try {
      const res = await api('/api/public/requests', { method: 'POST', body: JSON.stringify(data) });
      form.hidden = true;
      $('#successRef').textContent = res.reference ? `(n.º ${res.reference})` : '';
      // Si la misma solicitud ya estaba registrada, no se duplica: se avisa con su número
      $('#formSuccess h3').textContent = res.duplicate ? 'Ya teníamos tu solicitud' : '¡Solicitud enviada!';
      const ok = $('#formSuccess');
      ok.hidden = false;
      ok.focus();
      ok.scrollIntoView({ behavior: 'smooth', block: 'center' });
      delete cal.cache[data.event_date.slice(0, 7)];
    } catch (err) {
      if (err.field && form.elements[err.field]) setFieldError(err.field, err.message);
      const box = $('#formError');
      box.textContent = err.message;
      box.hidden = false;
      toast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Enviar solicitud';
    }
  });

  $('#newRequest').addEventListener('click', () => {
    form.reset();
    clearErrors();
    $('#dateHint').textContent = '';
    form.hidden = false;
    $('#formSuccess').hidden = true;
    form.elements.full_name.focus();
  });

  /* ---------------- Inicio ---------------- */
  (async () => {
    try {
      info = await api('/api/public/info');
    } catch {
      toast('No pudimos cargar toda la información. Recargá la página.', true);
    }
    renderInfo();
    const [y, m] = info.today.split('-').map(Number);
    cal.year = y; cal.month = m - 1;
    const tomorrow = new Date(`${info.today}T00:00:00Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    dateInput.min = tomorrow.toISOString().slice(0, 10);
    loadMonth();
  })();
})();
