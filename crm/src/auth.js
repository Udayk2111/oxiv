// Passwords, sessions and role permissions. Uses only Web Crypto, so it runs on
// Node.js and on Cloudflare Workers.
import { HttpError } from './util.js';

export const COOKIE = 'oxiv_sid';
const SESSION_DAYS = 7;
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
// Cloudflare Workers reject PBKDF2 above 100,000 iterations.
const MAX_ITERATIONS = 100000;

const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => new Uint8Array((hex.match(/../g) || []).map((h) => parseInt(h, 16)));
const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

function base64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const randomToken = (bytes = 32) => base64url(randomBytes(bytes));

export async function sha256(s) {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
}

/** Compare two equal-format strings without leaking where they differ. */
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return toHex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

export function iterationsFrom(config) {
  const n = Math.round(Number(config?.passwordIterations) || 0);
  return Math.min(Math.max(n || 20000, 10000), MAX_ITERATIONS);
}

/** Stored format: pbkdf2$<iterations>$<salt hex>$<hash hex> */
export async function hashPassword(password, config) {
  const iterations = iterationsFrom(config);
  const salt = randomBytes(16);
  return `pbkdf2$${iterations}$${toHex(salt)}$${await pbkdf2(password, salt, iterations)}`;
}

/** Returns true/false. Hashes from older versions (scrypt) are checked by config.legacyVerify on Node. */
export async function verifyPassword(password, stored, config) {
  const parts = String(stored || '').split('$');
  if (parts[0] === 'scrypt') return Boolean(config?.legacyVerify?.(password, stored));
  if (parts[0] !== 'pbkdf2' || parts.length !== 4) return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_ITERATIONS) return false;
  return safeEqual(await pbkdf2(password, fromHex(parts[2]), iterations), parts[3]);
}

function needsRehash(stored, config) {
  const [alg, iter] = String(stored).split('$');
  return alg !== 'pbkdf2' || Number(iter) < iterationsFrom(config);
}

export function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
  if (pw.length > 200) throw new HttpError(400, 'Password is too long');
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw new HttpError(400, 'Password must contain letters and numbers');
}

export async function createSession(db, userId) {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await db.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', await sha256(token), userId, expires);
  return { token, expires };
}

export async function destroySession(db, token) {
  if (token) await db.run('DELETE FROM sessions WHERE token_hash = ?', await sha256(token));
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) {
      try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore bad cookie */ }
    }
  }
  return out;
}

export function sessionCookie(token, expires, secure) {
  const attrs = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (secure) attrs.push('Secure');
  attrs.push(expires ? `Expires=${new Date(expires).toUTCString()}` : 'Max-Age=0');
  return attrs.join('; ');
}

/** Attempt a login. Returns the user row or throws. Handles lockout. */
export async function login(db, email, password, config) {
  const user = await db.get('SELECT * FROM users WHERE email = ?', String(email || '').trim());
  const pw = String(password || '');
  const fail = () => new HttpError(401, 'Invalid email or password');
  if (!user) {
    // Spend comparable time so response timing does not reveal valid emails
    await verifyPassword(pw, `pbkdf2$${iterationsFrom(config)}$${'00'.repeat(16)}$${'00'.repeat(32)}`);
    throw fail();
  }
  if (user.locked_until && user.locked_until > new Date().toISOString()) {
    throw new HttpError(429, 'Too many failed attempts. Try again in a few minutes.');
  }
  if (!user.active) throw fail();
  if (!(await verifyPassword(pw, user.password_hash, config))) {
    const failed = user.failed_logins + 1;
    const lock = failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 6e4).toISOString() : null;
    await db.run('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?', lock ? 0 : failed, lock, user.id);
    const err = fail();
    if (lock) err.lockedUser = user; // lets the caller send a lockout alert
    throw err;
  }
  if (needsRehash(user.password_hash, config)) {
    await db.run('UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?',
      await hashPassword(pw, config), user.id);
  } else if (user.failed_logins || user.locked_until) {
    await db.run('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?', user.id);
  }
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

export function can(role, perm) {
  const list = ROLE_PERMS[role] || [];
  if (list.includes('*') || list.includes(perm)) return true;
  const [res, act] = perm.split(':');
  return act === 'read' && list.includes(`${res}:write`);
}

export function permissionsFor(role) {
  const resources = ['deals', 'clients', 'jobs', 'candidates', 'pipeline', 'invoices', 'reports', 'users', 'settings', 'calls'];
  const out = {};
  for (const r of resources) out[r] = { read: can(role, `${r}:read`), write: can(role, `${r}:write`) };
  return out;
}

/** Look up the signed-in user from the session cookie. */
export async function userFromRequest(db, cookieHeader) {
  const token = parseCookies(cookieHeader)[COOKIE];
  if (!token) return { token: null, user: null };
  const row = await db.get(`
    SELECT u.id, u.name, u.email, u.phone, u.role, u.title, u.active, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`, await sha256(token));
  if (row && row.active && row.expires_at > new Date().toISOString()) {
    delete row.expires_at;
    return { token, user: row };
  }
  return { token, user: null };
}

// Route guards: throw to stop the request
export function requireUser(c) {
  if (!c.user) throw new HttpError(401, 'Please sign in');
}

export function requirePerm(perm) {
  return (c) => {
    if (!c.user) throw new HttpError(401, 'Please sign in');
    if (!can(c.user.role, perm)) throw new HttpError(403, 'You do not have permission to do this');
  };
}
