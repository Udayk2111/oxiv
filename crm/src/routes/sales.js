'use strict';
// Clients, contacts, deals (sales pipeline), activities & follow-up tasks
const express = require('express');
const A = require('../auth');
const C = require('../constants');
const { tx } = require('../db');
const { HttpError, clean, audit, insert, update, mustGet, intParam } = require('../util');

const clientSpec = {
  name: { type: 'string', required: true, label: 'Client name' },
  type: { type: 'string' },
  city: { type: 'string' },
  state: { type: 'enum', values: C.INDIAN_STATES, label: 'State' },
  address: { type: 'text', max: 500 },
  gstin: { type: 'string', max: 15, label: 'GSTIN' },
  status: { type: 'enum', values: ['prospect', 'active', 'inactive'], default: 'active' },
  owner_id: { type: 'int', label: 'Account owner' },
  engagement_model: { type: 'enum', values: ['permanent', 'contract', 'both'], label: 'Engagement model' },
  fee_percent: { type: 'number', min: 0, maxValue: 100, label: 'Fee %' },
  fixed_fee: { type: 'number', min: 0, label: 'Fixed fee' },
  guarantee_days: { type: 'int', min: 0, maxValue: 365, default: 90, label: 'Replacement guarantee (days)' },
  payment_terms_days: { type: 'int', min: 0, maxValue: 180, default: 30, label: 'Payment terms (days)' },
  agreement_expiry: { type: 'date', label: 'Agreement expiry' },
  notes: { type: 'text' },
};

const contactSpec = {
  name: { type: 'string', required: true, label: 'Contact name' },
  designation: { type: 'string' },
  phone: { type: 'phone', label: 'Phone' },
  email: { type: 'email', label: 'Email' },
};

const dealSpec = {
  title: { type: 'string', required: true, label: 'Deal title' },
  org_name: { type: 'string', required: true, label: 'Organisation' },
  client_id: { type: 'int' },
  contact_name: { type: 'string' },
  phone: { type: 'phone', label: 'Phone' },
  email: { type: 'email', label: 'Email' },
  city: { type: 'string' },
  source: { type: 'string' },
  stage: { type: 'enum', values: C.DEAL_STAGES, default: 'new', label: 'Stage' },
  value: { type: 'number', min: 0, default: 0, label: 'Deal value' },
  expected_close: { type: 'date', label: 'Expected close' },
  owner_id: { type: 'int' },
  lost_reason: { type: 'string', max: 500 },
  notes: { type: 'text' },
};

const activitySpec = {
  entity_type: { type: 'enum', values: ['deal', 'client', 'candidate', 'job', 'application'], required: true },
  entity_id: { type: 'int', required: true },
  kind: { type: 'enum', values: C.ACTIVITY_KINDS, required: true, label: 'Type' },
  body: { type: 'text', required: true, max: 3000, label: 'Details' },
  due_at: { type: 'datetime', label: 'Due' },
  user_id: { type: 'int' },
};

const ENTITY_PERM = { deal: 'deals', client: 'clients', candidate: 'candidates', job: 'jobs', application: 'pipeline' };
const ENTITY_TABLE = { deal: 'deals', client: 'clients', candidate: 'candidates', job: 'jobs', application: 'applications' };

