import { $, api, toast, h, errorBox, loading, setBusinessTimeZone, setRole, timeOfDay } from './core.js';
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
/* ---------------- Perfil y tiempo de acceso ---------------- */
let accessTimer = null;
let ownerAssigned = true;

function remainingText(ms) {
  const min = Math.max(1, Math.ceil(ms / 60000));
  const hh = Math.floor(min / 60);
  const mm = min % 60;
  return hh ? `${hh} h${mm ? ` ${mm} min` : ''}` : `${mm} min`;
}

function renderAccessBar() {
  const bar = $('#accessBar');
  const u = currentUser;
  if (!u) { bar.hidden = true; return; }
  const parts = [];
  if (!ownerAssigned) {
    parts.push(h('strong', { text: 'Cuenta principal sin asignar: ' }), 'nadie puede administrar usuarios, cambiar la configuración ni eliminar registros. ',
      h('a', { href: '#/configuracion', text: 'Ver cómo asignarla' }));
  } else if (u.role !== 'owner') {
    parts.push(h('strong', { text: 'Usuario adicional: ' }), 'podés operar reservas, solicitudes, pagos, clientes y servicios; no podés eliminar registros ni cambiar la configuración.');
  }
  if (u.access_expires_at) {
    const left = u.access_expires_at - Date.now();
    if (left <= 0) { showLogin('El tiempo de acceso de tu usuario terminó.'); return; }
    const at = timeOfDay(u.access_expires_at);
    parts.push(parts.length ? ' ' : '', h('strong', { text: 'Acceso temporal: ' }), `termina en ${remainingText(left)} (a las ${at}).`);
  }
  bar.replaceChildren(...parts);
  bar.hidden = !parts.length;
}

function showLogin(message) {
  clearInterval(accessTimer);
  setRole(null);
  currentUser = null;
  renderAccessBar();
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
  setRole(user.role);
  ownerAssigned = true;
  renderAccessBar();
  // Aviso de cuenta principal sin asignar: se consulta aparte, sin demorar ni repetir la primera pantalla
  api('/api/admin/system/owner').then((r) => {
    if (currentUser !== user) return;
    ownerAssigned = r.assigned;
    renderAccessBar();
  }).catch(() => {});
  clearInterval(accessTimer);
  if (user.access_expires_at) accessTimer = setInterval(renderAccessBar, 15000);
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

// Alto visible real de la pantalla (sin las barras del navegador del celular), para que los
// botones de abajo de las ventanas emergentes no queden tapados.
const setAppHeight = () => document.documentElement.style.setProperty('--app-h', `${window.innerHeight}px`);
setAppHeight();
window.addEventListener('resize', setAppHeight);
if (window.visualViewport) window.visualViewport.addEventListener('resize', setAppHeight);

(async () => {
  try {
    const { user, timezone } = await api('/api/admin/me');
    setBusinessTimeZone(timezone);
    showApp(user);
  } catch {
    showLogin();
  }
})();
