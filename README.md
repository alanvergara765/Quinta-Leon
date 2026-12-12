# Quinta León — Sistema integral de gestión y plataforma web

Sistema web para el salón de fiestas **Quinta León** (Famaillá, Tucumán, Argentina), desarrollado como proyecto de Prácticas Profesionalizantes.

Reemplaza los cuadernos, las agendas y los mensajes sueltos por una única plataforma con dos partes conectadas a la misma base de datos:

| Entorno | Dirección | Para quién |
|---|---|---|
| **Sitio público** | `/` | Clientes: conocer el salón, consultar fechas libres y enviar solicitudes |
| **Panel administrativo** | `/admin` | Propietario: reservas, calendario, clientes, pagos, servicios y configuración |

---

## 1. Problemas que resuelve

| Problema | Solución en el sistema |
|---|---|
| Superposición de reservas | Validación de horarios en el servidor y, además, *triggers* en la base de datos que impiden confirmar dos eventos en el mismo intervalo (incluso eventos que pasan la medianoche). |
| Dificultad para consultar fechas | Calendario público de disponibilidad y calendario administrativo (vista mensual y semanal). |
| Datos de clientes desordenados | Módulo de clientes con búsqueda por nombre o teléfono e historial de eventos. |
| Sin seguimiento de señas y pagos | Historial de pagos por evento (señas, pagos parciales, cuotas, pago final, ajustes). |
| Saldos desconocidos | Saldo calculado automáticamente: **precio total − pagos registrados**. |
| Ingresos por evento desconocidos | Módulo de finanzas: cobrado por período, por mes y por método, saldos por cobrar y exportación a CSV. |

---

## 2. Funcionalidades

### Sitio público
- Secciones **Inicio, Nosotros, Galería, Servicios, Disponibilidad, Solicitar evento y Contacto**.
- **Calendario de disponibilidad**: muestra solo si una fecha está libre, ocupada o parcialmente ocupada. **Nunca** muestra nombres, teléfonos, tipos de evento ni importes.
- **Formulario de solicitud** con validación en el navegador y en el servidor, confirmación visual con número de solicitud y manejo de errores (fecha ocupada, datos inválidos, sin conexión).
- Protección antispam: campo trampa para bots y límite de 5 solicitudes **guardadas** cada 15 minutos por conexión (los intentos con errores no cuentan, así un cliente que se equivoca no queda bloqueado). Si se envía dos veces la misma solicitud (mismo teléfono, fecha y hora), no se duplica: se responde con el número de la que ya estaba.
- Toda la información del negocio (teléfono, dirección, redes, textos, fotos) se carga desde el panel.

### Panel administrativo
- **Inicio (dashboard)**: próximos eventos, reservas confirmadas, solicitudes pendientes, cobrado del mes, saldos por cobrar, eventos ya realizados para cerrar y gráfico de lo cobrado en los últimos 6 meses.
- **Solicitudes**: bandeja de entrada de la web. Se pueden **aprobar** (crea el cliente y la reserva con el estado elegido) o **rechazar**, y detecta clientes ya registrados.
- **Reservas**: alta manual, listado con filtros, ficha completa, edición, cambio de estado, cancelación con motivo y verificación de disponibilidad en vivo.
- **Calendario**: vista mensual y semanal, colores por estado, días bloqueados marcados y acceso rápido para crear una reserva en una fecha.
- **Clientes**: alta, edición, búsqueda, datos de contacto (con acceso directo a WhatsApp) e historial.
- **Pagos y finanzas**: totales presupuestados, cobrados y pendientes; ingresos por mes y por método; deudores; historial de movimientos y exportación a CSV.
- **Servicios**: alta, edición, activación y desactivación, precio de lista y unidad (por evento, por invitado, por hora o por unidad).
- **Configuración**: datos del negocio, galería de fotos, usuarios administradores y cambio de contraseña.

### Estados de una reserva

| Estado | ¿Bloquea la fecha? |
|---|---|
| Solicitud pendiente | No |
| Presupuesto enviado | No |
| Seña pendiente | No |
| **Confirmada** | **Sí** |
| Cancelada | No (libera la fecha) |
| **Finalizada** | **Sí** (histórico) |

