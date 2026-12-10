'use strict';
/**
 * Carga datos de DEMOSTRACIÓN (clientes ficticios, reservas, pagos y una solicitud) para
 * presentar o probar el sistema. Todos los nombres llevan el prefijo "(DEMO)".
 * Solo se ejecuta si la base no tiene reservas. Uso: npm run seed:demo
 */
const dbm = require('../server/db');
const ev = require('../server/lib/events');
const { today, addDays } = require('../server/lib/time');

(async () => {
  await dbm.whenReady();
  const db = dbm.get();
  if ((await db.get('SELECT COUNT(*) n FROM events')).n > 0) {
    console.error('La base ya tiene reservas: no se cargan datos de demostración.');
    process.exitCode = 1;
    return;
  }

  const t = today();
  const svc = (await db.all('SELECT id FROM services ORDER BY sort_order LIMIT 3')).map((s) => s.id);
  const userId = ((await db.get('SELECT id FROM users ORDER BY id LIMIT 1')) || {}).id || null;

  const client = async (name, phone) => (await db.run('INSERT INTO clients (full_name, phone, notes) VALUES (?, ?, ?)',
    `(DEMO) ${name}`, phone, 'Cliente ficticio de demostración')).lastInsertRowid;

  const c1 = await client('María González', '381 555-0101');
  const c2 = await client('Juan Pérez', '381 555-0102');
  const c3 = await client('Laura Díaz', '381 555-0103');
  const c4 = await client('Empresa Ejemplo SRL', '381 555-0104');

  const mk = (clientId, type, offset, start, end, guests, total, status, services = []) => ev.createEvent(db, {
    client_id: clientId, event_type: type, event_date: addDays(t, offset), start_time: start, end_time: end, guests,
    total_price: total, status, notes: 'Reserva de demostración', services: services.map((id) => ({ service_id: id, quantity: 1, unit_price: 0 })),
  });
  const pay = (eventId, amount, offset, kind, method) => {
    const d = addDays(t, offset) > t ? t : addDays(t, offset);
    return ev.addPayment(db, eventId, { amount, payment_date: d, kind, method, description: 'Pago de demostración' }, userId);
  };

  const past = await mk(c1, '15 años', -40, '21:30', '05:00', 150, 1800000, 'confirmada', svc);
  await pay(past, 500000, -90, 'sena', 'transferencia');
  await pay(past, 600000, -60, 'cuota', 'efectivo');
  await pay(past, 700000, -41, 'final', 'transferencia');
  await ev.changeStatus(db, past, { status: 'finalizada' });

  const e2 = await mk(c2, 'Casamiento', 12, '21:00', '05:00', 200, 2500000, 'confirmada', svc);
  await pay(e2, 800000, -20, 'sena', 'transferencia');
  await pay(e2, 400000, -5, 'parcial', 'efectivo');

  await mk(c3, 'Cumpleaños', 26, '15:00', '19:00', 60, 450000, 'sena_pendiente', svc.slice(0, 1));
  await mk(c4, 'Evento empresarial', 33, '20:00', '01:00', 90, 0, 'presupuesto_enviado');

  const e5 = await mk(c1, 'Aniversario', -15, '13:00', '18:00', 40, 300000, 'confirmada');
  await pay(e5, 300000, -16, 'final', 'efectivo');

  await db.run(`INSERT INTO requests (full_name, phone, email, event_type, event_date, start_time, duration_hours, guests, comments)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, '(DEMO) Carlos Ruiz', '381 555-0199', null, 'Cumpleaños', addDays(t, 45), '21:00', 6, 80, 'Solicitud de demostración.');

  console.log('✔ Datos de demostración cargados: 4 clientes, 5 reservas, pagos y 1 solicitud (todos marcados como DEMO).');
})().catch((e) => { console.error(`✘ ${e.message}`); process.exitCode = 1; }).finally(() => dbm.get().close());
