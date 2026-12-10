'use strict';
/** Arranque local / servidor tradicional (Docker, VPS). En Vercel se usa api/index.js. */
const config = require('./config');
const dbm = require('./db');
const { createApp } = require('./app');

dbm.whenReady().then(() => {
  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`Quinta León en funcionamiento: http://localhost:${config.port}`);
    console.log(`Panel administrativo:          http://localhost:${config.port}/admin`);
  });
  const shutdown = () => server.close(() => { dbm.get().close(); process.exit(0); });
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}).catch((err) => {
  console.error('No se pudo iniciar la base de datos:', err.message);
  process.exit(1);
});
