'use strict';
/**
 * Prueba de punta a punta en un celular emulado (iPhone 13) usando el navegador real.
 * Requiere Playwright; si no está instalado, la prueba se omite.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, client, ADMIN, today, addDays } = require('./helpers');

let playwright = null;
try { playwright = require('playwright'); } catch { /* opcional */ }

let ctx;
let browser;
before(async () => {
  ctx = await start();
  if (playwright) browser = await playwright.chromium.launch();
});
after(async () => { if (browser) await browser.close(); ctx.server.close(); });

async function noHorizontalOverflow(page, label) {
  const [cw, sw] = await page.evaluate(() => [document.documentElement.clientWidth, document.documentElement.scrollWidth]);
  assert.ok(sw <= cw, `${label}: la página se desborda horizontalmente (${sw} > ${cw})`);
}

test('10. flujo completo desde un celular', { skip: !playwright && 'Playwright no está instalado' }, async () => {
  // Celular con una zona horaria adelantada (UTC+14): la fecha de "hoy" debe ser la del salón, no la del equipo
  const context = await browser.newContext({ ...playwright.devices['iPhone 13'], timezoneId: 'Pacific/Kiritimati' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const date = addDays(today(), 25);

  // --- Cliente: envía la solicitud desde el sitio público ---
  await page.goto(ctx.base);
  await noHorizontalOverflow(page, 'sitio público');
  await page.click('#navToggle');
  await page.click('#mainNav a[href="#solicitar"]');
  // Envío vacío: validación en el navegador
  await page.click('#submitBtn');
  assert.ok(await page.locator('.field__error').count() > 0, 'muestra errores de validación');
  await page.fill('input[name=full_name]', 'Lucía Celular');
  await page.fill('input[name=phone]', '381 444-5566');
  await page.selectOption('select[name=event_type]', 'Cumpleaños');
  await page.fill('input[name=event_date]', date);
  await page.fill('input[name=start_time]', '21:00');
  await page.fill('input[name=guests]', '70');
  await page.check('#serviceChecks input[type=checkbox] >> nth=0');
  await page.click('#submitBtn');
  await page.waitForSelector('#formSuccess:not([hidden])');
  assert.match(await page.textContent('#formSuccess'), /Solicitud enviada/);

  // --- Propietario: inicia sesión desde el celular ---
  await page.goto(`${ctx.base}/admin`);
  await page.fill('input[name=username]', ADMIN.username);
  await page.fill('input[name=password]', ADMIN.password);
  await page.click('#loginForm button[type=submit]');
  await page.waitForSelector('.kpis');
  await noHorizontalOverflow(page, 'dashboard');
  await page.click('#menuBtn');
  await page.click('#sideNav a[data-route=solicitudes]');
  await page.waitForSelector('text=Lucía Celular');
  await page.click('text=Lucía Celular');
  await page.waitForSelector('text=Aprobar y crear reserva');
  await noHorizontalOverflow(page, 'detalle de solicitud');

  // --- Aprueba y confirma la reserva ---
  await page.click('text=Aprobar y crear reserva');
  await page.selectOption('#approveForm select[name=status]', 'confirmada');
  await page.fill('#approveForm input[name=total_price]', '500000');
  await page.click('.modal__foot button[type=submit]');
  await page.waitForURL(/#\/reservas\/\d+$/);
  await page.waitForSelector('.badge.st-confirmada');
  await noHorizontalOverflow(page, 'detalle de reserva');

  // --- Registra un pago parcial y el saldo se recalcula ---
  await page.click('text=+ Registrar pago');
  await page.fill('#payForm input[name=amount]', '200000');
  await page.click('.modal__foot button[type=submit]');
  await page.waitForSelector('text=Pago registrado.');
  const summary = await page.textContent('.money-summary');
  assert.match(summary.replace(/\s/g, ''), /Cobrado\$200\.000/);
  assert.match(summary.replace(/\s/g, ''), /Saldopendiente\$300\.000/);

  // Un pago mayor al saldo se rechaza en el formulario
  await page.click('text=+ Registrar pago');
  await page.fill('#payForm input[name=amount]', '999999');
  await page.click('.modal__foot button[type=submit]');
  await page.waitForSelector('#payForm .field__error');
  await page.keyboard.press('Escape');

  // --- Calendario del panel y disponibilidad pública ---
  await page.goto(`${ctx.base}/admin#/calendario?date=${date}`);
  await page.waitForSelector('.cal-ev.st-confirmada');
  await noHorizontalOverflow(page, 'calendario');
  const pub = await (await fetch(`${ctx.base}/api/public/availability?month=${date.slice(0, 7)}`)).json();
  assert.deepEqual(pub.occupied[date], [{ desde: '21:00', hasta: '03:00' }]);

  for (const route of ['reservas', 'clientes', 'finanzas', 'servicios', 'configuracion', 'reservas/nueva']) {
    await page.goto(`${ctx.base}/admin#/${route}`);
    await page.waitForTimeout(400);
    await noHorizontalOverflow(page, route);
  }
  assert.deepEqual(errors, [], 'sin errores de JavaScript');
  await context.close();
});

test('modo claro / oscuro: sigue al sistema, se elige con el botón y se recuerda en sitio y panel', { skip: !playwright && 'Playwright no está instalado' }, async () => {
  const dark = await browser.newContext({ ...playwright.devices['iPhone 13'], colorScheme: 'dark' });
  const p0 = await dark.newPage();
  await p0.goto(ctx.base);
  assert.equal(await p0.getAttribute('html', 'data-theme'), 'dark', 'sin elección, sigue al sistema');
  await dark.close();

  const context = await browser.newContext({ ...playwright.devices['iPhone 13'], colorScheme: 'light' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(ctx.base);
  assert.equal(await page.getAttribute('html', 'data-theme'), 'light');
  const btn = page.locator('.topbar [data-theme-toggle]');
  assert.ok(await btn.isVisible(), 'el botón se ve arriba a la derecha en el celular');
  await btn.click();
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
  assert.equal(await btn.getAttribute('aria-label'), 'Cambiar a modo claro');
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.notEqual(bg, 'rgb(255, 253, 249)', 'el fondo cambia a oscuro');
  await noHorizontalOverflow(page, 'sitio en modo oscuro');
  await page.reload();
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark', 'se recuerda al recargar');
  await page.goto(ctx.base + '/admin');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark', 'el panel usa la misma elección');
  await page.locator('.login [data-theme-toggle]').click();
  assert.equal(await page.getAttribute('html', 'data-theme'), 'light');
  assert.deepEqual(errors, []);
  await context.close();
});

test('presupuesto, recibo y mensajes de WhatsApp desde la reserva', { skip: !playwright && 'Playwright no está instalado' }, async () => {
  // Datos: cliente con número argentino escrito "como se dice", reserva confirmada y una seña
  const api = client(ctx.base);
  await api.login(ADMIN);
  const c = (await api.post('/api/admin/clients', { full_name: 'Marta Documento', phone: '0381 15 444-7788' })).data.client;
  const ev = (await api.post('/api/admin/events', { client_id: c.id, event_type: 'Aniversario', event_date: addDays(today(), 70),
    start_time: '20:00', end_time: '02:00', guests: 90, total_price: '900000', status: 'confirmada' })).data.event;
  const pay = (await api.post(`/api/admin/events/${ev.id}/payments`, { payment_date: today(), method: 'transferencia', kind: 'sena', amount: '300000' })).data.event.payments[0];

  const context = await browser.newContext({ ...playwright.devices['iPhone 13'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${ctx.base}/admin`);
  await page.fill('input[name=username]', ADMIN.username);
  await page.fill('input[name=password]', ADMIN.password);
  await page.click('button[type=submit]');
  await page.waitForSelector('#app:not([hidden])');

  // WhatsApp: número convertido a formato internacional y mensaje con los importes
  await page.goto(`${ctx.base}/admin#/reservas/${ev.id}`);
  await page.click('.page-head button:has-text("WhatsApp")');
  const href = await page.getAttribute('.modal a:has-text("Abrir WhatsApp")', 'href');
  assert.ok(href.startsWith('https://wa.me/5493814447788?text='), href);
  const text = decodeURIComponent(href.split('?text=')[1]);
  assert.match(text, /Hola Marta! Te confirmamos la reserva/);
  assert.match(text, /Saldo pendiente: \$\s?6\d{2}\.000/);
  await page.click('.modal button:has-text("Recordatorio de saldo")');
  assert.match(decodeURIComponent((await page.getAttribute('.modal a:has-text("Abrir WhatsApp")', 'href')).split('?text=')[1]), /queda un saldo pendiente/);
  await page.keyboard.press('Escape');

  // Presupuesto
  await page.click('a:has-text("Presupuesto")');
  await page.waitForSelector('.doc');
  const budget = await page.textContent('.doc');
  assert.match(budget, /PRESUPUESTO|Presupuesto/);
  assert.match(budget, /Marta Documento/);
  assert.match(budget, /Precio total/);
  assert.match(budget, /Saldo pendiente/);
  assert.match(budget, /no válido como factura/);
  await noHorizontalOverflow(page, 'presupuesto');

  // Recibo del pago
  await page.goto(`${ctx.base}/admin#/reservas/${ev.id}`);
  await page.click(`a[href="#/reservas/${ev.id}/recibo/${pay.id}"]`);
  await page.waitForSelector('.doc');
  const receipt = await page.textContent('.doc');
  assert.match(receipt, /Recibimos de Marta Documento la suma de \$\s?300\.000 en concepto de seña/);
  assert.match(receipt, /Firma y aclaración/);
  await noHorizontalOverflow(page, 'recibo');

  // Al imprimir solo sale la hoja
  await page.emulateMedia({ media: 'print' });
  assert.equal(await page.isVisible('.sidebar'), false);
  assert.equal(await page.isVisible('.doc-toolbar'), false);
  assert.equal(await page.isVisible('.doc'), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test('hoja para proveedores sin importes y ayuda del panel', { skip: !playwright && 'Playwright no está instalado' }, async () => {
  const api = client(ctx.base);
  await api.login(ADMIN);
  const c = (await api.post('/api/admin/clients', { full_name: 'Rocío Proveedores', phone: '381 555-9911' })).data.client;
  const ev = (await api.post('/api/admin/events', { client_id: c.id, event_type: 'Casamiento', event_date: addDays(today(), 90),
    start_time: '21:00', end_time: '05:00', guests: 150, total_price: '1234567', status: 'confirmada', notes: 'Mesa dulce aparte' })).data.event;
  await api.post(`/api/admin/events/${ev.id}/payments`, { payment_date: today(), method: 'efectivo', kind: 'sena', amount: '200000' });

  const context = await browser.newContext({ ...playwright.devices['iPhone 13'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${ctx.base}/admin`);
  await page.fill('input[name=username]', ADMIN.username);
  await page.fill('input[name=password]', ADMIN.password);
  await page.click('button[type=submit]');
  await page.waitForSelector('#app:not([hidden])');

  await page.goto(`${ctx.base}/admin#/reservas/${ev.id}`);
  await page.click('a:has-text("Hoja para proveedores")');
  await page.waitForSelector('.doc');
  let sheet = await page.textContent('.doc');
  assert.match(sheet, /Casamiento/);
  assert.match(sheet, /150/);
  assert.match(sheet, /termina al día siguiente/);
  // Nunca importes, pagos ni datos del cliente salvo que se marquen
  assert.doesNotMatch(sheet, /\$|1\.234\.567|200\.000|Saldo|Pagado/);
  assert.doesNotMatch(sheet, /Rocío|555-9911|Mesa dulce/);
  let wa = decodeURIComponent((await page.getAttribute('a:has-text("Enviar por WhatsApp")', 'href')).split('?text=')[1]);
  assert.doesNotMatch(wa, /\$|Rocío/);

  await page.check('label:has-text("nombre y teléfono del cliente") input');
  await page.check('label:has-text("observaciones") input');
  await page.fill('.doc-options textarea', 'Llegar 18 h');
  sheet = await page.textContent('.doc');
  assert.match(sheet, /Rocío Proveedores · Tel\. 381 555-9911/);
  assert.match(sheet, /Mesa dulce aparte/);
  assert.match(sheet, /Llegar 18 h/);
  wa = decodeURIComponent((await page.getAttribute('a:has-text("Enviar por WhatsApp")', 'href')).split('?text=')[1]);
  assert.match(wa, /Cliente: Rocío Proveedores/);
  assert.match(wa, /Indicaciones: Llegar 18 h/);
  await noHorizontalOverflow(page, 'hoja para proveedores');
  await page.emulateMedia({ media: 'print' });
  assert.equal(await page.isVisible('.doc-options'), false);
  await page.emulateMedia({ media: 'screen' });

  // Ayuda: desde el menú, con buscador
  await page.click('#menuBtn');
  await page.click('#sideNav a[data-route="ayuda"]');
  await page.waitForSelector('.help-item');
  await page.fill('.help-search', 'sena');
  const visible = await page.$$eval('.help-item', (els) => els.filter((d) => !d.hidden).map((d) => d.querySelector('summary').textContent));
  assert.ok(visible.some((t) => /seña o un pago/.test(t)), visible.join(' | '));
  assert.ok(visible.length < 6);
  await page.fill('.help-search', 'xyzxyz');
  assert.equal(await page.isVisible('.help .empty'), true);
  await page.fill('.help-search', '');
  await noHorizontalOverflow(page, 'ayuda');
  assert.deepEqual(errors, []);
  await context.close();
});

test('usuario adicional temporal: el propietario lo crea desde el celular y entra sin controles reservados', { skip: !playwright && 'Playwright no está instalado' }, async () => {
  const api = client(ctx.base);
  await api.login(ADMIN);
  const c = (await api.post('/api/admin/clients', { full_name: 'Cliente Visible', phone: '381 555-7070' })).data.client;
  const ev = (await api.post('/api/admin/events', { client_id: c.id, event_type: 'Cumpleaños', event_date: addDays(today(), 50),
    start_time: '13:00', end_time: '17:00', guests: 40, total_price: '200000', status: 'confirmada' })).data.event;
  const ev2 = (await api.post('/api/admin/events', { client_id: c.id, event_type: 'Aniversario', event_date: addDays(today(), 52),
    start_time: '13:00', end_time: '17:00', guests: 40, total_price: '200000', status: 'confirmada' })).data.event;
  await api.post(`/api/admin/events/${ev2.id}/payments`, { payment_date: today(), method: 'efectivo', kind: 'sena', amount: '1000' });

  const context = await browser.newContext({ ...playwright.devices['iPhone 13'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const login = async (u, p) => {
    await page.goto(`${ctx.base}/admin`);
    await page.fill('input[name=username]', u);
    await page.fill('input[name=password]', p);
    await page.click('button[type=submit]');
    await page.waitForSelector('#app:not([hidden])');
  };
  await login(ADMIN.username, ADMIN.password);
  await page.goto(`${ctx.base}/admin#/configuracion`);
  await page.waitForSelector('.user-row:has-text("Cuenta principal")');
  await page.click('button:has-text("+ Nuevo usuario")');
  // Sin casillas ni menús de permisos
  assert.equal(await page.$$eval('#userForm input[type=checkbox]', (l) => l.length), 0);
  assert.match(await page.textContent('#userForm'), /No puede eliminar registros/);
  await page.fill('#userForm input[name=full_name]', 'Pepito');
  await page.fill('#userForm input[name=username]', 'pepito');
  await page.click('#userForm .chip:has-text("2 h")');
  await page.fill('#userForm input[name=password]', 'ClavePepito2026');
  await noHorizontalOverflow(page, 'diálogo de usuario');
  // El botón de guardar tiene que quedar dentro de la pantalla visible (no tapado por las barras del navegador)
  const foot = await page.$eval('.modal__foot', (el) => ({ bottom: el.getBoundingClientRect().bottom, vh: window.innerHeight }));
  assert.ok(foot.bottom <= foot.vh + 1, `pie del diálogo fuera de la pantalla: ${JSON.stringify(foot)}`);
  assert.equal(await page.isVisible('.modal button:has-text("Crear usuario")'), true);
  await page.click('.modal button:has-text("Crear usuario")');
  await page.waitForSelector('.user-row:has-text("pepito")');
  const rowText = await page.textContent('.user-row:has-text("pepito")');
  assert.match(rowText, /Usuario adicional/);
  assert.match(rowText, /Temporal · (1 h 59 min|2 h)/);
  await noHorizontalOverflow(page, 'usuarios');
  await page.click('#menuBtn');
  await page.click('#logoutBtn');

  // Entra Pepito
  await login('pepito', 'ClavePepito2026');
  const bar = await page.textContent('#accessBar');
  assert.match(bar, /Usuario adicional/);
  assert.match(bar, /Acceso temporal: termina en (1 h 59 min|2 h)/);
  await page.goto(`${ctx.base}/admin#/reservas/${ev.id}`);
  await page.waitForSelector('text=Cliente Visible');
  for (const label of ['Editar', 'Cambiar estado', 'Cancelar reserva', '+ Registrar pago']) {
    assert.equal(await page.isVisible(`.view button:text-is("${label}"), .view a:text-is("${label}")`), true, label);
  }
  assert.equal(await page.isVisible('.view button:text-is("Eliminar")'), false, 'Eliminar reserva');
  await page.goto(`${ctx.base}/admin#/reservas/${ev2.id}`);
  await page.waitForSelector('text=Aniversario');
  assert.equal(await page.isVisible('.view button:text-is("Borrar")'), false, 'Borrar pago');
  assert.equal(await page.isVisible('.view button:text-is("Editar")'), true);
  await page.goto(`${ctx.base}/admin#/reservas/nueva`);
  await page.waitForSelector('#app form');
  await page.goto(`${ctx.base}/admin#/configuracion`);
  await page.waitForSelector('text=Mi contraseña');
  assert.equal(await page.isVisible('text=Usuarios del panel'), false);
  assert.equal(await page.isVisible('button:has-text("+ Nuevo usuario")'), false);
  assert.equal(await page.isVisible('button:has-text("Guardar datos del negocio")'), false);
  assert.equal(await page.isDisabled('input[name=business_name]'), true);
  await noHorizontalOverflow(page, 'configuración (adicional)');
  assert.deepEqual(errors, []);
  await context.close();
});

test('cliente con un teléfono ya cargado: avisa, ofrece abrir la ficha y permite crear igual', { skip: !playwright && 'Playwright no está instalado' }, async () => {
  const api = client(ctx.base);
  await api.login(ADMIN);
  const existing = (await api.post('/api/admin/clients', { full_name: 'Ana Existente', phone: '381 409-8877' })).data.client;
  const context = await browser.newContext({ ...playwright.devices['iPhone 13'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${ctx.base}/admin`);
  await page.fill('input[name=username]', ADMIN.username);
  await page.fill('input[name=password]', ADMIN.password);
  await page.click('button[type=submit]');
  await page.waitForSelector('#app:not([hidden])');
  await page.goto(`${ctx.base}/admin#/clientes`);
  await page.click('button:has-text("+ Nuevo cliente")');
  await page.fill('#clientForm input[name=full_name]', 'Ana Repetida');
  await page.fill('#clientForm input[name=phone]', '(381) 409-8877');
  await page.click('.modal button:has-text("Crear cliente")');
  await page.waitForSelector('.modal .dup-link');
  assert.match(await page.textContent('#clientForm .form-alert'), /Ya existe un cliente con ese teléfono: Ana Existente/);
  assert.equal(await page.getAttribute('.modal .dup-link', 'href'), `#/clientes/${existing.id}`);
  await noHorizontalOverflow(page, 'aviso de cliente repetido');
  await page.click('.modal button:has-text("Crear de todos modos")');
  await page.waitForSelector('.modal', { state: 'detached' });
  const n = (await api.get('/api/admin/clients?q=3814098877')).data.clients.length;
  assert.equal(n, 2, 'con la confirmación se crea la segunda ficha');
  assert.deepEqual(errors, []);
  await context.close();
});
