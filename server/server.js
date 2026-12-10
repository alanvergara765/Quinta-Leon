'use strict';
const config = require('./config');
const dbm = require('./db');
const auth = require('./auth');
const { createApp } = require('./app');

const db = dbm.get();

// Creación opcional del primer administrador desde variables de entorno.
const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
if (users === 0) {
  if (config.adminUsername && config.adminPassword) {
    const weak = auth.checkPasswordStrength(config.adminPassword);
    if (weak) {
      console.error(`ADMIN_PASSWORD no es válida: ${weak}`);
      process.exit(1);
    }
    db.prepare('INSERT INTO users (username, full_name, password_hash) VALUES (?, ?, ?)')
      .run(config.adminUsername, 'Administrador', auth.hashPassword(config.adminPassword));
    console.log(`Usuario administrador "${config.adminUsername}" creado. Ya podés quitar ADMIN_PASSWORD del archivo .env.`);
  } else {
    console.warn('⚠ No hay usuarios administradores. Creá uno con:  npm run create-admin');
  }
}

const app = createApp();
const server = app.listen(config.port, () => {
  console.log(`Quinta León en funcionamiento: http://localhost:${config.port}`);
  console.log(`Panel administrativo:          http://localhost:${config.port}/admin`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
