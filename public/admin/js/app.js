import { $, api, toast, h, errorBox, loading, setBusinessTimeZone } from './core.js';
import * as dashboard from './views/dashboard.js';
import * as requests from './views/requests.js';
import * as events from './views/events.js';
import * as calendar from './views/calendar.js';
import * as clients from './views/clients.js';
import * as finance from './views/finance.js';
import * as services from './views/services.js';
import * as settings from './views/settings.js';
import * as documents from './views/documents.js';
import * as help from './views/help.js';

const ROUTES = [
  [/^\/?$/, 'dashboard', dashboard.render],
  [/^\/solicitudes$/, 'solicitudes', requests.renderList],
  [/^\/solicitudes\/(\d+)$/, 'solicitudes', requests.renderDetail],
  [/^\/reservas$/, 'reservas', events.renderList],
  [/^\/reservas\/nueva$/, 'reservas', events.renderForm],
  [/^\/reservas\/(\d+)$/, 'reservas', events.renderDetail],
  [/^\/reservas\/(\d+)\/editar$/, 'reservas', events.renderForm],
  [/^\/reservas\/(\d+)\/presupuesto$/, 'reservas', documents.renderBudget],
  [/^\/reservas\/(\d+)\/recibo\/(\d+)$/, 'reservas', documents.renderReceipt],
  [/^\/reservas\/(\d+)\/proveedores$/, 'reservas', documents.renderSupplierSheet],
  [/^\/calendario$/, 'calendario', calendar.render],
  [/^\/clientes$/, 'clientes', clients.renderList],
  [/^\/clientes\/(\d+)$/, 'clientes', clients.renderDetail],
  [/^\/finanzas$/, 'finanzas', finance.render],
  [/^\/servicios$/, 'servicios', services.render],
  [/^\/configuracion$/, 'configuracion', settings.render],
  [/^\/ayuda$/, 'ayuda', help.render],
];

let currentUser = null;

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  return { path, query: new URLSearchParams(qs || '') };
}

async function route() {
  if (!currentUser) return;
  const { path, query } = parseHash();
  const view = $('#view');
  closeMenu();
  for (const [re, name, fn] of ROUTES) {
    const m = path.match(re);
    if (!m) continue;
    document.querySelectorAll('#sideNav a').forEach((a) => a.classList.toggle('is-active', a.dataset.route === name));
    view.replaceChildren(loading());
    try {
      await fn(view, { id: m[1] ? Number(m[1]) : null, pid: m[2] ? Number(m[2]) : null, query, path });
    } catch (err) {
      if (err.status === 401) return;
      view.replaceChildren(errorBox(err, route));
    }
    view.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    refreshPendingBadge();
    return;
  }
  view.replaceChildren(h('div', { class: 'empty' }, h('strong', { text: 'Página no encontrada' }), h('a', { href: '#/', text: 'Volver al inicio' })));
}

export async function refreshPendingBadge() {
  try {
    const { counts } = await api('/api/admin/requests?status=pendiente');
    const n = counts.pendiente || 0;
    const pill = $('#navPending');
    pill.hidden = n === 0;
    pill.textContent = n;
  } catch { /* no crítico */ }
}

/* ---------------- Sesión ---------------- */
function showLogin(message) {
  currentUser = null;
  $('#boot').hidden = true;
  $('#app').hidden = true;
  $('#login').hidden = false;
  const err = $('#loginError');
  err.hidden = !message;
  err.textContent = message || '';
  $('#loginForm').elements.username.focus();
}

function showApp(user) {
  currentUser = user;
  $('#boot').hidden = true;
  $('#login').hidden = true;
  $('#app').hidden = false;
  $('#userName').textContent = user.full_name;
  route();
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  const btn = f.querySelector('button[type=submit]');
  const err = $('#loginError');
  err.hidden = true;
  if (!f.username.value.trim() || !f.password.value) {
    err.textContent = 'Ingresá usuario y contraseña.';
    err.hidden = false;
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Ingresando…';
  try {
    const { user, timezone } = await api('/api/auth/login', { method: 'POST', body: { username: f.username.value.trim(), password: f.password.value } });
    setBusinessTimeZone(timezone);
    f.password.value = '';
    showApp(user);
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
    f.password.select();
  } finally {
    btn.disabled = false;
    btn.textContent = 'Ingresar';
  }
});

$('#logoutBtn').addEventListener('click', async () => {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* igual cerramos */ }
  location.hash = '#/';
  showLogin();
  toast('Sesión cerrada.');
});

window.addEventListener('session-expired', (e) => {
  if (currentUser) showLogin(e.detail || 'Tu sesión expiró. Volvé a iniciar sesión.');
});

/* ---------------- Menú móvil ---------------- */
function closeMenu() {
  $('#sidebar').classList.remove('is-open');
  $('#scrim').hidden = true;
  $('#menuBtn').setAttribute('aria-expanded', 'false');
}
$('#menuBtn').addEventListener('click', () => {
  $('#sidebar').classList.add('is-open');
  $('#scrim').hidden = false;
  $('#menuBtn').setAttribute('aria-expanded', 'true');
});
$('#scrim').addEventListener('click', closeMenu);

window.addEventListener('hashchange', route);

(async () => {
  try {
    const { user, timezone } = await api('/api/admin/me');
    setBusinessTimeZone(timezone);
    showApp(user);
  } catch {
    showLogin();
  }
})();
