'use strict';
/**
 * Cuenta principal (propietario) del panel.
 *   npm run owner -- --list         Muestra los usuarios (ID, nombre exacto, estado) y quién es el propietario. No cambia nada.
 *   npm run owner -- --set <ID>     Asigna la cuenta principal al usuario con ese ID interno.
 *                                   Solo funciona si todavía no hay propietario asignado.
 * Usa la base indicada en el .env (o Turso si están TURSO_DATABASE_URL y TURSO_AUTH_TOKEN).
 */
const dbm = require('../server/db');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? (process.argv[i + 1] || true) : undefined;
}

async function list(db) {
  const { owner_id: ownerId, users } = await dbm.ownerDiagnostics(db);
  console.log(ownerId === null ? 'Cuenta principal: SIN ASIGNAR' : `Cuenta principal: usuario con ID ${ownerId}`);
  console.table(users.map((u) => ({
    ID: u.id, usuario: u.username_quoted, nombre: u.full_name, activo: u.active ? 'sí' : 'no',
    vencimiento: u.expires_at ? new Date(u.expires_at).toISOString() : 'permanente',
    creado: u.created_at, ultimo_ingreso: u.last_login_at || 'nunca',
  })));
}

(async () => {
  try {
    const db = dbm.get();
    await dbm.whenReady();
    const set = arg('set');
    if (set !== undefined) {
      const id = await dbm.assignOwner(db, Number(set), 'npm run owner');
      console.log(`✔ Cuenta principal asignada al usuario con ID ${id}.`);
    }
    await list(db);
  } catch (e) {
    console.error(`✘ ${e.message}`);
    process.exitCode = 1;
  } finally {
    dbm.get().close();
  }
})();
