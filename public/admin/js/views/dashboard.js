import { h, api, money, moneyShort, badge, dateChip, empty, setTitle, monthName, STATUS, toast } from '../core.js';

function kpi(label, value, hint, href, alert) {
  const tag = href ? 'a' : 'div';
  return h(tag, { class: `kpi${alert ? ' kpi--alert' : ''}`, href },
    h('div', { class: 'kpi__label', text: label }), h('div', { class: 'kpi__value', text: value }), hint ? h('div', { class: 'kpi__hint', text: hint }) : null);
}

/** Gráfico de barras de una sola serie (ingresos cobrados por mes) con tooltip y tabla accesible. */
function incomeChart(monthly) {
  const max = Math.max(...monthly.map((m) => m.income_cents), 1);
  const wrap = h('div', { class: 'chart' });
  const tip = h('div', { class: 'tooltip', hidden: true });
  const plot = h('div', { class: 'chart__plot', 'aria-hidden': 'true' });
  const lastIdx = monthly.length - 1;
  const maxIdx = monthly.findIndex((m) => m.income_cents === max);
  monthly.forEach((m, i) => {
    const pct = (m.income_cents / max) * 100;
    const [y, mo] = m.month.split('-').map(Number);
    const label = `${monthName(mo - 1)} ${y}`;
    const col = h('div', { class: 'chart__col', tabindex: '0', style: { '--h': `${pct}%` } },
      h('div', { class: 'chart__bar', style: { height: `${pct}%` } }),
      // Etiquetas directas solo en el máximo y el mes actual
      (i === lastIdx || i === maxIdx) && m.income_cents > 0 ? h('span', { class: 'chart__val', text: moneyShort(m.income_cents) }) : null);
    const show = () => {
      tip.replaceChildren(h('b', { text: label }), h('br'), `Cobrado: ${money(m.income_cents)}`, h('br'), `Eventos: ${m.events}`);
      tip.hidden = false;
      tip.style.left = `${col.offsetLeft + col.offsetWidth / 2}px`;
      tip.style.top = `${Math.max(col.offsetHeight * (1 - pct / 100) - 8, 30)}px`;
    };
    col.addEventListener('mouseenter', show);
    col.addEventListener('focus', show);
    col.addEventListener('mouseleave', () => { tip.hidden = true; });
    col.addEventListener('blur', () => { tip.hidden = true; });
    plot.append(col);
  });
  const labels = h('div', { class: 'chart__labels', 'aria-hidden': 'true' }, monthly.map((m) => {
    const mo = Number(m.month.split('-')[1]);
    return h('div', {}, h('b', { text: monthName(mo - 1).slice(0, 3) }), `${m.events} ev.`);
  }));
  const table = h('table', { class: 'sr-only' }, h('caption', { text: 'Ingresos cobrados y eventos por mes' }),
    h('thead', {}, h('tr', {}, h('th', { text: 'Mes' }), h('th', { text: 'Cobrado' }), h('th', { text: 'Eventos' }))),
    h('tbody', {}, monthly.map((m) => h('tr', {}, h('td', { text: m.month }), h('td', { text: money(m.income_cents) }), h('td', { text: m.events })))));
  wrap.append(plot, tip, labels, table);
  return wrap;
}

function eventRow(e) {
  return h('li', {}, h('a', { class: 'row-link', href: `#/reservas/${e.id}` },
    dateChip(e.event_date),
    h('div', { class: 'grow' },
      h('div', { class: 'cell-main ellipsis', text: `${e.event_type} · ${e.client_name}` }),
      h('div', { class: 'cell-sub', text: `${e.start_time} a ${e.end_time} · ${e.guests} invitados` })),
    h('div', { class: 'right' }, badge(e.status),
      e.balance_cents > 0 ? h('div', { class: 'cell-sub money-due', text: `Debe ${money(e.balance_cents)}` }) : null)));
}

