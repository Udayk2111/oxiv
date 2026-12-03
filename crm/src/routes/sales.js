// Clients, contacts, deals (sales pipeline), activities & follow-up tasks
import * as A from '../auth.js';
import * as C from '../constants.js';
import {
  HttpError, clean, audit, auditStmt, insert, insertStmt, update, updateStmt, mustGet, intParam, batch, stmt, lastId,
} from '../util.js';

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


async function checkUser(db, id) {
  if (id != null && !(await db.get('SELECT 1 FROM users WHERE id = ?', id))) throw new HttpError(400, 'Unknown user');
}
async function checkClient(db, id) {
  if (id != null && !(await db.get('SELECT 1 FROM clients WHERE id = ?', id))) throw new HttpError(400, 'Unknown client');
}

/**
 * Statements that run when a deal is won: link it to a client account, creating the
 * account (and its first contact) when the organisation is new.
 * dealId may be a number or lastId('deals') when the deal is created in the same batch.
 * Returns { stmts, clientId } — clientId is null when the client is created by the batch
 * (its id is then the lastId of the statement at index `createdAt`).
 */
async function wonStatements(db, deal, dealId, userId) {
  if (deal.client_id) {
    return { stmts: [stmt("UPDATE clients SET status = 'active' WHERE id = ? AND status = 'prospect'", deal.client_id)], clientId: deal.client_id };
  }
  const existing = await db.get('SELECT id FROM clients WHERE name = ? COLLATE NOCASE', deal.org_name);
  if (existing) return { stmts: [updateStmt('deals', dealId, { client_id: existing.id })], clientId: existing.id };
  const newClient = lastId('clients');
  return {
    clientId: null,
    stmts: [
      insertStmt('clients', { name: deal.org_name, city: deal.city ?? null, status: 'active', owner_id: deal.owner_id ?? userId }),
      deal.contact_name
        ? insertStmt('contacts', { client_id: newClient, name: deal.contact_name, phone: deal.phone ?? null, email: deal.email ?? null })
        : null,
      updateStmt('deals', dealId, { client_id: newClient }),
      auditStmt(userId, 'create', 'client', newClient, { from_deal: typeof dealId === 'number' ? dealId : 'new' }),
    ],
  };
}

