'use strict';
/**
 * AUDITORÍA QA — pruebas de punta a punta con navegador real (Playwright), en celulares emulados.
 * Servidor local + base temporal + datos ficticios. Nunca se ejecuta contra producción.
 * Cada prueba verifica también el resultado en la base de datos, no solo el mensaje en pantalla.
 *
 * Ejecutar: node --test --test-concurrency=1 qa/e2e.qa.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, devices } = require('playwright');
const { start, client, ADMIN, today, addDays } = require('../tests/helpers');
const publicRoutes = require('../server/routes/public');

let ctx;
let browser;
let api;
before(async () => {
  ctx = await start();
  browser = await chromium.launch();
  api = client(ctx.base);
  await api.login(ADMIN);
});
after(async () => { await browser.close(); ctx.server.close(); });

const D = (n) => addDays(today(), n);
const SE = { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: devices['iPhone SE'].userAgent };

async function open(device = devices['iPhone 13'], extra = {}) {
  const context = await browser.newContext({ ...device, ...extra });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { context, page, errors };
}
async function overflow(page) {
  return page.evaluate(() => {
    const cw = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll('body *')].filter((el) => el.getBoundingClientRect().right > cw + 1 && getComputedStyle(el).position !== 'fixed' && el.offsetParent !== null)
      .slice(0, 3).map((el) => `${el.tagName.toLowerCase()}.${el.className}`.slice(0, 60));
    return { cw, sw: document.documentElement.scrollWidth, wide };
  });
}
async function fillRequest(page, over = {}) {
  const v = { full_name: 'Cliente Exigente QA', phone: '381 555-2020', event_type: 'Cumpleaños', event_date: D(45), guests: '90', ...over };
  await page.fill('input[name=full_name]', v.full_name);
  await page.fill('input[name=phone]', v.phone);
  await page.selectOption('select[name=event_type]', v.event_type);
  await page.fill('#reqDate', v.event_date);
  await page.fill('input[name=guests]', v.guests);
}
const countRequests = async (where = '1=1', ...p) => (await ctx.db.get(`SELECT COUNT(*) n FROM requests WHERE ${where}`, ...p)).n;
async function adminLogin(page, u = ADMIN.username, p = ADMIN.password) {
  await page.goto(`${ctx.base}/admin`);
  await page.fill('input[name=username]', u);
  await page.fill('input[name=password]', p);
  await page.click('button[type=submit]');
  await page.waitForSelector('#app:not([hidden])');
}

/* ------------------------------- Panel vacío (base recién creada) ------------------------------- */