Reglas:
- Varias reservas *en trámite* pueden coexistir en el mismo horario, pero **solo una puede confirmarse**.
- No se puede cargar una reserva (ni enviar una solicitud desde la web) sobre un horario ya confirmado.
- Si la hora de fin es menor que la de inicio, el evento termina al día siguiente (por ejemplo, de 21:00 a 05:00).
- Se puede configurar un **margen mínimo entre eventos** (tiempo de limpieza y armado).
- No se puede finalizar un evento que todavía no ocurrió.

### Reglas de pagos
- Los importes deben ser positivos, con hasta 2 decimales, y **no pueden superar el saldo pendiente**.
- La fecha del pago no puede ser futura.
- El tipo **«Ajuste / devolución»** es la funcionalidad explícita para correcciones: admite importes negativos, exige una descripción y nunca deja el total cobrado por debajo de 0 ni por encima del precio.
- En una reserva cancelada solo se admiten ajustes (por ejemplo, la devolución de una seña).
- El precio total de una reserva no puede bajarse por debajo de lo ya cobrado.
- Una reserva con pagos no se puede eliminar, solo cancelar, para conservar el historial.

---

## 3. Tecnologías

| Capa | Tecnología | Por qué |
|---|---|---|
| Frontend | HTML5, CSS3 y JavaScript (módulos ES), sin frameworks | Coincide con el documento del proyecto, no requiere compilación y es fácil de estudiar. |
| Backend | **Node.js 20+** con **Express 5** | Gratuito, liviano y con hosting económico disponible. |
| Base de datos | **SQLite** con `@libsql/client`: un archivo local en tu computadora y **Turso** (SQLite en la nube) en producción | Base de datos SQL real, relacional y transaccional. Localmente no necesita instalar nada; en Vercel los datos quedan guardados en Turso, que tiene plan gratuito. |
| Seguridad | `bcryptjs`, `helmet` (CSP y cabeceras) | Contraseñas con hash y cabeceras de seguridad. |
| Subida de fotos | `multer` y **Vercel Blob** | Validación de tipo, tamaño y firma real del archivo. En producción se guardan en Vercel Blob; localmente, en la carpeta `uploads/`. |
| Tipografías | Cormorant Garamond e Inter (licencia OFL) | Se sirven desde el propio sitio (`public/fonts`), sin depender de terceros. |
| Tests | `node:test` y Playwright | Pruebas de API y prueba de punta a punta en un celular emulado. |

> Si en el futuro se necesitaran muchos usuarios simultáneos o varios servidores, el esquema SQL puede migrarse a PostgreSQL o MySQL con cambios menores.

### Estructura del proyecto

```
quinta-leon/
├── server/
│   ├── server.js            Punto de entrada
│   ├── app.js               Express: seguridad, rutas, errores
│   ├── config.js            Variables de entorno
│   ├── db.js                Conexión (SQLite/Turso), esquema SQL, triggers y datos iniciales
│   ├── auth.js              Login, sesiones, CSRF, límite de intentos
│   ├── lib/
│   │   ├── events.js        Reglas de negocio: reservas y pagos
│   │   ├── availability.js  Disponibilidad y superposiciones
│   │   ├── storage.js       Fotos: Vercel Blob o carpeta local
│   │   ├── validate.js      Validación de datos
│   │   └── time.js          Fechas y horas (zona horaria del negocio)
│   └── routes/
│       ├── public.js        API pública
│       ├── admin-core.js    Sesión, clientes, servicios, configuración, usuarios, galería
│       └── admin-events.js  Reservas, calendario, solicitudes, pagos, finanzas, dashboard
├── public/
│   ├── index.html, css/, js/, img/   Sitio público
│   └── admin/                        Panel administrativo
├── api/index.js             Punto de entrada para Vercel
├── vercel.json              Configuración de Vercel
├── scripts/
│   ├── create-admin.js      Crear usuario (el primero es la cuenta principal) o cambiar contraseña
│   ├── owner.js             Ver usuarios y asignar la cuenta principal por ID
│   └── seed-demo.js         Cargar datos de demostración
├── tests/                   Pruebas automatizadas
├── data/                    Base de datos (se crea sola, no se sube al repositorio)
└── uploads/                 Fotos subidas desde el panel
```

