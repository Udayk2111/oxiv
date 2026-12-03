'use strict';
// GST invoices and payment tracking
const express = require('express');
const A = require('../auth');
const { tx, getSettings } = require('../db');
const { HttpError, clean, audit, insert, update, mustGet, intParam, today, addDays, round2 } = require('../util');

function financialYear(dateStr) {
  const [y, m] = dateStr.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

module.exports = function financeRoutes(db) {
  const r = express.Router();

  // GST and regular invoices use separate number series, so the GST series stays unbroken
  function nextNumber(issueDate, type) {
    const s = getSettings(db);
    const raw = type === 'regular' ? (s.regular_invoice_prefix || 'INV') : (s.invoice_prefix || 'OXIV');
    const prefix = `${raw.replace(/[^A-Za-z0-9-]/g, '')}/${financialYear(issueDate)}/`;
    const last = db.prepare('SELECT number FROM invoices WHERE number LIKE ? ORDER BY id DESC LIMIT 1').get(`${prefix}%`);
    const seq = last ? Number(last.number.slice(prefix.length)) + 1 : 1;
    return prefix + String(seq).padStart(4, '0');
  }

  function createInvoice({ clientId, placementId, issueDate, items, notes, type = 'gst' }, userId) {
    const client = mustGet(db, 'SELECT * FROM clients WHERE id = ?', clientId);
    if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'Add at least one line item');
    const lines = items.map((it) => clean(it, {
      description: { type: 'string', required: true, max: 500, label: 'Item description' },
      sac: { type: 'string', max: 10, default: '998512' },
      amount: { type: 'number', required: true, min: 0, label: 'Item amount' },
    }));
    const s = getSettings(db);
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
    return tx(db, () => {
      const id = insert(db, 'invoices', {
        number: nextNumber(issue, type), type, client_id: clientId, placement_id: placementId ?? null, issue_date: issue,
        due_date: addDays(issue, client.payment_terms_days ?? 30), subtotal, cgst, sgst, igst, total, status: 'draft', notes: notes ?? null,
      });
      for (const l of lines) insert(db, 'invoice_items', { ...l, invoice_id: id });
      audit(db, userId, 'create', 'invoice', id, { type, total });
      return id;
    });
  }

  r.get('/invoices', A.requirePerm('invoices:read'), (req, res) => {
    const where = [];
    const params = [];
    if (req.query.status === 'overdue') { where.push("i.status = 'sent' AND i.due_date < ?"); params.push(today()); }
    else if (req.query.status) { where.push('i.status = ?'); params.push(String(req.query.status)); }
    if (req.query.client_id) { where.push('i.client_id = ?'); params.push(intParam(req.query.client_id)); }
    if (req.query.type) { where.push('i.type = ?'); params.push(String(req.query.type)); }
    const rows = db.prepare(`
      SELECT i.*, c.name AS client_name, CAST(julianday(?) - julianday(i.due_date) AS INTEGER) AS days_overdue
      FROM invoices i JOIN clients c ON c.id = i.client_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY i.issue_date DESC, i.id DESC LIMIT 1000`).all(today(), ...params);
    res.json(rows);
  });

  r.get('/invoices/:id', A.requirePerm('invoices:read'), (req, res) => {
    const id = intParam(req.params.id);
    const inv = mustGet(db, 'SELECT * FROM invoices WHERE id = ?', id);
    inv.items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id').all(id);
    inv.client = db.prepare('SELECT id, name, address, city, state, gstin FROM clients WHERE id = ?').get(inv.client_id);
    inv.company = getSettings(db);
    res.json(inv);
  });

  r.post('/invoices', A.requirePerm('invoices:write'), (req, res) => {
    const b = clean(req.body, {
      client_id: { type: 'int', required: true, label: 'Client' },
      type: { type: 'enum', values: ['gst', 'regular'], default: 'gst', label: 'Invoice type' },
      issue_date: { type: 'date', label: 'Invoice date' },
      notes: { type: 'text', max: 2000 },
    });
    const id = createInvoice({ clientId: b.client_id, type: b.type, issueDate: b.issue_date, items: req.body.items, notes: b.notes }, req.user.id);
    res.status(201).json({ id });
  });

  // Raise the placement-fee invoice for a joined candidate
  r.post('/placements/:id/invoice', A.requirePerm('invoices:write'), (req, res) => {
    const pid = intParam(req.params.id);
    const p = mustGet(db, `SELECT p.*, c.name AS candidate_name, j.title AS job_title, j.client_id
      FROM placements p JOIN applications a ON a.id = p.application_id JOIN candidates c ON c.id = a.candidate_id
      JOIN jobs j ON j.id = a.job_id WHERE p.id = ?`, pid);
    if (p.status !== 'joined') throw new HttpError(400, 'Invoices can only be raised after the candidate has joined');
    if (db.prepare("SELECT 1 FROM invoices WHERE placement_id = ? AND status != 'cancelled'").get(pid)) {
      throw new HttpError(409, 'An invoice already exists for this placement');
    }
    if (!(p.fee_amount > 0)) throw new HttpError(400, 'Set the placement fee before invoicing');
    const opts = clean(req.body, {
      type: { type: 'enum', values: ['gst', 'regular'], default: 'gst', label: 'Invoice type' },
      issue_date: { type: 'date', label: 'Invoice date' },
    });
    const ctc = new Intl.NumberFormat('en-IN').format(p.annual_ctc);
    const id = createInvoice({
      clientId: p.client_id, placementId: pid, issueDate: opts.issue_date, type: opts.type,
      items: [{ description: `Recruitment service fee – ${p.candidate_name}, ${p.job_title} (joined ${p.joining_date}; annual CTC ₹${ctc})`, amount: p.fee_amount }],
    }, req.user.id);
    res.status(201).json({ id });
  });

  r.patch('/invoices/:id', A.requirePerm('invoices:write'), (req, res) => {
    const id = intParam(req.params.id);
    const inv = mustGet(db, 'SELECT * FROM invoices WHERE id = ?', id);
    const data = clean(req.body, {
      status: { type: 'enum', values: ['draft', 'sent', 'paid', 'cancelled'] },
      paid_on: { type: 'date', label: 'Payment date' },
      notes: { type: 'text', max: 2000 },
    }, { partial: true });
    if (inv.status === 'cancelled') throw new HttpError(400, 'Cancelled invoices cannot be changed');
    if (inv.status === 'paid' && data.status && data.status !== 'paid' && req.user.role !== 'admin') {
      throw new HttpError(403, 'Only an admin can reopen a paid invoice');
    }
    if (data.status === 'paid' && !data.paid_on) data.paid_on = today();
    if (data.status && data.status !== 'paid') data.paid_on = null;
    update(db, 'invoices', id, data);
    audit(db, req.user.id, 'update', 'invoice', id, data);
    res.json({ ok: true });
  });

  return r;
};

module.exports.financialYear = financialYear;
