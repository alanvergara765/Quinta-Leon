'use strict';
/**
 * Base de datos SQLite: conexión, esquema y datos iniciales.
 * Los importes se guardan en CENTAVOS (enteros) para evitar errores de redondeo.
 * Las fechas/horas se guardan como texto en hora local del negocio:
 *   fecha 'YYYY-MM-DD', hora 'HH:MM', instante 'YYYY-MM-DD HH:MM'.
 */
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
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
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);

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
  filename   TEXT NOT NULL UNIQUE,
  caption    TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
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

let db;

function open(dbPath = config.databasePath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const conn = new Database(dbPath);
  conn.pragma('journal_mode = WAL');
  conn.pragma('foreign_keys = ON');
  conn.pragma('busy_timeout = 5000');
  conn.exec(SCHEMA);
  const insertSetting = conn.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insertSetting.run(k, v);
  seedDemoServices(conn);
  return conn;
}

/** Servicios de demostración: se cargan solo si la tabla está vacía y quedan marcados como DEMO. */
function seedDemoServices(conn) {
  const count = conn.prepare('SELECT COUNT(*) AS n FROM services').get().n;
  if (count > 0) return;
  const demo = [
    ['Alquiler del salón', 'Uso de las instalaciones durante el horario contratado. (Servicio de ejemplo: editar o reemplazar)', 'evento'],
    ['Catering', 'Servicio de comida para los invitados. (Servicio de ejemplo: editar o reemplazar)', 'invitado'],
    ['Música / DJ', 'Sonido y musicalización del evento. (Servicio de ejemplo: editar o reemplazar)', 'evento'],
    ['Decoración', 'Ambientación del salón según la temática. (Servicio de ejemplo: editar o reemplazar)', 'evento'],
    ['Mozos y atención', 'Personal de atención durante el evento. (Servicio de ejemplo: editar o reemplazar)', 'evento'],
  ];
  const ins = conn.prepare('INSERT INTO services (name, description, price_cents, price_unit, active, is_demo, sort_order) VALUES (?, ?, NULL, ?, 1, 1, ?)');
  demo.forEach(([n, d, u], i) => ins.run(n, d, u, i));
}

function get() {
  if (!db) db = open();
  return db;
}

/** Permite a los tests usar una base de datos propia. */
function useDatabase(conn) {
  db = conn;
}

module.exports = {
  get, open, useDatabase,
  EVENT_STATUSES, BLOCKING_STATUSES, PAYMENT_METHODS, PAYMENT_KINDS, REQUEST_STATUSES, DEFAULT_SETTINGS,
};
