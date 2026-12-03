// GST and regular invoices, and payment tracking
import * as A from '../auth.js';
import { getSettings } from '../setup.js';
import {
  HttpError, clean, auditStmt, updateStmt, mustGet, intParam, today, addDays, round2, batch, stmt, lastId,
} from '../util.js';

export function financialYear(dateStr) {
  const [y, m] = dateStr.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

// GST and regular invoices use separate number series, so the GST series stays unbroken
export function numberPrefix(settings, issueDate, type) {
  const rawPrefix = type === 'regular' ? (settings.regular_invoice_prefix || 'INV') : (settings.invoice_prefix || 'OXIV');
  return `${rawPrefix.replace(/[^A-Za-z0-9-]/g, '')}/${financialYear(issueDate)}/`;
}

/**
 * Create an invoice with its line items in one atomic batch. The next number in the
 * series is worked out inside the INSERT itself, so two invoices raised at the same
 * moment cannot get the same number.
 */
async function createInvoice(db, { clientId, placementId, issueDate, items, notes, type = 'gst' }, userId) {
  const client = await mustGet(db, 'SELECT * FROM clients WHERE id = ?', clientId);
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'Add at least one line item');
  if (items.length > 50) throw new HttpError(400, 'An invoice can have at most 50 line items');
  const lines = items.map((it) => clean(it, {
    description: { type: 'string', required: true, max: 500, label: 'Item description' },
    sac: { type: 'string', max: 10, default: '998512' },
    amount: { type: 'number', required: true, min: 0, label: 'Item amount' },
  }));
  const s = await getSettings(db);
  const rate = type === 'regular' ? 0 : Number(s.gst_rate || 0);
  const subtotal = round2(lines.reduce((a, l) => a + l.amount, 0));
  // Same state as Oxiv => CGST + SGST; different state => IGST
  const intra = !client.state || !s.company_state || client.state === s.company_state;
  const half = round2((subtotal * rate) / 200);
  const cgst = intra ? half : 0;
  const sgst = intra ? half : 0;
  const igst = intra ? 0 : round2((subtotal * rate) / 100);
  const total = round2(subtotal + cgst + sgst + igst);
  const issue = issueDate || today();
  const prefix = numberPrefix(s, issue, type);
  const fields = {
    type, client_id: clientId, placement_id: placementId ?? null, issue_date: issue,
    due_date: addDays(issue, client.payment_terms_days ?? 30), subtotal, cgst, sgst, igst, total, status: 'draft', notes: notes ?? null,
  };
  const cols = Object.keys(fields);
  const invoice = lastId('invoices');
  const [res] = await batch(db, [
    stmt(`INSERT INTO invoices (number, ${cols.join(', ')})
      SELECT ?1 || printf('%04d', COALESCE(MAX(CAST(substr(number, length(?1) + 1) AS INTEGER)), 0) + 1), ${cols.map((_, i) => `?${i + 2}`).join(', ')}
      FROM invoices WHERE substr(number, 1, length(?1)) = ?1`, prefix, ...cols.map((k) => fields[k])),
    stmt(`INSERT INTO invoice_items (invoice_id, description, sac, amount)
      SELECT ${invoice.sql}, json_extract(value, '$.description'), json_extract(value, '$.sac'), json_extract(value, '$.amount')
      FROM json_each(?)`, JSON.stringify(lines)),
    auditStmt(userId, 'create', 'invoice', invoice, { type, total }),
  ]);
  return res.lastId;
}

