'use strict';
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const config = require('./config');
const dbm = require('./db');
const auth = require('./auth');
const { HttpError } = require('./lib/validate');
const storage = require('./lib/storage');
const publicRoutes = require('./routes/public');
const adminCore = require('./routes/admin-core');
const adminEvents = require('./routes/admin-events');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'"],
        'img-src': ["'self'", 'data:', 'https://*.public.blob.vercel-storage.com'],
        'font-src': ["'self'"],
        'frame-src': ['https://www.google.com', 'https://maps.google.com'],
        'connect-src': ["'self'"],
        'form-action': ["'self'"],
        'upgrade-insecure-requests': config.isProduction ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
  }));

  app.use(express.json({ limit: '200kb' }));

  // ---- API ----
  // Antes de atender cualquier pedido a la API, se asegura de que la base de datos esté lista.
  app.use('/api', (req, res, next) => { dbm.whenReady().then(() => next(), next); });
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use('/api', auth.requireSameOriginWrite);
  app.use('/api/public', publicRoutes);
  app.use('/api/auth', adminCore.sessionRouter);
  // Cada ruta del panel declara su permiso (ver allow() en auth.js); si falta alguno, no arranca.
  auth.assertRoutesDeclarePermissions(adminCore.router, 'admin-core');
  auth.assertRoutesDeclarePermissions(adminEvents, 'admin-events');
  app.use('/api/admin', auth.requireAuth, adminCore.router, adminEvents);
  app.use('/api', (req, res, next) => next(new HttpError(404, 'Recurso no encontrado.')));

  // ---- Archivos estáticos ----
  const pub = path.join(config.root, 'public');
  app.use('/uploads', express.static(config.uploadsDir, {
    maxAge: '7d', dotfiles: 'deny', index: false,
    setHeaders: (res) => res.set('X-Content-Type-Options', 'nosniff'),
  }));
  // Fotos guardadas en un Vercel Blob privado (ver server/lib/storage.js)
  app.get('/media/galeria/:file', storage.serveMedia);
  app.use(express.static(pub, { extensions: ['html'], index: 'index.html' }));
  app.get(['/admin', '/admin/*splat'], (req, res) => res.sendFile(path.join(pub, 'admin', 'index.html')));
  app.use((req, res) => res.status(404).sendFile(path.join(pub, '404.html')));

  // ---- Errores ----
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message, ...(err.details || {}) });
    }
    if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Los datos enviados no son válidos.' });
    if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'Los datos enviados son demasiado grandes.' });
    if (err && String(err.message).includes('SOLAPAMIENTO_EVENTOS')) {
      return res.status(409).json({ error: 'El horario se superpone con otra reserva confirmada.' });
    }
    if (err && err.code && String(err.code).startsWith('SQLITE_CONSTRAINT')) {
      if (String(err.message).includes('FOREIGN KEY')) {
        return res.status(409).json({ error: 'No se puede completar la operación porque hay datos relacionados.' });
      }
      return res.status(400).json({ error: 'Los datos no cumplen las reglas de la base de datos.' });
    }
    console.error(err);
    return res.status(500).json({ error: 'Ocurrió un error inesperado. Intentá nuevamente.' });
  });

  return app;
}

module.exports = { createApp };
