'use strict';
/**
 * Base de datos SQLite: conexión, esquema y datos iniciales.
 * Los importes se guardan en CENTAVOS (enteros) para evitar errores de redondeo.
 * Las fechas/horas se guardan como texto en hora local del negocio:
 *   fecha 'YYYY-MM-DD', hora 'HH:MM', instante 'YYYY-MM-DD HH:MM'.
 */
const fs = require('fs');
const path = require('path');
const { createClient } = require('@libsql/client');
const config = require('./config');

const EVENT_STATUSES = ['solicitud_pendiente', 'presupuesto_enviado', 'sena_pendiente', 'confirmada', 'cancelada', 'finalizada'];
// Estados que ocupan la fecha de forma definitiva
const BLOCKING_STATUSES = ['confirmada', 'finalizada'];
const PAYMENT_METHODS = ['efectivo', 'transferencia', 'otro'];
const PAYMENT_KINDS = ['sena', 'parcial', 'cuota', 'final', 'ajuste'];
const REQUEST_STATUSES = ['pendiente', 'aprobada', 'rechazada'];

const inList = (list) => list.map((s) => `'${s}'`).join(',');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name     TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  permissions   TEXT NOT NULL DEFAULT 'create,edit,delete,admin',
  expires_at    INTEGER,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);

/*
 * Cuenta principal (propietario). Se identifica por el ID interno del usuario, nunca por su nombre.
 * Hay a lo sumo una fila (id = 1). El usuario no se puede borrar mientras sea el propietario
 * (ON DELETE RESTRICT) ni desactivar o ponerle vencimiento (disparador de abajo).
 * El sistema la completa solo al crear el PRIMER usuario de una instalación nueva; en una
 * instalación que ya tenía usuarios queda vacía hasta que el propietario la asigne a mano.
 */
CREATE TABLE IF NOT EXISTS system_owner (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  user_id     INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
  assigned_by TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS owner_cannot_be_disabled
BEFORE UPDATE OF active, expires_at ON users
WHEN NEW.id IN (SELECT user_id FROM system_owner) AND (NEW.active = 0 OR NEW.expires_at IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'La cuenta principal no se puede desactivar ni tener vencimiento.');
END;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS clients (
  id         INTEGER PRIMARY KEY,
  full_name  TEXT NOT NULL,
  phone      TEXT NOT NULL,
  email      TEXT,
  dni        TEXT,
  address    TEXT,
  notes      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_clients_name  ON clients(full_name);
CREATE INDEX IF NOT EXISTS idx_clients_phone ON clients(phone);

CREATE TABLE IF NOT EXISTS services (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT,
  price_cents INTEGER CHECK (price_cents IS NULL OR price_cents >= 0),
  price_unit  TEXT NOT NULL DEFAULT 'evento',
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  is_demo     INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0,1)),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS requests (
  id               INTEGER PRIMARY KEY,
  full_name        TEXT NOT NULL,
  phone            TEXT NOT NULL,
  email            TEXT,
  event_type       TEXT NOT NULL,
  event_date       TEXT NOT NULL,
  start_time       TEXT NOT NULL,
  duration_hours   REAL NOT NULL CHECK (duration_hours > 0 AND duration_hours <= 24),
  guests           INTEGER NOT NULL CHECK (guests > 0),
  comments         TEXT,
  status           TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN (${inList(REQUEST_STATUSES)})),
  admin_notes      TEXT,
  client_id        INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  event_id         INTEGER REFERENCES events(id) ON DELETE SET NULL,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status, created_at);

CREATE TABLE IF NOT EXISTS request_services (
  request_id INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
  PRIMARY KEY (request_id, service_id)
);

CREATE TABLE IF NOT EXISTS events (
  id                INTEGER PRIMARY KEY,
  client_id         INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  request_id        INTEGER REFERENCES requests(id) ON DELETE SET NULL,
  event_type        TEXT NOT NULL,
  event_date        TEXT NOT NULL,
  start_time        TEXT NOT NULL,
  end_time          TEXT NOT NULL,
  start_at          TEXT NOT NULL,
  end_at            TEXT NOT NULL CHECK (end_at > start_at),
  guests            INTEGER NOT NULL CHECK (guests > 0),
  total_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_price_cents >= 0),
  status            TEXT NOT NULL CHECK (status IN (${inList(EVENT_STATUSES)})),
  notes             TEXT,
  cancel_reason     TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_events_date   ON events(event_date);
