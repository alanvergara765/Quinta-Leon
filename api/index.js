'use strict';
/** Punto de entrada para Vercel: toda la aplicación Express corre como una función. */
const { createApp } = require('../server/app');

module.exports = createApp();
