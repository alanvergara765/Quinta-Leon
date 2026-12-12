import { h, api, money, dateShort, empty, setTitle, METHODS, KINDS, monthName, todayLocal, limitNotice } from '../core.js';

const state = { from: null, to: null, method: '' };

function csv(rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return rows.map((r) => r.map(esc).join(';')).join('\r\n');
}

export async function render(root) {
  setTitle('Pagos y finanzas');
  const t = todayLocal();
  if (!state.from) { state.from = `${t.slice(0, 4)}-01-01`; state.to = t; }
  const content = h('div', { class: 'stack' });
  const fromI = h('input', { class: 'input', type: 'date', value: state.from, 'aria-label': 'Desde' });
  const toI = h('input', { class: 'input', type: 'date', value: state.to, 'aria-label': 'Hasta' });
  const methodSel = h('select', { class: 'input', 'aria-label': 'Método de pago', style: { width: 'auto' } },
    h('option', { value: '', text: 'Todos los métodos' }), Object.entries(METHODS).map(([k, v]) => h('option', { value: k, text: v })));
  methodSel.value = state.method;

  const presets = [
    ['Este mes', () => [`${t.slice(0, 7)}-01`, t]],
    ['Este año', () => [`${t.slice(0, 4)}-01-01`, t]],
    // A partir de "hoy" del salón (no de la fecha del dispositivo); el 29/02 pasa a 28/02
    ['Últimos 12 meses', () => [`${Number(t.slice(0, 4)) - 1}${t.slice(4).replace('-02-29', '-02-28')}`, t]],
  ];

  async function load() {
    state.from = fromI.value; state.to = toI.value; state.method = methodSel.value;
    if (!state.from || !state.to || state.to < state.from) {
      content.replaceChildren(h('div', { class: 'alert alert--warn', text: 'Elegí un rango de fechas válido.' }));
      return;
    }
    content.style.opacity = '.5';
    const p = `from=${state.from}&to=${state.to}`;
    const [s, payRes] = await Promise.all([
      api(`/api/admin/finance/summary?${p}`),
      api(`/api/admin/payments?${p}${state.method ? `&method=${state.method}` : ''}`),
    ]);
    const { payments } = payRes;
    content.style.opacity = '';
    const sumShown = payments.reduce((a, x) => a + x.amount_cents, 0);
    const exportBtn = h('button', { class: 'btn btn--sm', text: 'Exportar CSV', disabled: !payments.length, onclick: () => {
      const data = [['Fecha', 'Cliente', 'Evento', 'Fecha evento', 'Tipo', 'Método', 'Importe', 'Descripción'],
        ...payments.map((x) => [x.payment_date, x.client_name, x.event_type, x.event_date, KINDS[x.kind], METHODS[x.method], (x.amount_cents / 100).toFixed(2).replace('.', ','), x.description || ''])];
      const blob = new Blob(['﻿' + csv(data)], { type: 'text/csv;charset=utf-8' });
      const a = h('a', { href: URL.createObjectURL(blob), download: `pagos_${state.from}_${state.to}.csv` });
      document.body.append(a); a.click(); a.remove();
    } });

    content.replaceChildren(
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi' }, h('div', { class: 'kpi__label', text: 'Cobrado en el período' }), h('div', { class: 'kpi__value', text: money(s.collected_cents) }), h('div', { class: 'kpi__hint', text: `${s.payments_count} movimiento(s), por fecha de pago` })),
        h('div', { class: 'kpi' }, h('div', { class: 'kpi__label', text: 'Presupuestado (eventos del período)' }), h('div', { class: 'kpi__value', text: money(s.period_budget_cents) }), h('div', { class: 'kpi__hint', text: `${s.period_events} evento(s) no cancelados` })),
        h('div', { class: 'kpi' }, h('div', { class: 'kpi__label', text: 'Pendiente de esos eventos' }), h('div', { class: 'kpi__value', text: money(s.period_pending_cents) }), h('div', { class: 'kpi__hint', text: `Cobrado de esos eventos: ${money(s.period_paid_cents)}` })),
        h('div', { class: `kpi${s.pending_total_cents > 0 ? ' kpi--alert' : ''}` }, h('div', { class: 'kpi__label', text: 'Saldo total por cobrar' }), h('div', { class: 'kpi__value', text: money(s.pending_total_cents) }), h('div', { class: 'kpi__hint', text: 'Todas las reservas activas' }))),
      h('div', { class: 'grid-2' },
        h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Ingresos por mes' })),
          s.by_month.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
            h('thead', {}, h('tr', {}, h('th', { text: 'Mes' }), h('th', { class: 'right', text: 'Cobrado' }))),
            h('tbody', {}, s.by_month.map((m) => h('tr', {}, h('td', { style: { textTransform: 'capitalize' }, text: `${monthName(Number(m.month.slice(5)) - 1)} ${m.month.slice(0, 4)}` }), h('td', { class: 'num right', text: money(m.s) })))),
            h('tfoot', {}, h('tr', {}, h('td', { text: 'Total' }), h('td', { class: 'num right', text: money(s.collected_cents) })))))
            : empty('Sin ingresos en el período')),
        h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Por método de pago' })),
          s.by_method.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
            h('thead', {}, h('tr', {}, h('th', { text: 'Método' }), h('th', { class: 'right', text: 'Cobrado' }))),
            h('tbody', {}, s.by_method.map((m) => h('tr', {}, h('td', { text: METHODS[m.method] }), h('td', { class: 'num right', text: money(m.s) }))))))
            : empty('Sin ingresos en el período'))),
      h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Saldos pendientes de cobro' }), h('span', { class: 'muted small', text: 'Reservas activas con deuda' })),
        s.debtors.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table table--cards' },
          h('thead', {}, h('tr', {}, ['Fecha', 'Evento / Cliente', 'Total', 'Cobrado', 'Saldo'].map((x, i) => h('th', { class: i >= 2 ? 'right' : '', text: x })))),
          h('tbody', {}, s.debtors.map((d) => h('tr', { class: 'is-link', onclick: () => { location.hash = `#/reservas/${d.id}`; } },
            h('td', { 'data-label': 'Fecha', class: 'nowrap', text: dateShort(d.event_date) }),
            h('td', {}, h('div', { class: 'cell-main', text: d.event_type }), h('div', { class: 'cell-sub', text: `${d.client_name} · ${d.client_phone}` })),
            h('td', { 'data-label': 'Total', class: 'num right', text: money(d.total_price_cents) }),
            h('td', { 'data-label': 'Cobrado', class: 'num right', text: money(d.paid_cents) }),
            h('td', { 'data-label': 'Saldo', class: 'num right money-due', text: money(d.balance_cents) }))))))
          : empty('No hay saldos pendientes', 'Todas las reservas activas están pagas.')),
      h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Historial de movimientos' }), exportBtn),
        limitNotice(payRes),
        payments.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table table--cards' },
          h('thead', {}, h('tr', {}, ['Fecha', 'Cliente / Evento', 'Tipo', 'Método', 'Importe'].map((x, i) => h('th', { class: i === 4 ? 'right' : '', text: x })))),
          h('tbody', {}, payments.map((p) => h('tr', { class: 'is-link', onclick: () => { location.hash = `#/reservas/${p.event_id}`; } },
            h('td', { 'data-label': 'Fecha', class: 'nowrap', text: dateShort(p.payment_date) }),
            h('td', {}, h('div', { class: 'cell-main', text: p.client_name }), h('div', { class: 'cell-sub', text: `${p.event_type} del ${dateShort(p.event_date)}${p.description ? ` · ${p.description}` : ''}` })),
            h('td', { 'data-label': 'Tipo', text: KINDS[p.kind] }),
            h('td', { 'data-label': 'Método', text: METHODS[p.method] }),
            h('td', { 'data-label': 'Importe', class: `num right ${p.amount_cents < 0 ? 'money-due' : ''}`, text: money(p.amount_cents) })))),
          h('tfoot', {}, h('tr', {}, h('td', { colspan: 4, text: `Total (${payments.length} ${payments.length === 1 ? "movimiento" : "movimientos"})` }), h('td', { class: 'num right', text: money(sumShown) })))))
          : empty('No hay movimientos', 'No se registraron pagos en el período elegido.')),
    );
  }

  root.replaceChildren(
    h('div', { class: 'page-head' }, h('p', { text: 'Ingresos cobrados, presupuestos y saldos. Los pagos se registran desde la ficha de cada reserva.' })),
    h('div', { class: 'toolbar' },
      h('label', { class: 'check-inline' }, 'Desde', fromI), h('label', { class: 'check-inline' }, 'Hasta', toI), methodSel,
      h('button', { class: 'btn btn--primary', text: 'Aplicar', onclick: load }),
      h('span', { class: 'spacer' }),
      presets.map(([l, fn]) => h('button', { class: 'btn btn--sm btn--ghost', text: l, onclick: () => { const [a, b] = fn(); fromI.value = a; toI.value = b; load(); } }))),
    content);
  await load();
}
