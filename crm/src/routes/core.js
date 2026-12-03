'use strict';
// Auth, users, settings, audit log, metadata
const express = require('express');
const A = require('../auth');
const C = require('../constants');
const { getSettings } = require('../db');
const { HttpError, clean, audit, insert, update, mustGet, intParam } = require('../util');

module.exports = function coreRoutes(db, config) {
  const r = express.Router();

  // ---- Auth ----
  const loginAttempts = new Map(); // ip -> [timestamps]
  r.post('/auth/login', (req, res) => {
    const now = Date.now();
    const ip = req.ip;
    const recent = (loginAttempts.get(ip) || []).filter((t) => now - t < 15 * 6e4);
    if (recent.length >= 30) throw new HttpError(429, 'Too many login attempts. Try again later.');
    recent.push(now);
    loginAttempts.set(ip, recent);

    const user = A.login(db, req.body?.email, req.body?.password);
    const { token, expires } = A.createSession(db, user.id);
    audit(db, user.id, 'login', 'user', user.id);
    res.setHeader('Set-Cookie', A.sessionCookie(token, expires, config.secureCookies));
    res.json({ ok: true });
  });

  r.post('/auth/logout', (req, res) => {
    A.destroySession(db, req.sessionToken);
    res.setHeader('Set-Cookie', A.sessionCookie('', null, config.secureCookies));
    res.json({ ok: true });
  });

  r.get('/auth/me', A.requireUser, (req, res) => {
    res.json({ user: req.user, permissions: A.permissionsFor(req.user.role) });
  });

  r.post('/auth/password', A.requireUser, (req, res) => {
    const { current_password, new_password } = req.body || {};
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    if (!A.verifyPassword(String(current_password || ''), row.password_hash)) throw new HttpError(400, 'Current password is incorrect');
    A.validatePassword(new_password);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(A.hashPassword(new_password), req.user.id);
    // Sign out other sessions
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.user.id);
    const { token, expires } = A.createSession(db, req.user.id);
    res.setHeader('Set-Cookie', A.sessionCookie(token, expires, config.secureCookies));
    audit(db, req.user.id, 'password_change', 'user', req.user.id);
    res.json({ ok: true });
  });

  // ---- Metadata for dropdowns ----
  r.get('/meta', A.requireUser, (_req, res) => {
    res.json({
      roles: C.ROLES, dealStages: C.DEAL_STAGES, appStages: C.APP_STAGES, jobStatuses: C.JOB_STATUSES,
      clientTypes: C.CLIENT_TYPES, jobCategories: C.JOB_CATEGORIES, leadSources: C.LEAD_SOURCES,
      candidateSources: C.CANDIDATE_SOURCES, activityKinds: C.ACTIVITY_KINDS, states: C.INDIAN_STATES,
    });
  });

  // ---- Users ----
  const userSpec = {
    name: { type: 'string', required: true, label: 'Name' },
    email: { type: 'email', required: true, label: 'Email' },
    phone: { type: 'phone', label: 'Phone' },
    role: { type: 'enum', values: C.ROLES, required: true, label: 'Role' },
    title: { type: 'string', label: 'Job title' },
    active: { type: 'bool', default: 1 },
  };

  r.get('/users', A.requireUser, (req, res) => {
    const admin = req.user.role === 'admin';
    const cols = admin ? 'id, name, email, phone, role, title, active, created_at' : 'id, name, role, title, active';
    res.json(db.prepare(`SELECT ${cols} FROM users ORDER BY active DESC, name`).all());
  });

  r.post('/users', A.requirePerm('users:write'), (req, res) => {
    const data = clean(req.body, userSpec);
    A.validatePassword(req.body?.password);
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(data.email)) throw new HttpError(409, 'A user with this email already exists');
    const id = insert(db, 'users', { ...data, password_hash: A.hashPassword(req.body.password) });
    audit(db, req.user.id, 'create', 'user', id, { email: data.email, role: data.role });
    res.status(201).json({ id });
  });

  r.patch('/users/:id', A.requirePerm('users:write'), (req, res) => {
    const id = intParam(req.params.id);
    mustGet(db, 'SELECT id FROM users WHERE id = ?', id);
    const data = clean(req.body, userSpec, { partial: true });
    if (id === req.user.id && (data.active === 0 || (data.role && data.role !== 'admin'))) {
      throw new HttpError(400, 'You cannot deactivate or demote your own account');
    }
    if (data.email) {
      const other = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(data.email, id);
      if (other) throw new HttpError(409, 'A user with this email already exists');
    }
    if (req.body?.password) {
      A.validatePassword(req.body.password);
      data.password_hash = A.hashPassword(req.body.password);
      data.failed_logins = 0;
      data.locked_until = null;
    }
    update(db, 'users', id, data);
    if (data.active === 0 || data.password_hash) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    const logged = { ...data };
    if (logged.password_hash) { delete logged.password_hash; logged.password_reset = true; }
    audit(db, req.user.id, 'update', 'user', id, logged);
    res.json({ ok: true });
  });

  // ---- Settings ----
  r.get('/settings', A.requireUser, (_req, res) => res.json(getSettings(db)));

  r.put('/settings', A.requirePerm('settings:write'), (req, res) => {
    const allowed = Object.keys(getSettings(db));
    const up = db.prepare('UPDATE settings SET value = ? WHERE key = ?');
    for (const [k, v] of Object.entries(req.body || {})) {
      if (!allowed.includes(k)) continue;
      const val = v == null ? '' : String(v).slice(0, 2000);
      up.run(val, k);
    }
    const gst = Number(getSettings(db).gst_rate);
    if (!Number.isFinite(gst) || gst < 0 || gst > 50) throw new HttpError(400, 'GST rate must be between 0 and 50');
    audit(db, req.user.id, 'update', 'settings', null, Object.keys(req.body || {}));
    res.json(getSettings(db));
  });

  // ---- Audit log ----
  r.get('/audit', A.requirePerm('settings:read'), (req, res) => {
    const params = [];
    let where = '';
    if (req.query.entity && req.query.entity_id) {
      where = 'WHERE a.entity = ? AND a.entity_id = ?';
      params.push(String(req.query.entity), intParam(req.query.entity_id));
    }
    res.json(db.prepare(`SELECT a.*, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      ${where} ORDER BY a.id DESC LIMIT 300`).all(...params));
  });

  return r;
};