---

## 4. Base de datos

Modelo relacional, con claves foráneas, restricciones `CHECK` y triggers.

Para el informe: `docs/anexos-tecnicos.pdf` trae el diagrama Entidad-Relación completo (Anexo 3) y la tabla de pruebas de caja negra (Anexo 4). El diagrama también está en `docs/diagrama-entidad-relacion.png` y `.svg`.

```mermaid
erDiagram
    users ||--o{ sessions : "tiene"
    users ||--o{ payments : "registra"
    clients ||--o{ events : "contrata"
    clients ||--o{ requests : "origina"
    requests ||--o| events : "se convierte en"
    requests ||--o{ request_services : "pide"
    services ||--o{ request_services : ""
    events ||--o{ event_services : "incluye"
    services ||--o{ event_services : ""
    events ||--o{ payments : "recibe"
```

| Tabla | Contenido |
|---|---|
| `users` | Administradores (usuario, nombre, hash de la contraseña, activo). |
| `sessions` | Sesiones abiertas (solo se guarda el hash del token). |
| `clients` | Clientes: nombre, teléfono, correo, DNI/CUIT, dirección, notas. |
| `requests` | Solicitudes enviadas desde la web (pendiente, aprobada o rechazada). |
| `request_services` | Servicios que pidió cada solicitud. |
| `events` | Reservas: cliente, tipo, fecha, horario, invitados, precio total, estado, observaciones. |
| `event_services` | Servicios contratados por reserva (cantidad y precio unitario acordado). |
| `payments` | Movimientos: importe, fecha, método, tipo, descripción y quién lo cargó. |
| `services` | Servicios del salón (los de demostración llevan la marca `is_demo`). |
| `gallery_images` | Fotos de la galería pública. |
| `settings` | Datos del negocio editables desde el panel. |

Detalles de integridad:
- Los importes se guardan en **centavos (enteros)** para evitar errores de redondeo.
- `CHECK (amount_cents > 0 OR kind = 'ajuste')`: solo los ajustes pueden ser negativos.
- `ON DELETE RESTRICT`: no se puede borrar un cliente con reservas, ni una reserva con pagos.
- Los triggers `trg_events_no_overlap_*` rechazan dos eventos confirmados o finalizados que se superpongan, incluso si alguien saltea la aplicación.
- El esquema se crea automáticamente la primera vez que se inicia el sistema.

---

## 5. Instalación

### Requisitos
- **Node.js 20 o superior** (recomendado: 22 LTS). Se descarga gratis desde https://nodejs.org
- No hace falta instalar ningún servidor de base de datos.

### Pasos

```bash
# 1. Entrar a la carpeta del proyecto
cd quinta-leon

# 2. Instalar dependencias
npm install

# 3. Crear el archivo de configuración
cp .env.example .env        # En Windows: copy .env.example .env

# 4. Crear el primer usuario administrador
npm run create-admin

# 5. (Opcional) Cargar datos de demostración para presentar el sistema
npm run seed:demo

# 6. Iniciar
npm start
```

Después, abrir:
- Sitio público: http://localhost:3000
- Panel administrativo: http://localhost:3000/admin

Para desarrollo, `npm run dev` reinicia el servidor automáticamente cuando se modifica el código.

### Variables de entorno (`.env`)

