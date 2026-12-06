// Auth, users, settings, audit log, metadata
import * as A from '../auth.js';
import * as C from '../constants.js';
import { getSettings } from '../setup.js';
import { mailReady, parseRecipients, sendEmail, signInAlert, lockoutAlert, testEmail } from '../mail.js';
import { HttpError, clean, audit, auditStmt, insert, updateStmt, mustGet, intParam, batch, stmt } from '../util.js';

// Per-IP login attempt limit (per server process / Cloudflare isolate). The per-account
// lockout below is stored in the database and applies everywhere.
const loginAttempts = new Map(); // ip -> [timestamps]
function limitLogins(ip) {
  const now = Date.now();
  if (loginAttempts.size > 5000) {
    for (const [k, v] of loginAttempts) if (!v.some((t) => now - t < 15 * 6e4)) loginAttempts.delete(k);
  }
  const recent = (loginAttempts.get(ip) || []).filter((t) => now - t < 15 * 6e4);
  if (recent.length >= 30) throw new HttpError(429, 'Too many login attempts. Try again later.');
  recent.push(now);
  loginAttempts.set(ip, recent);
}

const userSpec = {
  name: { type: 'string', required: true, label: 'Name' },
  email: { type: 'email', required: true, label: 'Email' },
  phone: { type: 'phone', label: 'Phone' },
  role: { type: 'enum', values: C.ROLES, required: true, label: 'Role' },
  title: { type: 'string', label: 'Job title' },
  active: { type: 'bool', default: 1 },
};

/** Email an alert to the addresses in Settings, in the background. Does nothing if email is not set up. */
async function alertAdmins(c, message) {
  if (!mailReady(c.config)) return;
  let to;
  try {
    to = parseRecipients((await getSettings(c.db)).login_alert_emails);
  } catch {
    return;
  }
  if (to.length) c.defer(sendEmail(c.config, { to, ...message }));
}

