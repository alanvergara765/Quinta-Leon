/*
 * Ayuda: guías cortas, paso a paso, para aprender a usar el panel.
 * Todo el contenido es texto fijo; no consulta la base de datos.
 */
import { h, setTitle } from '../core.js';

// Cada guía: título, en qué sección se hace (con enlace), pasos y un consejo opcional.
const GUIDES = [
  {
    group: 'Lo de todos los días',
    items: [
      {
        title: 'Responder una solicitud que llegó desde la página',
        where: ['Solicitudes', '#/solicitudes'],
        steps: [
          'Entrá a Solicitudes. El número dorado al lado de Solicitudes, en el menú, indica cuántas hay sin responder.',
          'Tocá la solicitud para ver los datos de la persona y del evento.',
          'Si querés contestarle, tocá "Responder por WhatsApp", revisá el mensaje y envialo.',
          'Si acordaron el evento, tocá "Aprobar y crear reserva", completá el precio total y guardá.',
          'Si no se puede hacer, tocá "Rechazar" y escribí el motivo.',
        ],
        tip: 'Una solicitud no ocupa la fecha. La fecha se bloquea recién cuando la reserva está Confirmada.',
      },
      {
        title: 'Confirmar una reserva',
        where: ['Reservas', '#/reservas'],
        steps: [
          'Abrí la reserva desde Reservas o desde el Calendario.',
          'Tocá "Cambiar estado" y elegí "Confirmada" (o "Confirmar reserva" si aparece el botón).',
          'Guardá. Desde ese momento el horario queda ocupado y la página pública lo muestra como no disponible.',
        ],
        tip: 'Si otro evento confirmado ya ocupa ese horario, el sistema no te deja confirmar y te dice cuál es.',
      },
      {
        title: 'Registrar una seña o un pago',
        where: ['Reservas', '#/reservas'],
        steps: [
          'Abrí la reserva del cliente.',
          'En la parte de Pagos, tocá "+ Registrar pago".',
          'Elegí el tipo (Seña, Pago parcial, Cuota o Pago final), el importe, la fecha y el método (efectivo, transferencia u otro).',
          'Guardá. El saldo pendiente se actualiza solo.',
          'Si querés darle un comprobante, tocá "Recibo" en ese pago e imprimilo o guardalo como PDF.',
        ],
        tip: 'El sistema no deja cargar más de lo que se debe. Para devolver dinero, usá el tipo "Ajuste / devolución".',
      },
      {
        title: 'Ver qué eventos hay y qué días están libres',
        where: ['Calendario', '#/calendario'],
        steps: [
          'Entrá a Calendario. Con los botones "Mes" y "Semana" cambiás la vista.',
          'Cada color indica el estado del evento. Tocá un evento para ver sus datos.',
          'Con las flechas ‹ › pasás de mes y con "Hoy" volvés a la fecha actual.',
        ],
      },
    ],
  },
  {
    group: 'Reservas y clientes',
    items: [
      {
        title: 'Cargar una reserva a mano (por ejemplo, si te llamaron)',
        where: ['Reservas', '#/reservas/nueva'],
        steps: [
          'En Reservas, tocá "+ Nueva reserva".',
          'Elegí el cliente o creá uno nuevo con su nombre y teléfono.',
          'Completá tipo de evento, fecha, hora de inicio y fin, e invitados.',
          'Marcá los servicios contratados y poné el precio total (o tocá "Calcular desde servicios").',
          'Elegí el estado y tocá "Crear reserva".',
        ],
        tip: 'Si el evento termina después de medianoche (por ejemplo de 22 a 4), el sistema lo entiende solo.',
      },
      {
        title: 'Cambiar datos o cancelar una reserva',
        where: ['Reservas', '#/reservas'],
        steps: [
          'Abrí la reserva.',
          'Para cambiar fecha, horario, invitados o precio, tocá "Editar" y guardá.',
          'Para darla de baja, tocá "Cancelar reserva" y escribí el motivo. La fecha vuelve a quedar libre.',
        ],
        tip: '"Eliminar" solo aparece si la reserva no tiene pagos. Si ya hubo pagos, usá "Cancelar reserva" para no perder el historial.',
      },
      {
        title: 'Buscar un cliente y ver sus eventos',
        where: ['Clientes', '#/clientes'],
        steps: [
          'Entrá a Clientes y escribí parte del nombre o del teléfono en el buscador.',
          'Tocá el cliente para ver sus datos de contacto y todos sus eventos.',
          'Con "Editar" podés corregir el teléfono, el correo o la dirección.',
        ],
      },
    ],
  },
  {
    group: 'Documentos y mensajes',
    items: [
      {
        title: 'Mandar un presupuesto al cliente',
        where: ['Reservas', '#/reservas'],
        steps: [
          'Abrí la reserva y tocá "Presupuesto".',
          'Tocá "Imprimir / Guardar PDF" y, en la ventana que se abre, elegí "Guardar como PDF".',
          'Compartí el PDF por WhatsApp o correo. También podés tocar "Enviar por WhatsApp" para mandar un mensaje con el resumen.',
        ],
      },
      {
        title: 'Pasarle los datos del evento a un proveedor',
        where: ['Reservas', '#/reservas'],
        steps: [
          'Abrí la reserva y tocá "Hoja para proveedores".',
          'La hoja muestra fecha, horario, invitados y servicios, sin precios ni pagos.',
          'Si querés, marcá incluir el teléfono del cliente o las observaciones, y escribí indicaciones (por ejemplo, a qué hora llegar).',
          'Tocá "Enviar por WhatsApp" y elegí el contacto del proveedor, o imprimila.',
        ],
      },
      {
        title: 'Mandarle un WhatsApp al cliente',
        where: ['Reservas', '#/reservas'],
        steps: [
          'Abrí la reserva y tocá el botón verde "WhatsApp".',
          'Elegí el mensaje: presupuesto, confirmación o recordatorio de saldo.',
          'Podés cambiar el texto antes de enviarlo. Tocá "Abrir WhatsApp" y después enviar.',
        ],
      },
    ],
  },
  {
    group: 'Plata',
    items: [
      {
        title: 'Saber cuánto se cobró y cuánto falta cobrar',
        where: ['Pagos y finanzas', '#/finanzas'],
        steps: [
          'En Inicio ves un resumen: lo cobrado, lo que falta cobrar y los próximos eventos.',
          'En Pagos y finanzas elegí las fechas y tocá "Aplicar" para ver lo cobrado en ese período, separado por método de pago.',
          'Abajo aparece la lista de reservas que todavía deben plata.',
        ],
        tip: 'Saldo pendiente = precio total del evento menos todo lo que se pagó.',
      },
    ],
  },
  {
    group: 'Configuración del sitio',
    items: [
      {
        title: 'Cambiar los datos que aparecen en la página',
        where: ['Configuración', '#/configuracion'],
        steps: [
          'Entrá a Configuración.',
          'Completá la descripción del salón, dirección, teléfono, WhatsApp, correo, capacidad y horario de atención.',
          'Tocá "Guardar datos del negocio". Los cambios se ven enseguida en la página pública.',
        ],
      },
      {
        title: 'Subir fotos del salón',
        where: ['Configuración', '#/configuracion'],
        steps: [
          'En Configuración, buscá "Galería de fotos".',
          'Elegí una foto (JPG, PNG o WEBP, de hasta 4 MB) y escribí una descripción corta.',
          'La primera foto se usa también de fondo en la portada.',
        ],
        tip: 'Mientras no haya fotos reales, la página muestra imágenes marcadas como "provisionales".',
      },
      {
        title: 'Cargar los servicios y sus precios',
        where: ['Servicios', '#/servicios'],
        steps: [
          'Entrá a Servicios. Los que dicen "demo" son de ejemplo: editalos o desactivalos.',
          'Tocá "+ Nuevo servicio", poné nombre, descripción y precio (opcional) y guardá.',
          'Si un servicio ya no se ofrece, desactivalo: deja de verse en la página pero queda en las reservas viejas.',
        ],
        tip: 'Los precios de los servicios son de uso interno: no se muestran en la página pública.',
      },
      {
        title: 'Cambiar mi contraseña',
        where: ['Configuración', '#/configuracion'],
        steps: [
          'En Configuración, en "Mi contraseña", escribí la actual y la nueva (10 caracteres o más, con letras y números).',
          'Tocá "Cambiar contraseña". Si tenías el panel abierto en otro celular o computadora, esa sesión se cierra.',
        ],
      },
      {
        title: 'Dar acceso a otra persona (usuarios adicionales)',
        where: ['Configuración', '#/configuracion'],
        steps: [
          'Solo la cuenta principal (el propietario) puede hacerlo. En Configuración, en "Usuarios del panel", tocá "+ Nuevo usuario".',
          'Escribí su nombre y el usuario con el que va a entrar. No se eligen permisos: todos los usuarios adicionales pueden lo mismo.',
          'Un usuario adicional atiende solicitudes (aprobar, rechazar, reabrir), carga y modifica reservas, las cancela, registra y corrige pagos, y maneja clientes y servicios.',
          'No puede eliminar registros, cambiar la configuración del sitio ni la galería, ni administrar usuarios.',
          'En "Tiempo de acceso" elegí Temporal (de 1 minuto a 24 horas) o Permanente. Poné una contraseña de 10 caracteres o más, con letras y números, y tocá "Crear usuario".',
          'Para quitarle el acceso en el momento, tocá "Desactivar": se le cierra la sesión enseguida. Con "Editar" podés restablecer su contraseña o darle más tiempo.',
        ],
        tip: 'No compartas tu propio usuario: cada persona debe tener el suyo. Cancelar una reserva no la borra; borrar definitivamente es solo del propietario.',
      },
    ],
  },
];