| Variable | Valor por defecto | Descripción |
|---|---|---|
| `PORT` | `3000` | Puerto del servidor. |
| `NODE_ENV` | `development` | En `production` las cookies se marcan como seguras (requiere HTTPS). |
| `DATABASE_PATH` | `./data/quinta-leon.db` | Archivo de la base de datos SQLite local. |
| `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` | vacío | Base de datos en la nube (Turso). Si están, se usan en lugar del archivo local. En Vercel las agrega la integración. |
| `BLOB_READ_WRITE_TOKEN` | vacío | Fotos en Vercel Blob (token explícito). |
| `ADMIN_RESET_PASSWORD` | vacío | Poner `1` junto con `ADMIN_USERNAME` y `ADMIN_PASSWORD` para restablecer esa clave si se perdió el acceso. Quitarla después. |
| `BLOB_STORE_ID` | vacío | Fotos en Vercel Blob sin token: en Vercel la librería se autentica sola (OIDC). Si ambas están vacías, las fotos se guardan en `UPLOADS_DIR`. |
| `UPLOADS_DIR` | `./uploads` | Carpeta de las fotos subidas. |
| `APP_TIMEZONE` | `America/Argentina/Tucuman` | Zona horaria para calcular «hoy» y los próximos eventos. |
| `SESSION_HOURS` | `12` | Duración de la sesión del panel. |
| `TRUST_PROXY` | `0` | Poner `1` si el sitio está detrás de un proxy (Railway, Render, Nginx). En Vercel se activa solo. |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | vacío | Opcional: crea el primer usuario al iniciar si la base no tiene ninguno; ese usuario queda como cuenta principal. |
| `OWNER_USER_ID` | vacío | ID interno de la cuenta principal, para instalaciones que ya tenían usuarios antes de este modelo. Solo se aplica si todavía no hay cuenta principal; no sirve para cambiarla. |

> El archivo `.env` contiene configuración privada: **no debe subirse al repositorio** (ya está en `.gitignore`). El frontend no contiene credenciales ni claves.

### Crear el primer usuario administrador

**Opción A (recomendada)**: de forma interactiva, con la contraseña oculta.
```bash
npm run create-admin
```

**Opción B**: en una sola línea (útil en servidores).
```bash
npm run create-admin -- --user propietario --name "Nombre Apellido" --password "UnaClaveSegura2026"
```

**Opción C**: completar `ADMIN_USERNAME` y `ADMIN_PASSWORD` en el `.env` antes del primer inicio. Después, borrar `ADMIN_PASSWORD` del archivo.

La contraseña debe tener al menos 10 caracteres y combinar letras y números. Para **cambiar una contraseña olvidada**, ejecutar de nuevo `npm run create-admin` con el mismo usuario. Desde el panel, la cuenta principal crea los usuarios adicionales.

### Cuenta principal (propietario)
El primer usuario de una instalación nueva queda registrado como **cuenta principal**, por su ID interno (tabla `system_owner`), nunca por su nombre. En una base que ya tenía usuarios, el sistema **no elige a ninguno**: hasta que se asigne, nadie puede administrar usuarios, cambiar la configuración ni eliminar registros, y el panel muestra la lista de cuentas con su ID para identificarla.

```bash
npm run owner -- --list      # muestra ID, nombre exacto (entre comillas) y estado de cada usuario; no cambia nada
npm run owner -- --set 2     # asigna la cuenta principal al usuario con ID 2 (activo y sin vencimiento)
```
En Vercel, en lugar del comando: agregar la variable `OWNER_USER_ID` con ese ID y volver a desplegar. La asignación se hace una sola vez; la base impide después desactivar, poner vencimiento o borrar esa cuenta.

### Datos de demostración
`npm run seed:demo` carga 4 clientes ficticios, 5 reservas con pagos y 1 solicitud, todos con la marca **«(DEMO)»**. Solo funciona si la base no tiene reservas. Para empezar de cero, detener el sistema y borrar el archivo `data/quinta-leon.db`.

Los **servicios** que aparecen al instalar («Alquiler del salón», «Catering», etc.) también son **de demostración** y llevan la etiqueta «demo» o «Ejemplo». El propietario debe reemplazarlos por los reales en *Panel → Servicios*.

---

## 6. Pruebas

```bash
npm test          # suite de regresión (tests/)
npm run test:qa   # pruebas de la auditoría QA (qa/)
```

