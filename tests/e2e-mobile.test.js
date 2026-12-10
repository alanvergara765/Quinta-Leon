'use strict';
/**
 * Prueba de punta a punta en un celular emulado (iPhone 13) usando el navegador real.
 * Requiere Playwright; si no está instalado, la prueba se omite.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, ADMIN, today, addDays } = require('./helpers');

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
  const context = await browser.newContext({ ...playwright.devices['iPhone 13'] });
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