module.exports = function salesRoutes(db) {
  const r = express.Router();

  const checkUser = (id) => {
    if (id != null && !db.prepare('SELECT 1 FROM users WHERE id = ?').get(id)) throw new HttpError(400, 'Unknown user');
  };
  const checkClient = (id) => {
    if (id != null && !db.prepare('SELECT 1 FROM clients WHERE id = ?').get(id)) throw new HttpError(400, 'Unknown client');
  };

  // ---------------- Clients ----------------
  r.get('/clients', A.requirePerm('clients:read'), (req, res) => {
    const where = [];
    const params = [];
    if (req.query.q) {
      where.push('(c.name LIKE ? OR c.city LIKE ? OR c.gstin LIKE ?)');
      const q = `%${req.query.q}%`;
      params.push(q, q, q);
    }
    if (req.query.status) { where.push('c.status = ?'); params.push(String(req.query.status)); }
    res.json(db.prepare(`
      SELECT c.*, u.name AS owner_name,
        (SELECT COUNT(*) FROM jobs j WHERE j.client_id = c.id AND j.status = 'open') AS open_jobs,
        (SELECT COALESCE(SUM(total),0) FROM invoices i WHERE i.client_id = c.id AND i.status IN ('sent','draft')) AS outstanding
      FROM clients c LEFT JOIN users u ON u.id = c.owner_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY c.name LIMIT 500`).all(...params));
  });

  r.get('/clients/:id', A.requirePerm('clients:read'), (req, res) => {
    const id = intParam(req.params.id);
    const client = mustGet(db, `SELECT c.*, u.name AS owner_name FROM clients c LEFT JOIN users u ON u.id = c.owner_id WHERE c.id = ?`, id);
    client.contacts = db.prepare('SELECT * FROM contacts WHERE client_id = ? ORDER BY name').all(id);
    client.jobs = db.prepare(`SELECT j.*, (SELECT COUNT(*) FROM applications a WHERE a.job_id = j.id) AS applicants,
      (SELECT COUNT(*) FROM applications a WHERE a.job_id = j.id AND a.stage = 'joined') AS joined
      FROM jobs j WHERE client_id = ? ORDER BY j.created_at DESC`).all(id);
    client.deals = db.prepare('SELECT id, title, stage, value, expected_close FROM deals WHERE client_id = ? ORDER BY created_at DESC').all(id);
    client.invoices = A.can(req.user.role, 'invoices:read')
      ? db.prepare('SELECT id, number, type, issue_date, due_date, total, status FROM invoices WHERE client_id = ? ORDER BY issue_date DESC').all(id)
      : [];
    res.json(client);
  });

  r.post('/clients', A.requirePerm('clients:write'), (req, res) => {
    const data = clean(req.body, clientSpec);
    checkUser(data.owner_id);
    if (data.owner_id == null) data.owner_id = req.user.id;
    const dupe = db.prepare('SELECT id FROM clients WHERE name = ? COLLATE NOCASE AND COALESCE(city,\'\') = COALESCE(?,\'\') COLLATE NOCASE').get(data.name, data.city ?? null);
    if (dupe) throw new HttpError(409, 'A client with this name and city already exists');
    const id = insert(db, 'clients', data);
    audit(db, req.user.id, 'create', 'client', id, { name: data.name });
    res.status(201).json({ id });
  });

  r.patch('/clients/:id', A.requirePerm('clients:write'), (req, res) => {
    const id = intParam(req.params.id);
    mustGet(db, 'SELECT id FROM clients WHERE id = ?', id);
    const data = clean(req.body, clientSpec, { partial: true });
    checkUser(data.owner_id);
    update(db, 'clients', id, data);
    audit(db, req.user.id, 'update', 'client', id, data);
    res.json({ ok: true });
  });

  r.post('/clients/:id/contacts', A.requirePerm('clients:write'), (req, res) => {
    const clientId = intParam(req.params.id);
    mustGet(db, 'SELECT id FROM clients WHERE id = ?', clientId);
    const id = insert(db, 'contacts', { ...clean(req.body, contactSpec), client_id: clientId });
    res.status(201).json({ id });
  });

  r.patch('/contacts/:id', A.requirePerm('clients:write'), (req, res) => {
    const id = intParam(req.params.id);
    mustGet(db, 'SELECT id FROM contacts WHERE id = ?', id);
    update(db, 'contacts', id, clean(req.body, contactSpec, { partial: true }));
    res.json({ ok: true });
  });

  r.delete('/contacts/:id', A.requirePerm('clients:write'), (req, res) => {
    db.prepare('DELETE FROM contacts WHERE id = ?').run(intParam(req.params.id));
    res.json({ ok: true });
  });

  // ---------------- Deals ----------------
  r.get('/deals', A.requirePerm('deals:read'), (req, res) => {
    const where = [];
    const params = [];
    if (req.query.stage) { where.push('d.stage = ?'); params.push(String(req.query.stage)); }
    if (req.query.owner_id) { where.push('d.owner_id = ?'); params.push(intParam(req.query.owner_id)); }
    if (req.query.mine === '1') { where.push('d.owner_id = ?'); params.push(req.user.id); }
    if (req.query.q) {
      where.push('(d.title LIKE ? OR d.org_name LIKE ? OR d.contact_name LIKE ? OR d.phone LIKE ?)');
      const q = `%${req.query.q}%`;
      params.push(q, q, q, q);
    }
    res.json(db.prepare(`
      SELECT d.*, u.name AS owner_name,
        (SELECT MIN(due_at) FROM activities a WHERE a.entity_type='deal' AND a.entity_id=d.id AND a.done=0 AND a.due_at IS NOT NULL) AS next_followup
      FROM deals d LEFT JOIN users u ON u.id = d.owner_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY d.updated_at DESC LIMIT 1000`).all(...params));
  });

  r.get('/deals/:id', A.requirePerm('deals:read'), (req, res) => {
    const id = intParam(req.params.id);
    const deal = mustGet(db, `SELECT d.*, u.name AS owner_name, c.name AS client_name FROM deals d
      LEFT JOIN users u ON u.id = d.owner_id LEFT JOIN clients c ON c.id = d.client_id WHERE d.id = ?`, id);
    deal.jobs = db.prepare('SELECT id, title, status FROM jobs WHERE deal_id = ?').all(id);
    res.json(deal);
  });

  function applyWon(deal, userId) {
    // When a deal is won without a linked client, create the client account automatically
    if (deal.client_id) {
      db.prepare("UPDATE clients SET status = 'active' WHERE id = ? AND status = 'prospect'").run(deal.client_id);
      return deal.client_id;
    }
    const existing = db.prepare('SELECT id FROM clients WHERE name = ? COLLATE NOCASE').get(deal.org_name);
    let clientId = existing?.id;
    if (!clientId) {
      clientId = insert(db, 'clients', { name: deal.org_name, city: deal.city ?? null, status: 'active', owner_id: deal.owner_id ?? userId });
      if (deal.contact_name) {
        insert(db, 'contacts', { client_id: clientId, name: deal.contact_name, phone: deal.phone ?? null, email: deal.email ?? null });
      }
      audit(db, userId, 'create', 'client', clientId, { from_deal: deal.id });
    }
    db.prepare('UPDATE deals SET client_id = ? WHERE id = ?').run(clientId, deal.id);
    return clientId;
  }

  r.post('/deals', A.requirePerm('deals:write'), (req, res) => {
    const data = clean(req.body, dealSpec);
    checkUser(data.owner_id);
    checkClient(data.client_id);
    if (data.owner_id == null) data.owner_id = req.user.id;
    if (data.stage === 'lost' && !data.lost_reason) throw new HttpError(400, 'Please give a reason the deal was lost');
    const id = tx(db, () => {
      const id = insert(db, 'deals', data);
      if (data.stage === 'won') applyWon({ ...data, id }, req.user.id);
      audit(db, req.user.id, 'create', 'deal', id, { title: data.title, stage: data.stage });
      return id;
    });
    res.status(201).json({ id });
  });

  r.patch('/deals/:id', A.requirePerm('deals:write'), (req, res) => {
    const id = intParam(req.params.id);
    const before = mustGet(db, 'SELECT * FROM deals WHERE id = ?', id);
    const data = clean(req.body, dealSpec, { partial: true });
    checkUser(data.owner_id);
    checkClient(data.client_id);
    const after = { ...before, ...data };
    if (after.stage === 'lost' && !after.lost_reason) throw new HttpError(400, 'Please give a reason the deal was lost');
    let clientId = after.client_id;
    tx(db, () => {
      update(db, 'deals', id, data, { touch: true });
      if (data.stage === 'won' && before.stage !== 'won') clientId = applyWon(after, req.user.id);
      if (data.stage && data.stage !== before.stage) {
        insert(db, 'activities', { entity_type: 'deal', entity_id: id, user_id: req.user.id, kind: 'note',
          body: `Stage changed: ${before.stage} → ${data.stage}${data.stage === 'lost' ? ` (${after.lost_reason})` : ''}`, done: 1 });
      }
      audit(db, req.user.id, 'update', 'deal', id, data);
    });
    res.json({ ok: true, client_id: clientId ?? null });
  });

  r.delete('/deals/:id', A.requirePerm('settings:write'), (req, res) => {
    const id = intParam(req.params.id);
    tx(db, () => {
      db.prepare("DELETE FROM activities WHERE entity_type = 'deal' AND entity_id = ?").run(id);
      db.prepare('DELETE FROM deals WHERE id = ?').run(id);
      audit(db, req.user.id, 'delete', 'deal', id);
    });
    res.json({ ok: true });
  });

  // ---------------- Activities & tasks ----------------
  r.get('/activities', A.requireUser, (req, res) => {
    const type = String(req.query.entity_type || '');
    if (!ENTITY_PERM[type]) throw new HttpError(400, 'Unknown entity type');
    if (!A.can(req.user.role, `${ENTITY_PERM[type]}:read`)) throw new HttpError(403, 'You do not have permission to do this');
    res.json(db.prepare(`SELECT a.*, u.name AS user_name FROM activities a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.entity_type = ? AND a.entity_id = ? ORDER BY a.created_at DESC, a.id DESC`).all(type, intParam(req.query.entity_id)));
  });

  // Open follow-ups/tasks for the current user (or everyone, for admins with ?all=1)
  r.get('/tasks', A.requireUser, (req, res) => {
    const all = req.query.all === '1' && req.user.role === 'admin';
    const rows = db.prepare(`
      SELECT a.*, u.name AS user_name,
        CASE a.entity_type
          WHEN 'deal' THEN (SELECT org_name FROM deals WHERE id = a.entity_id)
          WHEN 'client' THEN (SELECT name FROM clients WHERE id = a.entity_id)
          WHEN 'candidate' THEN (SELECT name FROM candidates WHERE id = a.entity_id)
          WHEN 'job' THEN (SELECT title FROM jobs WHERE id = a.entity_id)
          WHEN 'application' THEN (SELECT c.name FROM applications ap JOIN candidates c ON c.id = ap.candidate_id WHERE ap.id = a.entity_id)
        END AS entity_label
      FROM activities a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.done = 0 AND a.due_at IS NOT NULL ${all ? '' : 'AND a.user_id = ?'}
      ORDER BY a.due_at LIMIT 300`).all(...(all ? [] : [req.user.id]));
    res.json(rows);
  });

  r.post('/activities', A.requireUser, (req, res) => {
    const data = clean(req.body, activitySpec);
    const perm = ENTITY_PERM[data.entity_type];
    // Anyone who can read a record may log notes/calls against it
    if (!A.can(req.user.role, `${perm}:read`)) throw new HttpError(403, 'You do not have permission to do this');
    mustGet(db, `SELECT id FROM ${ENTITY_TABLE[data.entity_type]} WHERE id = ?`, data.entity_id);
    checkUser(data.user_id);
    const assignee = data.user_id ?? req.user.id;
    const id = insert(db, 'activities', {
      ...data, user_id: assignee,
      done: data.due_at ? 0 : 1, // plain notes/logged calls are "done"; items with a due date are tasks
    });
    res.status(201).json({ id });
  });

  r.patch('/activities/:id', A.requireUser, (req, res) => {
    const id = intParam(req.params.id);
    const act = mustGet(db, 'SELECT * FROM activities WHERE id = ?', id);
    if (act.user_id !== req.user.id && req.user.role !== 'admin') throw new HttpError(403, 'You can only update your own tasks');
    const data = clean(req.body, { done: { type: 'bool' }, due_at: { type: 'datetime' }, body: { type: 'text', max: 3000 } }, { partial: true });
    update(db, 'activities', id, data);
    res.json({ ok: true });
  });

  r.delete('/activities/:id', A.requireUser, (req, res) => {
    const id = intParam(req.params.id);
    const act = mustGet(db, 'SELECT * FROM activities WHERE id = ?', id);
    if (act.user_id !== req.user.id && req.user.role !== 'admin') throw new HttpError(403, 'You can only delete your own entries');
    db.prepare('DELETE FROM activities WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  return r;
};