**`npm test`** ejecuta, entre otras:
- **`tests/api.test.js`**: solicitudes públicas, aprobación y rechazo, superposiciones (también con eventos que cruzan la medianoche y la defensa en la base de datos), calendario, privacidad de la disponibilidad pública, pagos parciales, cálculo de saldos, validaciones, edición y cancelación, clientes, servicios, galería, autenticación, CSRF, límite de intentos, cabeceras de seguridad y persistencia.
- **`tests/permissions.test.js`**, **`tests/permissions-routing.test.js`** y **`tests/owner-identification.test.js`**: cuenta principal y usuarios adicionales, todas las rutas de escritura (también con mayúsculas o barra final en la dirección), vencimiento y revocación, identificación de la cuenta principal por ID y migración.
- **`tests/e2e-mobile.test.js`**: recorre el flujo completo en un **iPhone emulado** con el navegador real (enviar solicitud → aprobar y confirmar → registrar pago → verificar el saldo → verificar el calendario), crea un usuario adicional desde el celular y comprueba que ninguna pantalla se desborde. Requiere Playwright; si no está instalado, esa prueba se omite.
- **`tests/bootstrap.test.js`**: simula el arranque en Vercel (la función `api/index.js`), la creación del primer usuario desde variables de entorno y que los servicios de ejemplo no reaparezcan.
- **`tests/vercel-headers.test.js`**: que `vercel.json` declare las mismas cabeceras de seguridad que el servidor.

**`npm run test:qa`** repite la auditoría: comportamiento como cliente exigente, lógica de reservas y pagos, seguridad, pruebas en el navegador (celular y pantalla de 320 px, sin conexión, doble clic, sesión vencida) y arranque de varias instancias a la vez sobre la misma base.

Cada ejecución usa una base de datos temporal: no toca los datos reales.

---

## 7. Seguridad implementada

- Contraseñas con **bcrypt** (costo 12) y comparación en tiempo constante, que no revela si el usuario existe.
- Sesión con un token aleatorio de 256 bits en una cookie `HttpOnly`, `SameSite=Strict` y `Secure` en producción. En la base solo se guarda el hash del token. Cerrar sesión o cambiar la contraseña invalida las sesiones.
- **Todas** las rutas `/api/admin/*` exigen sesión, y el panel no muestra datos sin autenticarse.
- **Dos perfiles, sin permisos sueltos**: la **cuenta principal** tiene control total; los **usuarios adicionales** atienden solicitudes, cargan, modifican y cancelan reservas, registran y corrigen pagos y manejan clientes y servicios, pero no eliminan registros, no cambian la configuración ni la galería y no administran usuarios. Cada ruta del servidor declara el perfil que exige (si falta la declaración, el servidor no arranca) y el panel oculta los botones reservados.
- **Acceso temporal**: un usuario adicional puede tener acceso de 1 minuto a 24 horas. Al vencer, se cierra su sesión y no puede volver a entrar hasta que la cuenta principal lo renueve. Desactivarlo o borrarlo cierra sus sesiones al instante. La cuenta principal nunca vence.
- Protección **CSRF**: toda operación que modifica datos exige el encabezado `X-Requested-With` y se verifica el origen.
- Límite de intentos de login (cuentan solo los **fallidos**: 10 por conexión y 20 por usuario cada 15 minutos) y de solicitudes públicas (5 guardadas cada 15 minutos por conexión), guardado en la base de datos para que valga aunque haya varias instancias del servidor.
- Validación de todos los datos en el servidor (además de la validación del navegador).
- Consultas SQL parametrizadas (sin concatenar datos del usuario), lo que evita inyecciones SQL.
- La interfaz inserta el texto con `textContent`, nunca como HTML, lo que evita XSS.
- **Content-Security-Policy** estricta y demás cabeceras de seguridad con `helmet`. En Vercel las páginas no pasan por el servidor, por eso las mismas cabeceras se declaran en `vercel.json` (una prueba verifica que coincidan).
- Arranque seguro con varias instancias a la vez (Vercel): la creación del esquema, las migraciones y los servicios de ejemplo son idempotentes y se reintentan si la base está ocupada.
- Subida de fotos limitada a JPG, PNG y WEBP de hasta 4 MB, con verificación de la firma real del archivo y nombre aleatorio.
- La API pública nunca devuelve datos de clientes, pagos ni importes.

---

## 8. Despliegue en Internet

### Opción recomendada: Vercel + GitHub (despliegue automático)

Vercel no conserva archivos entre una visita y otra, por eso los datos van en servicios externos gratuitos: **Turso** (base de datos) y **Vercel Blob** (fotos). Cada vez que se sube un cambio a la rama `main` de GitHub, Vercel publica el sitio solo.

