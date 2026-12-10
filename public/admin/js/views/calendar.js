import { h, api, badge, money, dateLong, setTitle, modal, monthName, STATUS } from '../core.js';

const DOW = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const iso = (d) => d.toISOString().slice(0, 10);
const utc = (s) => new Date(`${s}T00:00:00Z`);
const addDays = (s, n) => { const d = utc(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const mondayOf = (s) => { const d = utc(s); return addDays(s, -((d.getUTCDay() + 6) % 7)); };

// Estado persistente mientras se navega por el panel
const state = { mode: 'month', anchor: null, cancelled: false };

export async function render(root, { query }) {
  setTitle('Calendario');
  if (query.get('date')) state.anchor = query.get('date');
  const body = h('div');
  const title = h('h2');
  const modeSeg = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Vista' });

  async function load() {
    let from; let to;
    const a = state.anchor;
    if (state.mode === 'month') {
      const first = `${a.slice(0, 7)}-01`;
      from = mondayOf(first);
      const lastDay = iso(new Date(Date.UTC(Number(a.slice(0, 4)), Number(a.slice(5, 7)), 0)));
      to = addDays(mondayOf(lastDay), 6);
      title.textContent = `${monthName(Number(a.slice(5, 7)) - 1)} ${a.slice(0, 4)}`;
    } else {
      from = mondayOf(a);
      to = addDays(from, 6);
      const [, fm, fd] = from.split('-').map(Number);
      const [ty, tm, td] = to.split('-').map(Number);
      title.textContent = `${fd} ${monthName(fm - 1).slice(0, 3)} – ${td} ${monthName(tm - 1).slice(0, 3)} ${ty}`;
    }
    modeSeg.replaceChildren(...[['month', 'Mes'], ['week', 'Semana']].map(([k, l]) => h('button', {
      type: 'button', class: state.mode === k ? 'is-on' : '', 'aria-pressed': String(state.mode === k), text: l, onclick: () => { state.mode = k; load(); },
    })));
    body.style.opacity = '.5';
    const data = await api(`/api/admin/calendar?from=${from}&to=${to}${state.cancelled ? '&cancelled=1' : ''}`);
    body.style.opacity = '';
    body.replaceChildren(grid(from, to, data));
  }

  function grid(from, to, data) {
    const byDay = {};
    for (const e of data.events) (byDay[e.event_date] = byDay[e.event_date] || { ev: [], rq: [] }).ev.push(e);
    for (const r of data.requests) (byDay[r.event_date] = byDay[r.event_date] || { ev: [], rq: [] }).rq.push(r);
    const isWeek = state.mode === 'week';
    const cells = [];
    const month = state.anchor.slice(0, 7);
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const items = byDay[d] || { ev: [], rq: [] };
      const blocked = items.ev.some((e) => e.status === 'confirmada' || e.status === 'finalizada');
      const cls = ['cal-cell'];
      if (!isWeek && d.slice(0, 7) !== month) cls.push('cal-cell--out');
      if (d === data.today) cls.push('cal-cell--today');
      if (blocked) cls.push('cal-cell--blocked');
      const max = isWeek ? 99 : 3;
      const all = [...items.ev.map((e) => ({ t: 'e', e })), ...items.rq.map((r) => ({ t: 'r', r }))];
      const dayNum = Number(d.slice(8));
      cells.push(h('div', { class: cls.join(' '), 'aria-label': `${dateLong(d)}${blocked ? ', fecha bloqueada' : ''}` },
        h('div', { class: 'cal-cell__head' },
          h('span', { class: 'cal-num', text: dayNum }),
          isWeek ? h('span', { class: 'small muted', text: `${DOW[(utc(d).getUTCDay() + 6) % 7]}${blocked ? ' · bloqueada' : ''}` }) : null,
          h('a', { class: 'cal-add', href: `#/reservas/nueva?date=${d}`, title: 'Nueva reserva en esta fecha', 'aria-label': `Nueva reserva el ${dateLong(d)}`, text: '+' })),
        all.slice(0, max).map((it) => (it.t === 'e' ? eventChip(it.e, isWeek) : requestChip(it.r, isWeek))),
        all.length > max ? h('button', { class: 'cal-ev cal-more', style: { borderLeft: 0, background: 'none' }, text: `+${all.length - max} más`, onclick: () => { state.mode = 'week'; state.anchor = d; load(); } }) : null));
    }
    return h('div', { class: 'calendar' },
      h('div', { class: `cal-dow${isWeek ? ' cal-dow--week' : ''}`, 'aria-hidden': 'true' }, DOW.map((x) => h('span', { text: x }))),
      h('div', { class: isWeek ? 'cal-week' : 'cal-month' }, cells));
  }

  function eventChip(e, detailed) {
    return h('button', { type: 'button', class: `cal-ev st-${e.status}`, title: `${e.start_time} ${e.event_type} · ${e.client_name} (${STATUS[e.status]})`, onclick: () => quickView(e) },
      h('span', { class: 'cal-ev__t', text: e.start_time }), h('span', { class: 'cal-ev__n', text: ` ${e.event_type}` }), detailed ? h('small', { text: `${e.client_name} · ${STATUS[e.status]} · hasta ${e.end_time}` }) : null);
  }
  function requestChip(r, detailed) {
    return h('a', { class: 'cal-ev cal-ev--req', href: `#/solicitudes/${r.id}`, title: `Solicitud web: ${r.full_name} (${r.event_type})` },
      h('span', { class: 'cal-ev__t', text: r.start_time }), h('span', { class: 'cal-ev__n', text: ' Solicitud' }), detailed ? h('small', { text: `${r.full_name} · ${r.event_type} · ${r.guests} inv.` }) : null);
  }

  function quickView(e) {
    const m = modal({
      title: `${e.event_type} · ${e.client_name}`, width: '440px',
      body: h('dl', { class: 'dl' },
        h('dt', { text: 'Fecha' }), h('dd', { text: dateLong(e.event_date) }),
        h('dt', { text: 'Horario' }), h('dd', { text: `${e.start_time} a ${e.end_time}` }),
        h('dt', { text: 'Invitados' }), h('dd', { text: e.guests }),
        h('dt', { text: 'Estado' }), h('dd', {}, badge(e.status)),
        h('dt', { text: 'Teléfono' }), h('dd', { text: e.client_phone }),
        h('dt', { text: 'Total' }), h('dd', { class: 'num', text: money(e.total_price_cents) }),
        h('dt', { text: 'Saldo' }), h('dd', { class: `num ${e.balance_cents > 0 ? 'money-due' : 'money-ok'}`, text: e.balance_cents > 0 ? money(e.balance_cents) : 'Pagado' })),
      footer: [h('button', { class: 'btn', text: 'Cerrar', onclick: () => m.close() }), h('a', { class: 'btn btn--primary', href: `#/reservas/${e.id}`, text: 'Ver reserva', onclick: () => m.close() })],
    });
  }

  const move = (dir) => {
    if (state.mode === 'month') {
      const d = utc(`${state.anchor.slice(0, 7)}-01`);
      d.setUTCMonth(d.getUTCMonth() + dir);
      state.anchor = iso(d);
    } else state.anchor = addDays(state.anchor, 7 * dir);
    load();
  };

  if (!state.anchor) {
    const t = new Date();
    state.anchor = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  }
  root.replaceChildren(
    h('div', { class: 'cal-head' },
      h('button', { class: 'icon-btn', 'aria-label': 'Anterior', text: '‹', onclick: () => move(-1) }),
      h('button', { class: 'icon-btn', 'aria-label': 'Siguiente', text: '›', onclick: () => move(1) }),
      title,
      h('button', { class: 'btn btn--sm', text: 'Hoy', onclick: () => { const t = new Date(); state.anchor = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; load(); } }),
      h('span', { style: { flex: 1 } }),
      h('label', { class: 'check-inline' }, h('input', { type: 'checkbox', checked: state.cancelled, onchange: (e) => { state.cancelled = e.target.checked; load(); } }), 'Mostrar canceladas'),
      modeSeg),
    body,
    h('div', { class: 'cal-legend' }, Object.keys(STATUS).map((k) => badge(k)),
      h('span', { class: 'badge', style: { border: '1px dashed var(--line-2)', color: 'var(--neutral)' }, text: 'Solicitud web (no bloquea)' }),
      h('span', { class: 'badge', style: { background: 'repeating-linear-gradient(135deg,var(--surface),var(--surface) 4px,var(--stripe) 4px,var(--stripe) 6px)', color: 'var(--text)' }, text: 'Día bloqueado' })),
  );
  await load();
}
