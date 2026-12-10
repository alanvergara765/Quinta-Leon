'use strict';
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const root = path.join(__dirname, '..');
const resolve = (p, def) => path.resolve(root, p || def);

module.exports = {
  root,
  port: Number(process.env.PORT) || 3000,
  isProduction: process.env.NODE_ENV === 'production',
  databasePath: process.env.DATABASE_PATH === ':memory:' ? ':memory:' : resolve(process.env.DATABASE_PATH, './data/quinta-leon.db'),
  uploadsDir: resolve(process.env.UPLOADS_DIR, './uploads'),
  timezone: process.env.APP_TIMEZONE || 'America/Argentina/Tucuman',
  sessionHours: Number(process.env.SESSION_HOURS) || 12,
  trustProxy: process.env.TRUST_PROXY === '1',
  adminUsername: process.env.ADMIN_USERNAME || '',
  adminPassword: process.env.ADMIN_PASSWORD || '',
};
