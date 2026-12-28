const path = require('node:path');
try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch { /* no .env file: use the defaults */ }

const production = process.env.NODE_ENV === 'production';
const config = {
  production,
  port: Number(process.env.PORT) || 3000,
  databaseUrl: process.env.DATABASE_URL || '',
  databaseSsl: process.env.DATABASE_SSL !== 'off',
  dataDir: process.env.DATA_DIR || path.join(__dirname, '..', 'data'),
  setupCode: process.env.SETUP_CODE || '',
  demo: Boolean(process.env.DEMO_PASSWORD),
  timezone: process.env.SCHOOL_TIMEZONE || 'Africa/Nairobi',
  // Secure cookies need HTTPS. Turn off only for a school server on a local network without HTTPS.
  secureCookies: process.env.SECURE_COOKIES ? process.env.SECURE_COOKIES === 'on' : production
};
if (production && !config.databaseUrl) throw new Error('Set DATABASE_URL before running in production.');
if (production && config.setupCode.length < 12) throw new Error('Set SETUP_CODE (12 characters or more) before running in production.');
module.exports = config;