export default function salesRoutes(r) {
  // ---------------- Clients ----------------
  r.get('/clients', A.requirePerm('clients:read'), (c) => {
    const where = [];
    const params = [];
    if (c.query.q) {
      where.push('(c.name LIKE ? OR c.city LIKE ? OR c.gstin LIKE ?)');
      const q = `%${c.query.q}%`;
      params.push(q, q, q);
    }
    if (c.query.status) { where.push('c.status = ?'); params.push(String(c.query.status)); }
    return c.db.all(`
      SELECT c.*, u.name AS owner_name,
        (SELECT COUNT(*) FROM jobs j WHERE j.client_id = c.id AND j.status = 'open') AS open_jobs,
        (SELECT COALESCE(SUM(total),0) FROM invoices i WHERE i.client_id = c.id AND i.status IN ('sent','draft')) AS outstanding
      FROM clients c LEFT JOIN users u ON u.id = c.owner_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY c.name LIMIT 500`, ...params);
  });

  r.get('/clients/:id', A.requirePerm('clients:read'), async (c) => {
    const { db } = c;
    const id = intParam(c.params.id);
    const client = await mustGet(db, `SELECT c.*, u.name AS owner_name FROM clients c LEFT JOIN users u ON u.id = c.owner_id WHERE c.id = ?`, id);
    client.contacts = await db.all('SELECT * FROM contacts WHERE client_id = ? ORDER BY name', id);
    client.jobs = await db.all(`SELECT j.*, (SELECT COUNT(*) FROM applications a WHERE a.job_id = j.id) AS applicants,
      (SELECT COUNT(*) FROM applications a WHERE a.job_id = j.id AND a.stage = 'joined') AS joined
      FROM jobs j WHERE client_id = ? ORDER BY j.created_at DESC`, id);
    client.deals = await db.all('SELECT id, title, stage, value, expected_close FROM deals WHERE client_id = ? ORDER BY created_at DESC', id);
    client.invoices = A.can(c.user.role, 'invoices:read')
      ? await db.all('SELECT id, number, type, issue_date, due_date, total, status FROM invoices WHERE client_id = ? ORDER BY issue_date DESC', id)
      : [];
    return client;
  });

  r.post('/clients', A.requirePerm('clients:write'), async (c) => {
    const { db } = c;
    const data = clean(c.body, clientSpec);
    await checkUser(db, data.owner_id);
    if (data.owner_id == null) data.owner_id = c.user.id;
    const dupe = await db.get("SELECT id FROM clients WHERE name = ? COLLATE NOCASE AND COALESCE(city,'') = COALESCE(?,'') COLLATE NOCASE", data.name, data.city ?? null);
    if (dupe) throw new HttpError(409, 'A client with this name and city already exists');
    const [res] = await batch(db, [insertStmt('clients', data), auditStmt(c.user.id, 'create', 'client', lastId('clients'), { name: data.name })]);
    c.status = 201;
    return { id: res.lastId };
  });

  r.patch('/clients/:id', A.requirePerm('clients:write'), async (c) => {
    const { db } = c;
    const id = intParam(c.params.id);
    await mustGet(db, 'SELECT id FROM clients WHERE id = ?', id);
    const data = clean(c.body, clientSpec, { partial: true });
    await checkUser(db, data.owner_id);
    await batch(db, [updateStmt('clients', id, data), auditStmt(c.user.id, 'update', 'client', id, data)]);
    return { ok: true };
  });

  r.post('/clients/:id/contacts', A.requirePerm('clients:write'), async (c) => {
    const clientId = intParam(c.params.id);
    await mustGet(c.db, 'SELECT id FROM clients WHERE id = ?', clientId);
    const id = await insert(c.db, 'contacts', { ...clean(c.body, contactSpec), client_id: clientId });
    c.status = 201;
    return { id };
  });

  r.patch('/contacts/:id', A.requirePerm('clients:write'), async (c) => {
    const id = intParam(c.params.id);
    await mustGet(c.db, 'SELECT id FROM contacts WHERE id = ?', id);
    await update(c.db, 'contacts', id, clean(c.body, contactSpec, { partial: true }));
    return { ok: true };
  });

  r.delete('/contacts/:id', A.requirePerm('clients:write'), async (c) => {
    await c.db.run('DELETE FROM contacts WHERE id = ?', intParam(c.params.id));
    return { ok: true };
  });

  // ---------------- Deals ----------------
  r.get('/deals', A.requirePerm('deals:read'), (c) => {
    const where = [];
    const params = [];
    if (c.query.stage) { where.push('d.stage = ?'); params.push(String(c.query.stage)); }
    if (c.query.owner_id) { where.push('d.owner_id = ?'); params.push(intParam(c.query.owner_id)); }
    if (c.query.mine === '1') { where.push('d.owner_id = ?'); params.push(c.user.id); }
    if (c.query.q) {
      where.push('(d.title LIKE ? OR d.org_name LIKE ? OR d.contact_name LIKE ? OR d.phone LIKE ?)');
      const q = `%${c.query.q}%`;
      params.push(q, q, q, q);
    }
    return c.db.all(`
      SELECT d.*, u.name AS owner_name,
        (SELECT MIN(due_at) FROM activities a WHERE a.entity_type='deal' AND a.entity_id=d.id AND a.done=0 AND a.due_at IS NOT NULL) AS next_followup
      FROM deals d LEFT JOIN users u ON u.id = d.owner_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY d.updated_at DESC LIMIT 1000`, ...params);
  });

  r.get('/deals/:id', A.requirePerm('deals:read'), async (c) => {
    const id = intParam(c.params.id);
    const deal = await mustGet(c.db, `SELECT d.*, u.name AS owner_name, c.name AS client_name FROM deals d
      LEFT JOIN users u ON u.id = d.owner_id LEFT JOIN clients c ON c.id = d.client_id WHERE d.id = ?`, id);
    deal.jobs = await c.db.all('SELECT id, title, status FROM jobs WHERE deal_id = ?', id);
    return deal;
  });

  r.post('/deals', A.requirePerm('deals:write'), async (c) => {
    const { db } = c;
    const data = clean(c.body, dealSpec);
    await checkUser(db, data.owner_id);
    await checkClient(db, data.client_id);
    if (data.owner_id == null) data.owner_id = c.user.id;
    if (data.stage === 'lost' && !data.lost_reason) throw new HttpError(400, 'Please give a reason the deal was lost');
    const won = data.stage === 'won' ? await wonStatements(db, data, lastId('deals'), c.user.id) : { stmts: [] };
    const [res] = await batch(db, [
      insertStmt('deals', data),
      auditStmt(c.user.id, 'create', 'deal', lastId('deals'), { title: data.title, stage: data.stage }),
      ...won.stmts,
    ]);
    c.status = 201;
    return { id: res.lastId };
  });

  r.patch('/deals/:id', A.requirePerm('deals:write'), async (c) => {
    const { db } = c;
    const id = intParam(c.params.id);
    const before = await mustGet(db, 'SELECT * FROM deals WHERE id = ?', id);
    const data = clean(c.body, dealSpec, { partial: true });
    await checkUser(db, data.owner_id);
    await checkClient(db, data.client_id);
    const after = { ...before, ...data };
    if (after.stage === 'lost' && !after.lost_reason) throw new HttpError(400, 'Please give a reason the deal was lost');
    const becameWon = data.stage === 'won' && before.stage !== 'won';
    const won = becameWon ? await wonStatements(db, after, id, c.user.id) : { stmts: [], clientId: after.client_id };
    const list = [
      updateStmt('deals', id, data, { touch: true }),
      data.stage && data.stage !== before.stage
        ? insertStmt('activities', { entity_type: 'deal', entity_id: id, user_id: c.user.id, kind: 'note', done: 1,
          body: `Stage changed: ${before.stage} → ${data.stage}${data.stage === 'lost' ? ` (${after.lost_reason})` : ''}` })
        : null,
      auditStmt(c.user.id, 'update', 'deal', id, data),
      ...won.stmts,
    ].filter(Boolean);
    const results = await batch(db, list);
    let clientId = won.clientId;
    if (clientId == null && becameWon) clientId = results[list.findIndex((s) => s.sql.startsWith('INSERT INTO clients'))]?.lastId;
    return { ok: true, client_id: clientId ?? null };
  });

  r.delete('/deals/:id', A.requirePerm('settings:write'), async (c) => {
    const id = intParam(c.params.id);
    await batch(c.db, [
      stmt("DELETE FROM activities WHERE entity_type = 'deal' AND entity_id = ?", id),
      stmt('DELETE FROM deals WHERE id = ?', id),
      auditStmt(c.user.id, 'delete', 'deal', id),
    ]);
    return { ok: true };
  });

  // ---------------- Activities & tasks ----------------
  r.get('/activities', A.requireUser, (c) => {
    const type = String(c.query.entity_type || '');
    if (!ENTITY_PERM[type]) throw new HttpError(400, 'Unknown entity type');
    if (!A.can(c.user.role, `${ENTITY_PERM[type]}:read`)) throw new HttpError(403, 'You do not have permission to do this');
    return c.db.all(`SELECT a.*, u.name AS user_name FROM activities a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.entity_type = ? AND a.entity_id = ? ORDER BY a.created_at DESC, a.id DESC`, type, intParam(c.query.entity_id));
  });

  // Open follow-ups/tasks for the current user (or everyone, for admins with ?all=1)
  r.get('/tasks', A.requireUser, (c) => {
    const all = c.query.all === '1' && c.user.role === 'admin';
    return c.db.all(`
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
      ORDER BY a.due_at LIMIT 300`, ...(all ? [] : [c.user.id]));
  });

  r.post('/activities', A.requireUser, async (c) => {
    const { db } = c;
    const data = clean(c.body, activitySpec);
    // Anyone who can read a record may log notes/calls against it
    if (!A.can(c.user.role, `${ENTITY_PERM[data.entity_type]}:read`)) throw new HttpError(403, 'You do not have permission to do this');
    await mustGet(db, `SELECT id FROM ${ENTITY_TABLE[data.entity_type]} WHERE id = ?`, data.entity_id);
    await checkUser(db, data.user_id);
    const id = await insert(db, 'activities', {
      ...data, user_id: data.user_id ?? c.user.id,
      done: data.due_at ? 0 : 1, // plain notes/logged calls are "done"; items with a due date are tasks
    });
    c.status = 201;
    return { id };
  });

  r.patch('/activities/:id', A.requireUser, async (c) => {
    const id = intParam(c.params.id);
    const act = await mustGet(c.db, 'SELECT * FROM activities WHERE id = ?', id);
    if (act.user_id !== c.user.id && c.user.role !== 'admin') throw new HttpError(403, 'You can only update your own tasks');
    const data = clean(c.body, { done: { type: 'bool' }, due_at: { type: 'datetime' }, body: { type: 'text', max: 3000 } }, { partial: true });
    await update(c.db, 'activities', id, data);
    return { ok: true };
  });

  r.delete('/activities/:id', A.requireUser, async (c) => {
    const id = intParam(c.params.id);
    const act = await mustGet(c.db, 'SELECT * FROM activities WHERE id = ?', id);
    if (act.user_id !== c.user.id && c.user.role !== 'admin') throw new HttpError(403, 'You can only delete your own entries');
    await c.db.run('DELETE FROM activities WHERE id = ?', id);
    return { ok: true };
  });
}