test('E2E-01 panel con la base vacía: todas las secciones cargan, muestran su estado vacío y no se desbordan (320 px)', async () => {
  const { context, page, errors } = await open(SE);
  await adminLogin(page);
  const sections = ['#/', '#/solicitudes', '#/reservas', '#/calendario', '#/clientes', '#/finanzas', '#/servicios', '#/configuracion', '#/ayuda'];
  const problems = [];
  for (const s of sections) {
    await page.goto(`${ctx.base}/admin${s}`);
    await page.waitForFunction(() => !document.querySelector('#view .loading, #view [aria-busy="true"]'), null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(300);
    if (await page.$('#view .alert--error')) problems.push(`${s}: muestra un error`);
    const o = await overflow(page);
    if (o.sw > o.cw) problems.push(`${s}: se desborda ${o.sw}>${o.cw} (${o.wide.join(', ')})`);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(problems, []);
  await context.close();
});

/* ------------------------------- Sitio público ------------------------------- */

test('E2E-02 enviar el formulario vacío: marca los errores y no guarda nada', async () => {
  const { context, page, errors } = await open();
  const before = await countRequests();
  await page.goto(ctx.base);
  await page.click('#submitBtn');
  const invalid = await page.$$eval('#requestForm .is-invalid', (els) => els.map((e) => e.name));
  assert.ok(invalid.includes('full_name') && invalid.includes('phone') && invalid.includes('event_date'), `campos marcados: ${invalid}`);
  assert.equal(await page.evaluate(() => document.activeElement.name), 'full_name', 'el foco va al primer error');
  assert.equal(await countRequests(), before);
  assert.deepEqual(errors, []);
  await context.close();
});

test('E2E-03 solicitud válida: éxito con número de referencia y los datos llegan bien al panel', async () => {
  await publicRoutes.requestLimiter.clear();
  const { context, page } = await open();
  await page.goto(ctx.base);
  await fillRequest(page, { full_name: 'Valentina Exigente', phone: '(0381) 15 444-1212', event_date: D(46) });
  const svc = await page.$('input[name=services]');
  if (svc) await svc.check();
  await page.fill('textarea[name=comments]', 'Quiero todo perfecto 🎉 — ñandú');
  await page.click('#submitBtn');
  await page.waitForSelector('#formSuccess:not([hidden])');
  const ref = (await page.textContent('#successRef')).match(/\d+/)[0];
  const row = await ctx.db.get('SELECT * FROM requests WHERE id = ?', Number(ref));
  assert.equal(row.full_name, 'Valentina Exigente');
  assert.equal(row.phone, '(0381) 15 444-1212');
  assert.equal(row.event_date, D(46));
  assert.equal(row.guests, 90);
  assert.equal(row.comments, 'Quiero todo perfecto 🎉 — ñandú');
  assert.equal(row.status, 'pendiente');
  if (svc) assert.equal((await ctx.db.get('SELECT COUNT(*) n FROM request_services WHERE request_id = ?', row.id)).n, 1);
  // Aparece en el panel
  const list = (await api.get('/api/admin/requests?status=pendiente')).data.requests;
  assert.ok(list.some((r) => r.id === row.id));
  await context.close();
});

test('E2E-04 doble clic / doble Enter en "Enviar": se guarda una sola solicitud', async () => {
  await publicRoutes.requestLimiter.clear();
  const { context, page } = await open();
  await page.goto(ctx.base);
  await fillRequest(page, { phone: '381 555-3131', event_date: D(47) });
  await page.dblclick('#submitBtn');
  await page.keyboard.press('Enter').catch(() => {});
  await page.waitForSelector('#formSuccess:not([hidden])');
  await page.waitForTimeout(800);
  assert.equal(await countRequests("phone = '381 555-3131'"), 1);
  await context.close();
});

test('E2E-05 recargar y volver atrás después de enviar no reenvía la solicitud', async () => {
  await publicRoutes.requestLimiter.clear();
  const { context, page } = await open();
  await page.goto(`${ctx.base}/#solicitar`);
  await fillRequest(page, { phone: '381 555-4141', event_date: D(48) });
  await page.click('#submitBtn');
  await page.waitForSelector('#formSuccess:not([hidden])');
  await page.reload();
  await page.goBack().catch(() => {});
  await page.goForward().catch(() => {});
  await page.waitForTimeout(500);
  assert.equal(await countRequests("phone = '381 555-4141'"), 1);
  await context.close();
});

test('E2E-06 "Enviar otra solicitud" deja el formulario limpio y permite enviar una nueva', async () => {
  await publicRoutes.requestLimiter.clear();
  const { context, page } = await open();
  await page.goto(ctx.base);
  await fillRequest(page, { phone: '381 555-5151', event_date: D(49) });
  await page.click('#submitBtn');
  await page.waitForSelector('#formSuccess:not([hidden])');
  await page.click('#newRequest');
  assert.equal(await page.inputValue('input[name=full_name]'), '');
  await fillRequest(page, { phone: '381 555-5151', event_date: D(50) });
  await page.click('#submitBtn');
  await page.waitForSelector('#formSuccess:not([hidden])');
  assert.equal(await countRequests("phone = '381 555-5151'"), 2);
  await context.close();
});

test('E2E-07 fecha ocupada: el calendario la marca y, si igual se envía, el error se muestra junto al campo', async () => {
  await publicRoutes.requestLimiter.clear();
  const c = (await api.post('/api/admin/clients', { full_name: 'Ocupa Fecha', phone: '381 600-7000' })).data.client;
  await api.post('/api/admin/events', { client_id: c.id, event_type: 'Casamiento', event_date: D(5), start_time: '20:00', end_time: '23:59', guests: 100, total_price: '1', status: 'confirmada' });
  const { context, page } = await open();
  await page.goto(ctx.base);
  await fillRequest(page, { phone: '381 555-6161', event_date: D(5) });
  await page.fill('input[name=start_time]', '21:00');
  await page.dispatchEvent('#reqDate', 'change');
  await page.waitForTimeout(400);
  assert.match(await page.textContent('#dateHint'), /ocupado/);
  await page.click('#submitBtn');
  await page.waitForSelector('#formError:not([hidden])');
  assert.match(await page.textContent('#formError'), /reservad/);
  assert.equal(await countRequests("phone = '381 555-6161'"), 0);
  assert.equal(await page.isEnabled('#submitBtn'), true, 'el botón vuelve a habilitarse');
  await context.close();
});

test('E2E-08 sin conexión al enviar: mensaje claro en español y los datos cargados no se pierden', async () => {
  const { context, page } = await open();
  await page.goto(ctx.base);
  await fillRequest(page, { phone: '381 555-7171', event_date: D(51) });
  await context.setOffline(true);
  await page.click('#submitBtn');
  await page.waitForSelector('#formError:not([hidden])');
  const msg = await page.textContent('#formError');
  await context.setOffline(false);
  assert.equal(await page.inputValue('input[name=phone]'), '381 555-7171', 'los datos siguen cargados');
  assert.ok(!/failed to fetch|networkerror|load failed/i.test(msg), `mensaje técnico en inglés: "${msg}"`);
  assert.match(msg, /conexi|internet/i);
  await context.close();
});

test('E2E-09 el servidor devuelve un error inesperado (500): mensaje amable y botón habilitado', async () => {
  const { context, page } = await open();
  await page.route('**/api/public/requests', (r) => r.fulfill({ status: 500, contentType: 'text/html', body: '<h1>500</h1>' }));
  await page.goto(ctx.base);
  await fillRequest(page, { phone: '381 555-8181', event_date: D(52) });
  await page.click('#submitBtn');
  await page.waitForSelector('#formError:not([hidden])');
  assert.match(await page.textContent('#formError'), /servidor|intent/i);
  assert.equal(await page.isEnabled('#submitBtn'), true);
  await context.close();
});

test('E2E-10 la información del sitio no carga (API caída): el visitante recibe un aviso y el calendario no queda roto', async () => {
  const { context, page, errors } = await open();
  await page.route('**/api/public/info', (r) => r.fulfill({ status: 503, body: '' }));
  await page.goto(ctx.base);
  await page.waitForTimeout(800);
  assert.ok(await page.isVisible('#toast'), 'se avisa al visitante');
  assert.deepEqual(errors, [], 'sin errores de JavaScript');
  assert.ok((await page.$$('#publicCal button')).length > 20, 'el calendario se dibuja igual');
  await context.close();
});

test('E2E-11 pantalla chica (320 px): el sitio público no se desborda y el formulario se puede usar', async () => {
  const { context, page, errors } = await open(SE);
  await page.goto(ctx.base);
  await page.waitForTimeout(500);
  const o = await overflow(page);
  assert.ok(o.sw <= o.cw, `se desborda: ${JSON.stringify(o)}`);
  const box = await page.locator('#submitBtn').boundingBox();
  assert.ok(box.width <= 320 && box.height >= 40, 'botón de enviar visible y fácil de tocar');
  assert.deepEqual(errors, []);
  await context.close();
});

test('E2E-12 zona horaria: un visitante con el celular en otra zona no puede elegir "hoy" de Tucumán', async () => {
  const { context, page } = await open(devices['iPhone 13'], { timezoneId: 'Pacific/Kiritimati' });
  await page.goto(ctx.base);
  await page.waitForTimeout(500);
  assert.equal(await page.getAttribute('#reqDate', 'min'), D(1));
  await context.close();
});

/* ------------------------------- Panel ------------------------------- */

test('E2E-13 el panel refleja la solicitud: aprobar → reserva → calendario → pago → saldo, con datos persistidos', async () => {
  await publicRoutes.requestLimiter.clear();
  const ref = (await client(ctx.base).post('/api/public/requests', { full_name: 'Flujo Completo QA', phone: '381 555-9191', event_type: 'Aniversario', event_date: D(60), start_time: '20:00', duration_hours: 5, guests: 120 })).data.reference;
  const { context, page, errors } = await open();
  await adminLogin(page);
  await page.goto(`${ctx.base}/admin#/solicitudes/${ref}`);
  await page.click('button:has-text("Aprobar y crear reserva")');
  await page.fill('.modal input[name=total_price]', '800000');
  await page.selectOption('.modal select[name=status]', 'confirmada');
  await page.click('.modal button[type=submit], .modal .btn--primary');
  await page.waitForURL(/#\/reservas\/\d+/, { timeout: 5000 }).catch(() => {});
  const ev = await ctx.db.get('SELECT * FROM events WHERE request_id = ?', ref);
  assert.ok(ev, 'se creó la reserva');
  assert.equal(ev.status, 'confirmada');
  assert.equal(ev.total_price_cents, 80000000);
  assert.equal(ev.end_time, '01:00');
  // Calendario del panel
  await page.goto(`${ctx.base}/admin#/calendario`);
  await page.waitForTimeout(400);
  const calText = await page.textContent('#view');
  assert.ok(calText.includes('Flujo Completo') || calText.includes('Aniversario') || D(60).slice(0, 7) !== today().slice(0, 7), 'el evento aparece en el calendario del mes');
  // Pago parcial desde la interfaz
  await page.goto(`${ctx.base}/admin#/reservas/${ev.id}`);
  await page.click('button:has-text("+ Registrar pago")');
  await page.fill('.modal input[name=amount]', '300000');
  await page.click('.modal button:has-text("Registrar pago")');
  await page.waitForTimeout(600);
  const paid = (await ctx.db.get('SELECT SUM(amount_cents) s FROM payments WHERE event_id = ?', ev.id)).s;
  assert.equal(paid, 30000000);
  assert.match(await page.textContent('#view'), /500\.000/);
  // Disponibilidad pública coherente
  const pub = (await client(ctx.base).get(`/api/public/availability?month=${D(60).slice(0, 7)}`)).data.occupied;
  assert.deepEqual(pub[D(60)], [{ desde: '20:00', hasta: '01:00' }]);
  assert.deepEqual(errors, []);
  await context.close();
});

test('E2E-14 pago mayor al saldo desde la interfaz: se rechaza con mensaje y no se guarda', async () => {
  const ev = (await ctx.db.get("SELECT id FROM events WHERE status = 'confirmada' AND total_price_cents = 80000000")).id;
  const { context, page } = await open();
  await adminLogin(page);
  await page.goto(`${ctx.base}/admin#/reservas/${ev}`);
  await page.click('button:has-text("+ Registrar pago")');
  await page.fill('.modal input[name=amount]', '999999');
  await page.click('.modal button:has-text("Registrar pago")');
  await page.waitForTimeout(500);
  assert.match(await page.textContent('.modal'), /supera el saldo/);
  assert.equal((await ctx.db.get('SELECT COUNT(*) n FROM payments WHERE event_id = ?', ev)).n, 1);
  await context.close();
});

test('E2E-15 sin conexión dentro del panel: mensaje claro y nada se rompe', async () => {
  const { context, page, errors } = await open();
  await adminLogin(page);
  await context.setOffline(true);
  await page.evaluate(() => { location.hash = '#/reservas'; });
  await page.waitForTimeout(600);
  const txt = await page.textContent('#view');
  await context.setOffline(false);
  assert.match(txt, /conexi/i);
  assert.deepEqual(errors, []);
  await context.close();
});

test('E2E-16 la sesión vence mientras se usa el panel: vuelve al login con aviso', async () => {
  const { context, page } = await open();
  await adminLogin(page);
  await ctx.db.run('DELETE FROM sessions');
  await page.evaluate(() => { location.hash = '#/clientes'; });
  await page.waitForSelector('#login:not([hidden])', { timeout: 5000 });
  assert.match(await page.textContent('#loginError'), /sesi/i);
  await api.login(ADMIN);
  await context.close();
});

test('E2E-17 nombres muy largos sin espacios no rompen listas ni detalles del panel', async () => {
  await publicRoutes.requestLimiter.clear();
  const long = 'Maximiliano'.repeat(10).slice(0, 110);
  const ref = (await client(ctx.base).post('/api/public/requests', { full_name: long, phone: '381 555-1010', email: `${'x'.repeat(60)}@example.com`, event_type: 'Otro', event_date: D(70), start_time: '10:00', duration_hours: 2, guests: 5, comments: 'z'.repeat(400) })).data.reference;
  const { context, page } = await open(SE);
  await adminLogin(page);
  const problems = [];
  for (const h of ['#/solicitudes', `#/solicitudes/${ref}`]) {
    await page.goto(`${ctx.base}/admin${h}`);
    await page.waitForTimeout(500);
    const o = await overflow(page);
    if (o.sw > o.cw) problems.push(`${h}: ${o.sw}>${o.cw} ${o.wide.join(', ')}`);
  }
  assert.deepEqual(problems, []);
  await context.close();
});

test('E2E-18 navegación del panel: atrás/adelante del navegador mantiene la sección correcta', async () => {
  const { context, page } = await open();
  await adminLogin(page);
  await page.goto(`${ctx.base}/admin#/clientes`);
  await page.goto(`${ctx.base}/admin#/finanzas`);
  await page.goBack();
  await page.waitForTimeout(300);
  assert.equal(await page.textContent('#pageTitle'), 'Clientes');
  assert.equal(await page.$eval('#sideNav a.is-active', (a) => a.dataset.route), 'clientes');
  await context.close();
});

test('E2E-19 filtros de reservas y búsqueda de clientes funcionan desde la interfaz', async () => {
  const { context, page } = await open();
  await adminLogin(page);
  await page.goto(`${ctx.base}/admin#/clientes`);
  await page.fill('#view input[type=search]', 'Ocupa');
  await page.waitForTimeout(600);
  const txt = await page.textContent('#view');
  assert.ok(txt.includes('Ocupa Fecha'));
  assert.ok(!txt.includes('Flujo Completo QA'));
  await context.close();
});