const STATES = [
  ['Solicitud pendiente', 'Llegó el pedido, todavía no se respondió.'],
  ['Presupuesto enviado', 'Ya le pasaste el precio al cliente.'],
  ['Seña pendiente', 'El cliente aceptó y falta que pague la seña.'],
  ['Confirmada', 'La fecha queda reservada y bloqueada en el calendario.'],
  ['Finalizada', 'El evento ya se hizo.'],
  ['Cancelada', 'Se dio de baja; la fecha vuelve a quedar libre.'],
];

function guide(g) {
  return h('details', { class: 'help-item' },
    h('summary', {}, h('span', { text: g.title })),
    h('div', { class: 'help-item__body' },
      h('p', { class: 'small muted' }, 'Se hace en: ', h('a', { href: g.where[1], text: g.where[0] })),
      h('ol', {}, g.steps.map((s) => h('li', { text: s }))),
      g.tip ? h('p', { class: 'help-tip' }, h('strong', { text: 'Para tener en cuenta: ' }), g.tip) : null));
}

export function render(root) {
  setTitle('Ayuda');
  const noResults = h('p', { class: 'empty', hidden: true, text: 'No encontramos ayuda con esa palabra. Probá con otra, por ejemplo "pago" o "fecha".' });
  const groups = GUIDES.map((grp) => h('section', { class: 'card help-group' },
    h('div', { class: 'card__head' }, h('h2', { text: grp.group })),
    h('div', { class: 'card__body card__body--flush' }, grp.items.map(guide))));

  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const search = h('input', {
    type: 'search', class: 'help-search', placeholder: 'Buscar ayuda… (ej.: seña, cancelar, fotos)', 'aria-label': 'Buscar en la ayuda',
    oninput: (ev) => {
      const q = norm(ev.target.value.trim());
      let shown = 0;
      groups.forEach((sec) => {
        let any = false;
        sec.querySelectorAll('.help-item').forEach((d) => {
          const hit = !q || norm(d.textContent).includes(q);
          d.hidden = !hit;
          d.open = Boolean(q) && hit;
          if (hit) { any = true; shown += 1; }
        });
        sec.hidden = !any;
      });
      noResults.hidden = shown > 0;
    },
  });

  root.replaceChildren(h('div', { class: 'stack help' },
    h('p', { class: 'muted', style: { margin: 0 }, text: 'Guías cortas para usar el panel. Tocá una pregunta para ver los pasos.' }),
    h('div', { class: 'card' }, h('div', { class: 'card__body' },
      h('h2', { style: { marginTop: 0 }, text: 'Cómo funciona, en 4 pasos' }),
      h('ol', { class: 'help-flow' },
        h('li', {}, h('strong', { text: 'Llega una solicitud' }), ' desde la página pública. No ocupa la fecha.'),
        h('li', {}, h('strong', { text: 'La aprobás' }), ' y se crea una reserva con el cliente y el precio.'),
        h('li', {}, h('strong', { text: 'La confirmás' }), ' cuando paga la seña: la fecha queda bloqueada.'),
        h('li', {}, h('strong', { text: 'Registrás los pagos' }), ' y el sistema calcula solo cuánto falta.')))),
    search,
    noResults,
    ...groups,
    h('section', { class: 'card' },
      h('div', { class: 'card__head' }, h('h2', { text: 'Qué significa cada estado' })),
      h('div', { class: 'card__body' }, h('dl', { class: 'help-states' }, STATES.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])))),
  ));
}