export default function financeRoutes(r) {
  r.get('/invoices', A.requirePerm('invoices:read'), (c) => {
    const where = [];
    const params = [];
    if (c.query.status === 'overdue') { where.push("i.status = 'sent' AND i.due_date < ?"); params.push(today()); }
    else if (c.query.status) { where.push('i.status = ?'); params.push(String(c.query.status)); }
    if (c.query.client_id) { where.push('i.client_id = ?'); params.push(intParam(c.query.client_id)); }
    if (c.query.type) { where.push('i.type = ?'); params.push(String(c.query.type)); }
    return c.db.all(`
      SELECT i.*, c.name AS client_name, CAST(julianday(?) - julianday(i.due_date) AS INTEGER) AS days_overdue
      FROM invoices i JOIN clients c ON c.id = i.client_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY i.issue_date DESC, i.id DESC LIMIT 1000`, today(), ...params);
  });

  r.get('/invoices/:id', A.requirePerm('invoices:read'), async (c) => {
    const { db } = c;
    const id = intParam(c.params.id);
    const inv = await mustGet(db, 'SELECT * FROM invoices WHERE id = ?', id);
    inv.items = await db.all('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id', id);
    inv.client = await db.get('SELECT id, name, address, city, state, gstin FROM clients WHERE id = ?', inv.client_id);
    inv.company = await getSettings(db);
    return inv;
  });

  r.post('/invoices', A.requirePerm('invoices:write'), async (c) => {
    const b = clean(c.body, {
      client_id: { type: 'int', required: true, label: 'Client' },
      type: { type: 'enum', values: ['gst', 'regular'], default: 'gst', label: 'Invoice type' },
      issue_date: { type: 'date', label: 'Invoice date' },
      notes: { type: 'text', max: 2000 },
    });
    const id = await createInvoice(c.db, { clientId: b.client_id, type: b.type, issueDate: b.issue_date, items: c.body.items, notes: b.notes }, c.user.id);
    c.status = 201;
    return { id };
  });

  // Raise the placement-fee invoice for a joined candidate
  r.post('/placements/:id/invoice', A.requirePerm('invoices:write'), async (c) => {
    const { db } = c;
    const pid = intParam(c.params.id);
    const p = await mustGet(db, `SELECT p.*, c.name AS candidate_name, j.title AS job_title, j.client_id
      FROM placements p JOIN applications a ON a.id = p.application_id JOIN candidates c ON c.id = a.candidate_id
      JOIN jobs j ON j.id = a.job_id WHERE p.id = ?`, pid);
    if (p.status !== 'joined') throw new HttpError(400, 'Invoices can only be raised after the candidate has joined');
    if (await db.get("SELECT 1 FROM invoices WHERE placement_id = ? AND status != 'cancelled'", pid)) {
      throw new HttpError(409, 'An invoice already exists for this placement');
    }
    if (!(p.fee_amount > 0)) throw new HttpError(400, 'Set the placement fee before invoicing');
    const opts = clean(c.body, {
      type: { type: 'enum', values: ['gst', 'regular'], default: 'gst', label: 'Invoice type' },
      issue_date: { type: 'date', label: 'Invoice date' },
    });
    const ctc = new Intl.NumberFormat('en-IN').format(p.annual_ctc);
    const id = await createInvoice(db, {
      clientId: p.client_id, placementId: pid, issueDate: opts.issue_date, type: opts.type,
      items: [{ description: `Recruitment service fee – ${p.candidate_name}, ${p.job_title} (joined ${p.joining_date}; annual CTC ₹${ctc})`, amount: p.fee_amount }],
    }, c.user.id);
    c.status = 201;
    return { id };
  });

  r.patch('/invoices/:id', A.requirePerm('invoices:write'), async (c) => {
    const id = intParam(c.params.id);
    const inv = await mustGet(c.db, 'SELECT * FROM invoices WHERE id = ?', id);
    const data = clean(c.body, {
      status: { type: 'enum', values: ['draft', 'sent', 'paid', 'cancelled'] },
      paid_on: { type: 'date', label: 'Payment date' },
      notes: { type: 'text', max: 2000 },
    }, { partial: true });
    if (inv.status === 'cancelled') throw new HttpError(400, 'Cancelled invoices cannot be changed');
    if (inv.status === 'paid' && data.status && data.status !== 'paid' && c.user.role !== 'admin') {
      throw new HttpError(403, 'Only an admin can reopen a paid invoice');
    }
    if (data.status === 'paid' && !data.paid_on) data.paid_on = today();
    if (data.status && data.status !== 'paid') data.paid_on = null;
    await batch(c.db, [updateStmt('invoices', id, data), auditStmt(c.user.id, 'update', 'invoice', id, data)]);
    return { ok: true };
  });
}