export default function coreRoutes(r) {
  // ---- Auth ----
  r.post('/auth/login', async (c) => {
    const { db, config } = c;
    limitLogins(c.ip);
    if (!(await db.get('SELECT 1 FROM users LIMIT 1'))) {
      throw new HttpError(503, c.setup.problem || 'No admin account yet. Set ADMIN_EMAIL and ADMIN_PASSWORD, then restart.');
    }
    let user;
    try {
      user = await A.login(db, c.body?.email, c.body?.password, config);
    } catch (e) {
      if (e.lockedUser) await alertAdmins(c, lockoutAlert(e.lockedUser, c));
      throw e;
    }
    const { token, expires } = await A.createSession(db, user.id);
    await batch(db, [
      stmt('DELETE FROM sessions WHERE expires_at < ?', new Date().toISOString()),
      auditStmt(user.id, 'login', 'user', user.id),
    ]);
    c.setCookie(A.sessionCookie(token, expires, config.secureCookies));
    await alertAdmins(c, signInAlert(user, c));
    return { ok: true };
  });

  r.post('/auth/logout', async (c) => {
    await A.destroySession(c.db, c.sessionToken);
    c.setCookie(A.sessionCookie('', null, c.config.secureCookies));
    return { ok: true };
  });

  r.get('/auth/me', A.requireUser, (c) => ({ user: c.user, permissions: A.permissionsFor(c.user.role) }));

  r.post('/auth/password', A.requireUser, async (c) => {
    const { db, config, user } = c;
    const { current_password, new_password } = c.body || {};
    const row = await db.get('SELECT password_hash FROM users WHERE id = ?', user.id);
    if (!(await A.verifyPassword(String(current_password || ''), row.password_hash, config))) {
      throw new HttpError(400, 'Current password is incorrect');
    }
    A.validatePassword(new_password);
    await batch(db, [
      stmt('UPDATE users SET password_hash = ? WHERE id = ?', await A.hashPassword(new_password, config), user.id),
      stmt('DELETE FROM sessions WHERE user_id = ?', user.id), // sign out other sessions
      auditStmt(user.id, 'password_change', 'user', user.id),
    ]);
    const { token, expires } = await A.createSession(db, user.id);
    c.setCookie(A.sessionCookie(token, expires, config.secureCookies));
    return { ok: true };
  });

  // ---- Metadata for dropdowns ----
  r.get('/meta', A.requireUser, () => ({
    roles: C.ROLES, dealStages: C.DEAL_STAGES, appStages: C.APP_STAGES, jobStatuses: C.JOB_STATUSES,
    clientTypes: C.CLIENT_TYPES, jobCategories: C.JOB_CATEGORIES, leadSources: C.LEAD_SOURCES,
    candidateSources: C.CANDIDATE_SOURCES, activityKinds: C.ACTIVITY_KINDS, states: C.INDIAN_STATES,
  }));

  // ---- Users ----
  r.get('/users', A.requireUser, (c) => {
    const admin = c.user.role === 'admin';
    const cols = admin ? 'id, name, email, phone, role, title, active, created_at' : 'id, name, role, title, active';
    return c.db.all(`SELECT ${cols} FROM users ORDER BY active DESC, name`);
  });

  r.post('/users', A.requirePerm('users:write'), async (c) => {
    const { db } = c;
    const data = clean(c.body, userSpec);
    A.validatePassword(c.body?.password);
    if (await db.get('SELECT 1 FROM users WHERE email = ?', data.email)) throw new HttpError(409, 'A user with this email already exists');
    const id = await insert(db, 'users', { ...data, password_hash: await A.hashPassword(c.body.password, c.config) });
    await audit(db, c.user.id, 'create', 'user', id, { email: data.email, role: data.role });
    c.status = 201;
    return { id };
  });

  r.patch('/users/:id', A.requirePerm('users:write'), async (c) => {
    const { db } = c;
    const id = intParam(c.params.id);
    await mustGet(db, 'SELECT id FROM users WHERE id = ?', id);
    const data = clean(c.body, userSpec, { partial: true });
    if (id === c.user.id && (data.active === 0 || (data.role && data.role !== 'admin'))) {
      throw new HttpError(400, 'You cannot deactivate or demote your own account');
    }
    if (data.email && (await db.get('SELECT id FROM users WHERE email = ? AND id != ?', data.email, id))) {
      throw new HttpError(409, 'A user with this email already exists');
    }
    if (c.body?.password) {
      A.validatePassword(c.body.password);
      data.password_hash = await A.hashPassword(c.body.password, c.config);
      data.failed_logins = 0;
      data.locked_until = null;
    }
    const logged = { ...data };
    if (logged.password_hash) { delete logged.password_hash; logged.password_reset = true; }
    await batch(db, [
      updateStmt('users', id, data),
      data.active === 0 || data.password_hash ? stmt('DELETE FROM sessions WHERE user_id = ?', id) : null,
      auditStmt(c.user.id, 'update', 'user', id, logged),
    ]);
    return { ok: true };
  });

  // ---- Settings ----
  r.get('/settings', A.requireUser, async (c) => ({ ...(await getSettings(c.db)), email_ready: mailReady(c.config) }));

  r.post('/settings/test-email', A.requirePerm('settings:write'), async (c) => {
    if (!mailReady(c.config)) throw new HttpError(400, 'Email is not set up yet: add RESEND_API_KEY to the app settings (see README), then redeploy.');
    const to = parseRecipients((await getSettings(c.db)).login_alert_emails);
    if (!to.length) throw new HttpError(400, 'First add at least one address under "Send sign-in alerts to" and save.');
    try {
      await sendEmail(c.config, { to, ...testEmail(c) });
    } catch (e) {
      throw new HttpError(502, e.message);
    }
    return { ok: true, to };
  });

  r.put('/settings', A.requirePerm('settings:write'), async (c) => {
    const { db } = c;
    const current = await getSettings(db);
    const changes = {};
    for (const [k, v] of Object.entries(c.body || {})) {
      if (k in current) changes[k] = v == null ? '' : String(v).slice(0, 2000);
    }
    if ('login_alert_emails' in changes) changes.login_alert_emails = parseRecipients(changes.login_alert_emails).join(', ');
    const gst = Number(changes.gst_rate ?? current.gst_rate);
    if (!Number.isFinite(gst) || gst < 0 || gst > 50) throw new HttpError(400, 'GST rate must be between 0 and 50');
    await batch(db, [
      ...Object.entries(changes).map(([k, v]) => stmt('UPDATE settings SET value = ? WHERE key = ?', v, k)),
      auditStmt(c.user.id, 'update', 'settings', null, Object.keys(changes)),
    ]);
    return getSettings(db);
  });

  // ---- Audit log ----
  r.get('/audit', A.requirePerm('settings:read'), (c) => {
    const params = [];
    let where = '';
    if (c.query.entity && c.query.entity_id) {
      where = 'WHERE a.entity = ? AND a.entity_id = ?';
      params.push(String(c.query.entity), intParam(c.query.entity_id));
    }
    return c.db.all(`SELECT a.*, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      ${where} ORDER BY a.id DESC LIMIT 300`, ...params);
  });
}