CREATE INDEX IF NOT EXISTS idx_events_range  ON events(start_at, end_at);
CREATE INDEX IF NOT EXISTS idx_events_client ON events(client_id);

CREATE TABLE IF NOT EXISTS event_services (
  event_id         INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  service_id       INTEGER NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
  quantity         INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_cents >= 0),
  PRIMARY KEY (event_id, service_id)
);

CREATE TABLE IF NOT EXISTS payments (
  id           INTEGER PRIMARY KEY,
  event_id     INTEGER NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents <> 0),
  payment_date TEXT NOT NULL,
  method       TEXT NOT NULL CHECK (method IN (${inList(PAYMENT_METHODS)})),
  kind         TEXT NOT NULL CHECK (kind IN (${inList(PAYMENT_KINDS)})),
  description  TEXT,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  -- Solo los ajustes pueden ser negativos (devoluciones / correcciones)
  CHECK (amount_cents > 0 OR kind = 'ajuste')
);
CREATE INDEX IF NOT EXISTS idx_payments_event ON payments(event_id);
CREATE INDEX IF NOT EXISTS idx_payments_date  ON payments(payment_date);

CREATE TABLE IF NOT EXISTS gallery_images (
  id         INTEGER PRIMARY KEY,
  url        TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  caption    TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Límite de intentos (login y solicitudes públicas). Va en la base de datos porque en
-- hosting sin servidor (Vercel) la memoria no se comparte entre ejecuciones.
CREATE TABLE IF NOT EXISTS rate_limits (
  key      TEXT PRIMARY KEY,
  count    INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

-- Defensa en profundidad: la base de datos rechaza dos eventos confirmados/finalizados
-- cuyos intervalos se superpongan, aunque la aplicación tuviera un error.
CREATE TRIGGER IF NOT EXISTS trg_events_no_overlap_insert
BEFORE INSERT ON events
WHEN NEW.status IN (${inList(BLOCKING_STATUSES)})
BEGIN
  SELECT RAISE(ABORT, 'SOLAPAMIENTO_EVENTOS')
  WHERE EXISTS (
    SELECT 1 FROM events e
    WHERE e.status IN (${inList(BLOCKING_STATUSES)})
      AND e.start_at < NEW.end_at AND NEW.start_at < e.end_at
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_events_no_overlap_update
BEFORE UPDATE OF status, start_at, end_at ON events
WHEN NEW.status IN (${inList(BLOCKING_STATUSES)})
BEGIN
  SELECT RAISE(ABORT, 'SOLAPAMIENTO_EVENTOS')
  WHERE EXISTS (
    SELECT 1 FROM events e
    WHERE e.id <> NEW.id
      AND e.status IN (${inList(BLOCKING_STATUSES)})
      AND e.start_at < NEW.end_at AND NEW.start_at < e.end_at
  );
END;
`;

/**
 * Configuración editable desde el panel. Los valores vacíos son datos que debe
 * completar el propietario: el sitio público muestra "a confirmar" mientras tanto.
 */
const DEFAULT_SETTINGS = {
  business_name: 'Quinta León',
  tagline: 'Salón de fiestas en Famaillá, Tucumán',
  about_text: '',
  address: '',
  city: 'Famaillá, Tucumán, Argentina',
  phone: '',
  whatsapp: '',
  email: '',
  instagram: '',
  facebook: '',
  maps_url: '',
  opening_hours: '',
  capacity: '',
  event_types: 'Cumpleaños, 15 años, Casamiento, Bautismo / Comunión, Aniversario, Evento empresarial, Egresados, Otro',
  min_gap_hours: '0',
};

const SCHEMA_VERSION = '4';

/**
 * Envoltura asíncrona sobre @libsql/client (SQLite local o Turso en la nube).
 *   await db.get(sql, ...params)  -> primera fila u undefined
 *   await db.all(sql, ...params)  -> array de filas (objetos simples)
 *   await db.run(sql, ...params)  -> { changes, lastInsertRowid }
 *   await db.transaction(async (tx) => { ... })  -> confirma al terminar, revierte si hay error
 * Dentro de una transacción hay que usar SIEMPRE el objeto `tx` recibido.
 */
class Db {
  constructor(executor, client = null) {
    this.executor = executor; // client o transacción de libsql
    this.client = client;
    this.inTransaction = !client;
  }

  async #exec(sql, params) {
    return this.executor.execute({ sql, args: params.map((p) => (p === undefined ? null : p)) });
  }

  async all(sql, ...params) {
    const rs = await this.#exec(sql, params);
    return rs.rows.map((row) => Object.fromEntries(rs.columns.map((c, i) => [c, row[i]])));
  }

  async get(sql, ...params) {
    return (await this.all(sql, ...params))[0];
  }

  async run(sql, ...params) {
    const rs = await this.#exec(sql, params);
    return { changes: rs.rowsAffected, lastInsertRowid: Number(rs.lastInsertRowid ?? 0) };
  }

  async exec(script) {
    await this.executor.executeMultiple(script);
  }

  async transaction(fn) {
    if (this.inTransaction) return fn(this); // ya estamos dentro de una: se reutiliza
    const tx = await this.client.transaction('write');
    try {
      const result = await fn(new Db(tx));
      await tx.commit();
      return result;
    } catch (err) {
      try { await tx.rollback(); } catch { /* ya revertida */ }
      throw err;
    } finally {
      tx.close();
    }
  }

  close() {
    if (this.client) this.client.close();
  }
}

function connect(url, authToken) {
  if (url.startsWith('file:')) {
    const file = url.slice(5);
    if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  }
  const client = createClient({ url, authToken: authToken || undefined });
  return new Db(client, client);
}

/**
 * Crea el esquema y los datos iniciales si todavía no existen (se ejecuta una vez por arranque).
 * Puede correr en dos instancias a la vez sobre la misma base (en Vercel arrancan varias
 * funciones juntas): cada paso es idempotente y, si la base está ocupada por la otra instancia,
 * se reintenta.
 */
async function ensureSchema(db) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ensureSchemaOnce(db);
    } catch (err) {
      if (attempt >= 8 || !isBusy(err)) throw err;
      await new Promise((r) => setTimeout(r, 50 * attempt + Math.floor(Math.random() * 50)));
    }
  }
}

const isBusy = (err) => /SQLITE_BUSY|database is locked/i.test(`${err && err.code} ${err && err.message}`);

/** ALTER TABLE … ADD COLUMN que no falla si otra instancia ya agregó la columna. */
async function addColumn(db, table, column, ddl) {
  const cols = (await db.all(`PRAGMA table_info(${table})`)).map((c) => c.name);
  if (cols.includes(column)) return;
  try {
    await db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  } catch (err) {
    if (!/duplicate column name/i.test(err.message)) throw err;
  }
}

async function ensureSchemaOnce(db) {
  let current = null;
  try {
    const row = await db.get("SELECT value FROM settings WHERE key = 'schema_version'");
    current = row ? row.value : null;
  } catch { /* la tabla todavía no existe */ }
  if (current === SCHEMA_VERSION) return;

  const fresh = current === null;
  await db.exec(SCHEMA);
  // Versión 3: permisos y vencimiento de acceso por usuario (bases creadas antes)
  await addColumn(db, 'users', 'permissions', "TEXT NOT NULL DEFAULT 'create,edit,delete,admin'");
  await addColumn(db, 'users', 'expires_at', 'INTEGER');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    await db.run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', k, v);
  }
  // Los servicios de demostración se cargan UNA sola vez, al crear la base. La marca se
  // inserta en la misma transacción: si dos instancias llegan juntas, solo una los carga.
  if (fresh) {
    await db.transaction(async (tx) => {
      const mark = await tx.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('demo_services_seeded', '1')");
      if (mark.changes) await seedDemoServices(tx);
    });
  }
  // La versión se registra al final, cuando todos los pasos terminaron
  await db.run("INSERT INTO settings (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", SCHEMA_VERSION);
}

/** Servicios de demostración, claramente identificados como tales. */
async function seedDemoServices(db) {
  const demo = [
    ['Alquiler del salón', 'Uso de las instalaciones durante el horario contratado. (Servicio de ejemplo: editar o reemplazar)', 'evento'],
    ['Catering', 'Servicio de comida para los invitados. (Servicio de ejemplo: editar o reemplazar)', 'invitado'],
    ['Música / DJ', 'Sonido y musicalización del evento. (Servicio de ejemplo: editar o reemplazar)', 'evento'],
    ['Decoración', 'Ambientación del salón según la temática. (Servicio de ejemplo: editar o reemplazar)', 'evento'],
    ['Mozos y atención', 'Personal de atención durante el evento. (Servicio de ejemplo: editar o reemplazar)', 'evento'],
  ];
  let i = 0;
  for (const [n, d, u] of demo) {
    await db.run('INSERT INTO services (name, description, price_cents, price_unit, active, is_demo, sort_order) VALUES (?, ?, NULL, ?, 1, 1, ?)', n, d, u, i++);
  }
}

/* ------------------------------ Cuenta principal ------------------------------ */

/** ID del usuario propietario, o null si todavía no se asignó. */
async function getOwnerId(conn) {
  const row = await conn.get('SELECT user_id FROM system_owner WHERE id = 1');
  return row ? Number(row.user_id) : null;
}

/**
 * Asigna la cuenta principal a un usuario, por su ID interno. Solo funciona si todavía no hay
 * propietario: no sirve para "pasarse" la cuenta. El usuario tiene que existir, estar activo y
 * no tener vencimiento. No modifica al usuario.
 */
async function assignOwner(conn, userId, source) {
  const id = Number(userId);
  if (!Number.isInteger(id) || id < 1) throw new Error('El ID del usuario no es válido.');
  return conn.transaction(async (tx) => {
    const current = await getOwnerId(tx);
    if (current !== null) {
      if (current === id) return id;
      throw new Error(`La cuenta principal ya está asignada al usuario con ID ${current}.`);
    }
    const user = await tx.get('SELECT id, active, expires_at FROM users WHERE id = ?', id);
    if (!user) throw new Error(`No existe un usuario con ID ${id}.`);
    if (!user.active) throw new Error(`El usuario con ID ${id} está desactivado: no puede ser la cuenta principal.`);
    if (user.expires_at != null) throw new Error(`El usuario con ID ${id} tiene acceso temporal: no puede ser la cuenta principal.`);
    await tx.run('INSERT INTO system_owner (id, user_id, assigned_by) VALUES (1, ?, ?)', id, source);
    return id;
  });
}

/** Lista de usuarios para identificar la cuenta principal (solo lectura). El nombre va entre comillas para que se vean espacios. */
async function ownerDiagnostics(conn) {
  const users = await conn.all('SELECT id, username, full_name, active, expires_at, created_at, last_login_at FROM users ORDER BY id');
  return {
    owner_id: await getOwnerId(conn),
    users: users.map((u) => ({ ...u, username_quoted: JSON.stringify(u.username), expires_at: u.expires_at == null ? null : Number(u.expires_at) })),
  };
}

/**
 * OWNER_USER_ID (opcional): el propietario indica a mano el ID de su cuenta. Solo se aplica si
 * todavía no hay propietario; si ya hay uno distinto, se ignora y se avisa en el registro.
 */
async function applyOwnerFromEnv(conn) {
  if (!config.ownerUserId) return;
  try {
    const id = await assignOwner(conn, config.ownerUserId, 'variable OWNER_USER_ID');
    console.log(`Cuenta principal: usuario con ID ${id}.`);
  } catch (err) {
    console.error(`OWNER_USER_ID no se aplicó: ${err.message}`);
  }
}

/** Crea el primer administrador a partir de ADMIN_USERNAME / ADMIN_PASSWORD si todavía no hay usuarios. */
async function bootstrapAdmin(db) {
  if (!config.adminUsername || !config.adminPassword) return;
  const { n } = await db.get('SELECT COUNT(*) AS n FROM users');
  if (n > 0 && !config.adminReset) return;
  const auth = require('./auth');
  const weak = auth.checkPasswordStrength(config.adminPassword);
  if (weak) {
    console.error(`ADMIN_PASSWORD no es válida: ${weak}`);
    return;
  }
  if (n > 0) {
    // Recuperación de acceso: ADMIN_RESET_PASSWORD=1 reemplaza la clave del usuario indicado.
    const hash = await auth.hashPassword(config.adminPassword);
    const user = await db.get('SELECT id FROM users WHERE username = ?', config.adminUsername);
    if (user) {
      // Solo cambia la contraseña y reactiva la cuenta: NO da privilegios de propietario.
      await db.run('UPDATE users SET password_hash = ?, active = 1, expires_at = NULL WHERE id = ?', hash, user.id);
      await db.run('DELETE FROM sessions WHERE user_id = ?', user.id);
      console.log(`Clave del usuario "${config.adminUsername}" restablecida.`);
    } else {
      // Ya hay otros usuarios: este se crea como usuario adicional, nunca como propietario.
      await db.run("INSERT INTO users (username, full_name, password_hash, permissions) VALUES (?, ?, ?, 'create,edit')", config.adminUsername, 'Administrador', hash);
      console.log(`Usuario "${config.adminUsername}" creado como usuario adicional.`);
    }
    return;
  }
  try {
    await createFirstOwner(db, config.adminUsername, 'Administrador', await auth.hashPassword(config.adminPassword), 'instalación inicial (ADMIN_USERNAME)');
    console.log(`Usuario "${config.adminUsername}" creado como cuenta principal.`);
  } catch (err) {
    // Otra instancia que arrancó al mismo tiempo ya lo creó: no es un error.
    if (!/ya tiene usuarios|UNIQUE/i.test(err.message) && !isBusy(err)) throw err;
  }
}

/**
 * Instalación nueva: crea el primer usuario y lo registra como cuenta principal, en una sola
 * transacción que verifica que la base no tenga usuarios (si otra instancia se adelantó, falla).
 */
async function createFirstOwner(conn, username, fullName, hash, source) {
  return conn.transaction(async (tx) => {
    const { n } = await tx.get('SELECT COUNT(*) AS n FROM users');
    if (n > 0) throw new Error('La base ya tiene usuarios: la cuenta principal se asigna a mano.');
    const info = await tx.run('INSERT INTO users (username, full_name, password_hash) VALUES (?, ?, ?)', username, fullName, hash);
    await tx.run('INSERT INTO system_owner (id, user_id, assigned_by) VALUES (1, ?, ?)', info.lastInsertRowid, source);
    return info.lastInsertRowid;
  });
}

let db = null;
let ready = null;

/** Conexión compartida (síncrona). Antes de usarla hay que esperar a `ready()`. */
function get() {
  if (!db) db = connect(config.databaseUrl, config.databaseToken);
  return db;
}

/** Espera a que el esquema esté creado. Se ejecuta una sola vez por arranque. */
function whenReady() {
  if (!ready) {
    ready = (async () => {
      const conn = get();
      await ensureSchema(conn);
      await bootstrapAdmin(conn);
      await applyOwnerFromEnv(conn);
    })().catch((err) => { ready = null; throw err; });
  }
  return ready;
}

/** Abre una conexión independiente (la usan los tests y los scripts). */
async function open(url = config.databaseUrl, token = config.databaseToken) {
  const conn = connect(url, token);
  await ensureSchema(conn);
  return conn;
}

function useDatabase(conn) {
  db = conn;
  ready = Promise.resolve();
}

module.exports = {
  get, whenReady, open, useDatabase, bootstrapAdmin, SCHEMA_VERSION,
  getOwnerId, assignOwner, ownerDiagnostics, createFirstOwner, applyOwnerFromEnv,
  EVENT_STATUSES, BLOCKING_STATUSES, PAYMENT_METHODS, PAYMENT_KINDS, REQUEST_STATUSES, DEFAULT_SETTINGS,
};