export async function render(root) {
  setTitle('Inicio');
  const d = await api('/api/admin/dashboard');
  const s = d.stats;
  const [y, m] = d.today.split('-').map(Number);

  const finalize = d.to_finalize.length ? h('div', { class: 'card' },
    h('div', { class: 'card__head' }, h('h2', { text: 'Eventos ya realizados para cerrar' }),
      h('span', { class: 'muted small', text: 'Marcalos como finalizados para mantener el historial al día.' })),
    h('ul', { class: 'list' }, d.to_finalize.map((e) => h('li', {},
      dateChip(e.event_date),
      h('div', { class: 'grow' }, h('a', { href: `#/reservas/${e.id}`, class: 'cell-main', text: `${e.event_type} · ${e.client_name}` }),
        e.balance_cents > 0 ? h('div', { class: 'cell-sub money-due', text: `Saldo pendiente ${money(e.balance_cents)}` }) : h('div', { class: 'cell-sub', text: 'Pagado en su totalidad' })),
      h('button', { perm: 'edit',
        class: 'btn btn--sm', text: 'Finalizar',
        onclick: async (ev) => {
          ev.target.disabled = true;
          try {
            await api(`/api/admin/events/${e.id}/status`, { method: 'POST', body: { status: 'finalizada' } });
            toast('Evento marcado como finalizado.');
            render(root);
          } catch (err) { toast(err.message, 'error'); ev.target.disabled = false; }
        },
      }))))) : null;

  root.replaceChildren(h('div', { class: 'stack' },
    h('div', { class: 'page-head' }, h('div', {}, h('h2', { text: `Hola, este es el resumen de ${monthName(m - 1)} ${y}` })),
      h('div', { class: 'toolbar', style: { margin: 0 } },
        h('a', { class: 'btn', href: '#/calendario', text: 'Ver calendario' }),
        h('a', { perm: 'create', class: 'btn btn--primary', href: '#/reservas/nueva', text: '+ Nueva reserva' }))),
    h('div', { class: 'kpis' },
      kpi('Próximos eventos', s.upcoming_events, `${s.in_progress} en trámite`, '#/reservas'),
      kpi('Reservas confirmadas', s.confirmed_upcoming, 'Desde hoy en adelante', '#/reservas?status=confirmada'),
      kpi('Solicitudes pendientes', s.pending_requests, 'Recibidas desde la web', '#/solicitudes', s.pending_requests > 0),
      kpi('Cobrado este mes', money(s.income_month_cents), `Total histórico ${moneyShort(s.income_total_cents)}`, '#/finanzas'),
      kpi('Saldos por cobrar', money(s.pending_balance_cents), 'Reservas activas', '#/finanzas', s.pending_balance_cents > 0)),
    finalize,
    h('div', { class: 'grid-3-1' },
      h('div', { class: 'card' },
        h('div', { class: 'card__head' }, h('h2', { text: 'Próximos eventos' }), h('a', { href: '#/reservas', class: 'small', text: 'Ver todos' })),
        d.upcoming.length ? h('ul', { class: 'list' }, d.upcoming.map(eventRow))
          : empty('No hay eventos próximos', 'Cuando cargues o apruebes reservas aparecerán acá.', h('a', { perm: 'create', class: 'btn btn--sm', href: '#/reservas/nueva', text: 'Crear reserva' }))),
      h('div', { class: 'card' },
        h('div', { class: 'card__head' }, h('h2', { text: 'Cobrado por mes' }), h('span', { class: 'muted small', text: 'Últimos 6 meses' })),
        h('div', { class: 'card__body' }, incomeChart(d.monthly),
          h('p', { class: 'muted small', style: { marginTop: '.8rem', marginBottom: 0 } },
            `Este mes: ${s.events_this_month} evento(s) confirmados o realizados. "ev." = eventos confirmados o finalizados del mes.`)))),
    h('div', { class: 'card' }, h('div', { class: 'card__head' }, h('h2', { text: 'Referencia de estados' })),
      h('div', { class: 'card__body', style: { display: 'flex', flexWrap: 'wrap', gap: '.5rem' } },
        Object.keys(STATUS).map((k) => badge(k)),
        h('p', { class: 'muted small', style: { width: '100%', margin: '.4rem 0 0' } },
          'Solo las reservas "Confirmada" y "Finalizada" bloquean la fecha en el calendario público.'))),
  ));
}
