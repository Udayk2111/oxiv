'use strict';
const crypto = require('node:crypto');
const { HttpError } = require('./util');

const SESSION_DAYS = 7;
const COOKIE = 'oxiv_sid';
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, actual);
}

function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
  if (pw.length > 200) throw new HttpError(400, 'Password is too long');
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw new HttpError(400, 'Password must contain letters and numbers');
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha256(token), userId, expires);
  return { token, expires };
}

function destroySession(db, token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sessionCookie(token, expires, secure) {
  const attrs = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (secure) attrs.push('Secure');
  attrs.push(expires ? `Expires=${new Date(expires).toUTCString()}` : 'Max-Age=0');
  return attrs.join('; ');
}

/** Attempt a login. Returns the user row or throws. Handles lockout. */
function login(db, email, password) {
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email || '').trim());
  const fail = () => new HttpError(401, 'Invalid email or password');
  if (!user) {
    // Spend comparable time so response timing does not reveal valid emails
    verifyPassword(String(password || ''), 'scrypt$00$' + '00'.repeat(64));
    throw fail();
  }
  if (user.locked_until && user.locked_until > new Date().toISOString()) {
    throw new HttpError(429, 'Too many failed attempts. Try again in a few minutes.');
  }
  if (!user.active) throw fail();
  if (!verifyPassword(String(password || ''), user.password_hash)) {
    const failed = user.failed_logins + 1;
    const lock = failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 6e4).toISOString() : null;
    db.prepare('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?')
      .run(lock ? 0 : failed, lock, user.id);
    throw fail();
  }
  db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?').run(user.id);
  return user;
}

// ---- Role-based permissions -------------------------------------------------
// "<resource>:write" implies "<resource>:read". Admin can do everything.
const ROLE_PERMS = {
  admin: ['*'],
  sales: ['deals:write', 'clients:write', 'jobs:write', 'candidates:read', 'pipeline:read', 'invoices:read', 'reports:read'],
  recruiter: ['candidates:write', 'jobs:write', 'pipeline:write', 'clients:read', 'deals:read', 'calls:write'],
  finance: ['invoices:write', 'clients:read', 'jobs:read', 'candidates:read', 'pipeline:read', 'deals:read', 'reports:read'],
};

function can(role, perm) {
  const list = ROLE_PERMS[role] || [];
  if (list.includes('*') || list.includes(perm)) return true;
  const [res, act] = perm.split(':');
  return act === 'read' && list.includes(`${res}:write`);
}

function permissionsFor(role) {
  const resources = ['deals', 'clients', 'jobs', 'candidates', 'pipeline', 'invoices', 'reports', 'users', 'settings', 'calls'];
  const out = {};
  for (const r of resources) out[r] = { read: can(role, `${r}:read`), write: can(role, `${r}:write`) };
  return out;
}

function authMiddleware(db) {
  return (req, _res, next) => {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    req.sessionToken = token;
    if (token) {
      const row = db.prepare(`
        SELECT u.id, u.name, u.email, u.phone, u.role, u.title, u.active, s.expires_at
        FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).get(sha256(token));
      if (row && row.active && row.expires_at > new Date().toISOString()) {
        delete row.expires_at;
        req.user = row;
      }
    }
    next();
  };
}

function requireUser(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Please sign in'));
  next();
}

function requirePerm(perm) {
  return (req, _res, next) => {
    if (!req.user) return next(new HttpError(401, 'Please sign in'));
    if (!can(req.user.role, perm)) return next(new HttpError(403, 'You do not have permission to do this'));
    next();
  };
}

module.exports = {
  COOKIE, hashPassword, verifyPassword, validatePassword, createSession, destroySession,
  sessionCookie, login, can, permissionsFor, authMiddleware, requireUser, requirePerm,
};
