'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
const { openDb } = require('./src/db');
const { createApp } = require('./src/app');
const { hashPassword, validatePassword } = require('./src/auth');

const production = process.env.NODE_ENV === 'production';
const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));

const config = {
  production,
  dataDir,
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || undefined, // e.g. 127.0.0.1 when behind a reverse proxy
  secureCookies: process.env.SECURE_COOKIES ? process.env.SECURE_COOKIES === 'true' : production,
  trustProxy: process.env.TRUST_PROXY || (production ? 1 : false),
  publicOrigins: (process.env.PUBLIC_ORIGINS || 'https://oxivhr.com,https://www.oxivhr.com')
    .split(',').map((s) => s.trim()).filter(Boolean),
};

const db = openDb(path.join(dataDir, 'oxiv.db'));

// First run: create the initial admin account
if (!db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
  const email = process.env.ADMIN_EMAIL || 'admin@oxivhr.com';
  let password = process.env.ADMIN_PASSWORD;
  if (password) {
    try { validatePassword(password); } catch (e) {
      console.error(`ADMIN_PASSWORD rejected: ${e.message}`);
      process.exit(1);
    }
  } else password = crypto.randomBytes(9).toString('base64url') + '7a';
  db.prepare("INSERT INTO users (name, email, role, title, password_hash) VALUES (?, ?, 'admin', 'Director', ?)")
    .run('Oxiv Admin', email, hashPassword(password));
  console.log('\n================ FIRST RUN ================');
  console.log(`Admin account created: ${email}`);
  if (!process.env.ADMIN_PASSWORD) console.log(`Temporary password:   ${password}`);
  console.log('Sign in and change this password under "My account".');
  console.log('===========================================\n');
}

// Clean up expired sessions hourly
setInterval(() => db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString()), 3600e3).unref();

createApp(db, config).listen(config.port, config.host, () => {
  console.log(`Oxiv Recruitment & Sales running on http://${config.host || 'localhost'}:${config.port}`);
});