1. Subir el proyecto a un repositorio de GitHub.
2. En Vercel: *Add New → Project*, importar el repositorio y desplegar (preset «Other»; no hace falta cambiar nada más: `vercel.json` ya lo configura).
3. En el proyecto, pestaña **Storage**: crear una base de datos **Turso** y un **Blob** (el Blob puede ser público o privado: si es privado, el sitio entrega las fotos en `/media/...`), y conectarlos al proyecto. Vercel agrega solas las variables `TURSO_DATABASE_URL` y `TURSO_AUTH_TOKEN`, y las del Blob (`BLOB_READ_WRITE_TOKEN`, o bien `BLOB_STORE_ID` en los Blob nuevos).
4. En **Settings → Environment Variables** agregar `ADMIN_USERNAME` y `ADMIN_PASSWORD` (mínimo 10 caracteres, con letras y números). El primer arranque con la base vacía crea ese administrador. Después de entrar al panel, borrar `ADMIN_PASSWORD`.
5. Volver a desplegar (*Deployments → Redeploy*) para que tome las variables. El panel queda en `https://tu-proyecto.vercel.app/admin`.

Las tablas se crean solas la primera vez. Notas: las fotos no pueden pesar más de 4 MB (límite de Vercel) y la base de datos y las fotos se respaldan desde los paneles de Turso y Vercel.

### Alternativa: hosting con disco persistente

Con un VPS, Railway, Render o Docker se puede usar el archivo SQLite local sin Turso, siempre que el hosting ofrezca **disco persistente**: si el disco se borra en cada reinicio, se pierden los datos.

### Opción A: VPS económico (control total)
1. Contratar un VPS Linux (DigitalOcean, Hetzner, Contabo, Oracle Cloud Free Tier, etc.).
2. Instalar Node.js 22, copiar el proyecto y ejecutar `npm ci --omit=dev`.
3. Configurar `.env` con `NODE_ENV=production` y `TRUST_PROXY=1`.
4. Crear el administrador con `npm run create-admin`.
5. Mantener el proceso activo con **pm2** (`npm i -g pm2 && pm2 start server/server.js --name quinta-leon && pm2 save && pm2 startup`).
6. Poner **Nginx** o **Caddy** delante, con certificado HTTPS gratuito (Let's Encrypt; Caddy lo obtiene solo).
7. Apuntar el dominio (por ejemplo, `quintaleon.com.ar`, que se registra en NIC Argentina) al VPS.

### Opción B: Docker (Railway, Render, Fly.io o un VPS con Docker)
```bash
docker build -t quinta-leon .
docker run -d --name quinta-leon -p 3000:3000 \
  -e TRUST_PROXY=1 \
  -v quinta_data:/app/data -v quinta_uploads:/app/uploads \
  quinta-leon
docker exec -it quinta-leon node scripts/create-admin.js
```
En Render, Railway o Fly.io hay que agregar un **volumen o disco persistente** montado en `/app/data` (y en `/app/uploads` para las fotos).

### Copias de seguridad
Con base de datos local, toda la información está en `data/quinta-leon.db` (y las fotos en `uploads/`). Conviene programar una copia diaria:
```bash
sqlite3 data/quinta-leon.db ".backup 'backup-$(date +%F).db'"
```
(o copiar el archivo con el sistema detenido).

---

## 9. Datos que debe completar el propietario

El sistema **no inventa información comercial**. Mientras falten datos, el sitio muestra «A confirmar» o imágenes marcadas como **«Imagen provisional»**. Todo se completa desde *Panel → Configuración* y *Panel → Servicios*, sin tocar código:

- [ ] Descripción del salón (sección «Nosotros»).
- [ ] Dirección exacta y enlace de Google Maps.
- [ ] Teléfono, WhatsApp y correo de contacto.
- [ ] Instagram y Facebook (si tiene).
- [ ] Horario de atención.
- [ ] Capacidad máxima de invitados.
- [ ] Tipos de evento que realiza.
- [ ] Lista real de servicios, con descripción y precio de lista (el precio es interno y no se publica).
- [ ] Fotografías reales de las instalaciones (reemplazan las provisionales).
- [ ] Margen necesario entre dos eventos (limpieza y armado).
- [ ] Usuarios que van a usar el panel.
- [ ] Dominio y hosting donde se publicará.
