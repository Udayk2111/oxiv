'use strict';
// Candidates, jobs, pipeline (applications), interviews, placements, daily call logs
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const A = require('../auth');
const C = require('../constants');
const { tx, getSettings } = require('../db');
const {
  HttpError, clean, audit, insert, update, mustGet, intParam, normPhone, parseCsv, toCsv, today, addDays, round2,
} = require('../util');

const candidateSpec = {
  name: { type: 'string', required: true, label: 'Name' },
  phone: { type: 'phone', required: true, label: 'Phone' },
  email: { type: 'email', label: 'Email' },
  specialty: { type: 'string', label: 'Specialty' },
  qualification: { type: 'string', label: 'Qualification' },
  experience_years: { type: 'number', min: 0, maxValue: 60, label: 'Experience (years)' },
  current_location: { type: 'string' },
  preferred_locations: { type: 'string', max: 500 },
  council_reg_no: { type: 'string', max: 60, label: 'Council registration no.' },
  council_reg_valid_till: { type: 'date', label: 'Registration valid till' },
  current_ctc: { type: 'number', min: 0, label: 'Current CTC' },
  expected_ctc: { type: 'number', min: 0, label: 'Expected CTC' },
  notice_days: { type: 'int', min: 0, maxValue: 365, label: 'Notice period (days)' },
  source: { type: 'string' },
  status: { type: 'enum', values: ['active', 'placed', 'inactive', 'blacklisted'], default: 'active' },
  consent: { type: 'bool', default: 0 },
  notes: { type: 'text' },
  owner_id: { type: 'int' },
};

const jobSpec = {
  client_id: { type: 'int', required: true, label: 'Client' },
  deal_id: { type: 'int' },
  title: { type: 'string', required: true, label: 'Job title' },
  category: { type: 'enum', values: C.JOB_CATEGORIES, label: 'Category' },
  specialty: { type: 'string' },
  qualification: { type: 'string', max: 300 },
  experience_min: { type: 'number', min: 0, maxValue: 60 },
  experience_max: { type: 'number', min: 0, maxValue: 60 },
  location: { type: 'string' },
  salary_min: { type: 'number', min: 0 },
  salary_max: { type: 'number', min: 0 },
  openings: { type: 'int', min: 1, maxValue: 1000, default: 1, label: 'Openings' },
  shift: { type: 'string' },
  engagement_model: { type: 'enum', values: ['permanent', 'contract'], default: 'permanent' },
  urgent: { type: 'bool', default: 0 },
  status: { type: 'enum', values: C.JOB_STATUSES, default: 'open' },
  is_public: { type: 'bool', default: 1 },
  description: { type: 'text' },
};

const interviewSpec = {
  scheduled_at: { type: 'datetime', required: true, label: 'Date & time' },
  round: { type: 'string', max: 100 },
  mode: { type: 'enum', values: ['in_person', 'video', 'phone'], default: 'in_person' },
  location: { type: 'string', max: 300 },
  status: { type: 'enum', values: ['scheduled', 'completed', 'no_show', 'cancelled'], default: 'scheduled' },
  outcome: { type: 'enum', values: ['selected', 'rejected', 'on_hold'] },
  feedback: { type: 'text', max: 3000 },
};

const RESUME_TYPES = { '.pdf': 'application/pdf', '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };

module.exports = function recruitmentRoutes(db, config) {
  const r = express.Router();
  const uploadDir = path.join(config.dataDir, 'resumes');
  fs.mkdirSync(uploadDir, { recursive: true });

  // ---------------- Candidates ----------------
  r.get('/candidates', A.requirePerm('candidates:read'), (req, res) => {
    const where = [];
    const params = [];
    const q = String(req.query.q || '').trim();
    if (q) {
      where.push(`(c.name LIKE ? OR c.phone LIKE ? OR c.email LIKE ? OR c.qualification LIKE ? OR c.specialty LIKE ?
        OR c.council_reg_no LIKE ? OR c.notes LIKE ?)`);
      const like = `%${q}%`;
      const phoneLike = `%${normPhone(q) || q}%`;
      params.push(like, phoneLike, like, like, like, like, like);
    }
    for (const f of ['specialty', 'status', 'source']) {
      if (req.query[f]) { where.push(`c.${f} = ?`); params.push(String(req.query[f])); }
    }
    if (req.query.location) { where.push('(c.current_location LIKE ? OR c.preferred_locations LIKE ?)'); params.push(`%${req.query.location}%`, `%${req.query.location}%`); }
    if (req.query.exp_min) { where.push('c.experience_years >= ?'); params.push(Number(req.query.exp_min)); }
    if (req.query.exp_max) { where.push('c.experience_years <= ?'); params.push(Number(req.query.exp_max)); }
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const total = db.prepare(`SELECT COUNT(*) AS n FROM candidates c ${whereSql}`).get(...params).n;
    const rows = db.prepare(`
      SELECT c.id, c.name, c.phone, c.email, c.specialty, c.qualification, c.experience_years, c.current_location,
        c.expected_ctc, c.notice_days, c.status, c.source, c.council_reg_no, c.council_reg_valid_till,
        c.resume_name IS NOT NULL AS has_resume, c.updated_at, u.name AS owner_name,
        (SELECT COUNT(*) FROM applications a WHERE a.candidate_id = c.id AND a.stage IN ('sourced','screened','submitted','interview','selected','offered')) AS active_apps
      FROM candidates c LEFT JOIN users u ON u.id = c.owner_id ${whereSql}
      ORDER BY c.updated_at DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
    res.json({ total, rows });
  });

  r.get('/candidates/specialties', A.requirePerm('candidates:read'), (_req, res) => {
    res.json(db.prepare(`SELECT specialty, COUNT(*) AS n FROM candidates WHERE specialty IS NOT NULL AND specialty != ''
      GROUP BY specialty ORDER BY n DESC LIMIT 200`).all());
  });

  r.get('/candidates/export.csv', A.requirePerm('candidates:write'), (req, res) => {
    const cols = ['id', 'name', 'phone', 'email', 'specialty', 'qualification', 'experience_years', 'current_location',
      'preferred_locations', 'council_reg_no', 'council_reg_valid_till', 'current_ctc', 'expected_ctc', 'notice_days',
      'source', 'status', 'created_at'];
    const rows = db.prepare(`SELECT ${cols.join(', ')} FROM candidates ORDER BY id`).all();
    audit(db, req.user.id, 'export', 'candidate', null, { count: rows.length });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="oxiv-candidates-${today()}.csv"`);
    res.send('﻿' + toCsv(rows, cols));
  });

  // Bulk import from CSV text (e.g. exported from the old Google Sheet)
  r.post('/candidates/import', A.requirePerm('candidates:write'), (req, res) => {
    const rows = parseCsv(req.body?.csv || '');
    if (rows.length < 2) throw new HttpError(400, 'CSV needs a header row and at least one data row');
    const header = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
    const alias = { full_name: 'name', candidate_name: 'name', mobile: 'phone', phone_number: 'phone', contact: 'phone',
      email_id: 'email', experience: 'experience_years', exp: 'experience_years', location: 'current_location',
      city: 'current_location', councilreg: 'council_reg_no', council_reg: 'council_reg_no', registration_no: 'council_reg_no',
      bio: 'notes', remarks: 'notes', role: 'specialty' };
    const keys = header.map((h) => alias[h] || h);
    if (!keys.includes('name') || !keys.includes('phone')) throw new HttpError(400, 'CSV must have "name" and "phone" columns');
    const result = { created: 0, updated: 0, skipped: 0, errors: [] };
    tx(db, () => {
      rows.slice(1).forEach((cells, idx) => {
        const obj = {};
        keys.forEach((k, i) => {
          if (k in candidateSpec && cells[i] != null && cells[i].trim() !== '') obj[k] = cells[i].trim();
        });
        if (obj.experience_years) obj.experience_years = parseFloat(obj.experience_years) || null;
        try {
          const data = clean({ source: 'Import', ...obj }, candidateSpec, { partial: true });
          if (!data.name || !data.phone) throw new HttpError(400, 'name and phone are required');
          const existing = db.prepare('SELECT id FROM candidates WHERE phone = ?').get(data.phone);
          if (existing) {
            if (req.body?.update_existing) {
              delete data.source;
              update(db, 'candidates', existing.id, data, { touch: true });
              result.updated++;
            } else result.skipped++;
          } else {
            insert(db, 'candidates', { ...data, owner_id: req.user.id });
            result.created++;
          }
        } catch (e) {
          if (result.errors.length < 50) result.errors.push(`Row ${idx + 2}: ${e.message}`);
          result.skipped++;
        }
      });
      audit(db, req.user.id, 'import', 'candidate', null, { created: result.created, updated: result.updated });
    });
    res.json(result);
  });

  r.get('/candidates/:id', A.requirePerm('candidates:read'), (req, res) => {
    const id = intParam(req.params.id);
    const c = mustGet(db, `SELECT c.*, u.name AS owner_name FROM candidates c LEFT JOIN users u ON u.id = c.owner_id WHERE c.id = ?`, id);
    delete c.resume_file;
    c.applications = db.prepare(`
      SELECT a.id, a.stage, a.updated_at, a.rejection_reason, j.id AS job_id, j.title AS job_title, cl.name AS client_name, u.name AS recruiter_name
      FROM applications a JOIN jobs j ON j.id = a.job_id JOIN clients cl ON cl.id = j.client_id
      LEFT JOIN users u ON u.id = a.recruiter_id WHERE a.candidate_id = ? ORDER BY a.updated_at DESC`).all(id);
    res.json(c);
  });

  r.post('/candidates', A.requirePerm('candidates:write'), (req, res) => {
    const data = clean(req.body, candidateSpec);
    const dupe = db.prepare('SELECT id, name FROM candidates WHERE phone = ?').get(data.phone);
    if (dupe) {
      return res.status(409).json({ error: `A candidate with this phone already exists: ${dupe.name}`, existing_id: dupe.id });
    }
    if (data.owner_id == null) data.owner_id = req.user.id;
    const id = insert(db, 'candidates', data);
    audit(db, req.user.id, 'create', 'candidate', id, { name: data.name });
    const emailDupe = data.email ? db.prepare('SELECT id, name FROM candidates WHERE email = ? AND id != ?').get(data.email, id) : null;
    res.status(201).json({ id, warning: emailDupe ? `Another candidate (${emailDupe.name}) has the same email` : undefined });
  });

  r.patch('/candidates/:id', A.requirePerm('candidates:write'), (req, res) => {
    const id = intParam(req.params.id);
    mustGet(db, 'SELECT id FROM candidates WHERE id = ?', id);
    const data = clean(req.body, candidateSpec, { partial: true });
    if (data.phone) {
      const dupe = db.prepare('SELECT id, name FROM candidates WHERE phone = ? AND id != ?').get(data.phone, id);
      if (dupe) throw new HttpError(409, `Another candidate (${dupe.name}) already has this phone number`);
    }
    update(db, 'candidates', id, data, { touch: true });
    audit(db, req.user.id, 'update', 'candidate', id, Object.keys(data));
    res.json({ ok: true });
  });

  // Data-protection erasure (DPDP): admin only, removes the record and resume file
  r.delete('/candidates/:id', A.requirePerm('settings:write'), (req, res) => {
    const id = intParam(req.params.id);
    const c = mustGet(db, 'SELECT id, resume_file FROM candidates WHERE id = ?', id);
    tx(db, () => {
      db.prepare("DELETE FROM activities WHERE entity_type = 'candidate' AND entity_id = ?").run(id);
      db.prepare('DELETE FROM candidates WHERE id = ?').run(id);
      audit(db, req.user.id, 'delete', 'candidate', id);
    });
    if (c.resume_file) fs.rmSync(path.join(uploadDir, c.resume_file), { force: true });
    res.json({ ok: true });
  });

  r.put('/candidates/:id/resume', A.requirePerm('candidates:write'),
    express.raw({ type: () => true, limit: '8mb' }), (req, res) => {
      const id = intParam(req.params.id);
      const c = mustGet(db, 'SELECT id, resume_file FROM candidates WHERE id = ?', id);
      const original = path.basename(decodeURIComponent(String(req.headers['x-filename'] || 'resume.pdf'))).slice(0, 150);
      const ext = path.extname(original).toLowerCase();
      if (!RESUME_TYPES[ext]) throw new HttpError(400, 'Resume must be a PDF, DOC or DOCX file');
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'Empty file');
      const stored = `${id}-${crypto.randomBytes(8).toString('hex')}${ext}`;
      fs.writeFileSync(path.join(uploadDir, stored), req.body);
      if (c.resume_file) fs.rmSync(path.join(uploadDir, c.resume_file), { force: true });
      db.prepare("UPDATE candidates SET resume_file = ?, resume_name = ?, updated_at = datetime('now') WHERE id = ?").run(stored, original, id);
      audit(db, req.user.id, 'upload_resume', 'candidate', id);
      res.json({ ok: true, resume_name: original });
    });

  r.get('/candidates/:id/resume', A.requirePerm('candidates:read'), (req, res) => {
    const c = mustGet(db, 'SELECT resume_file, resume_name FROM candidates WHERE id = ?', intParam(req.params.id));
    if (!c.resume_file) throw new HttpError(404, 'No resume uploaded');
    const ext = path.extname(c.resume_file);
    res.setHeader('Content-Type', RESUME_TYPES[ext] || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${ext === '.pdf' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(c.resume_name)}"`);
    res.sendFile(path.join(uploadDir, c.resume_file));
  });

  // ---------------- Jobs ----------------
  r.get('/jobs', A.requirePerm('jobs:read'), (req, res) => {
    const where = [];
    const params = [];
    if (req.query.status) { where.push('j.status = ?'); params.push(String(req.query.status)); }
    if (req.query.client_id) { where.push('j.client_id = ?'); params.push(intParam(req.query.client_id)); }
    if (req.query.mine === '1') { where.push('EXISTS (SELECT 1 FROM job_assignees ja WHERE ja.job_id = j.id AND ja.user_id = ?)'); params.push(req.user.id); }
    if (req.query.q) {
      where.push('(j.title LIKE ? OR j.specialty LIKE ? OR j.location LIKE ? OR cl.name LIKE ?)');
      const q = `%${req.query.q}%`;
      params.push(q, q, q, q);
    }
    res.json(db.prepare(`
      SELECT j.*, cl.name AS client_name,
        (SELECT GROUP_CONCAT(u.name, ', ') FROM job_assignees ja JOIN users u ON u.id = ja.user_id WHERE ja.job_id = j.id) AS assignees,
        (SELECT COUNT(*) FROM applications a WHERE a.job_id = j.id) AS applicants,
        (SELECT COUNT(*) FROM applications a WHERE a.job_id = j.id AND a.stage IN ('submitted','interview','selected','offered','joined')) AS submitted,
        (SELECT COUNT(*) FROM applications a WHERE a.job_id = j.id AND a.stage = 'joined') AS joined
      FROM jobs j JOIN clients cl ON cl.id = j.client_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY CASE j.status WHEN 'open' THEN 0 WHEN 'on_hold' THEN 1 ELSE 2 END, j.urgent DESC, j.created_at DESC
      LIMIT 500`).all(...params));
  });

  r.get('/jobs/:id', A.requirePerm('jobs:read'), (req, res) => {
    const id = intParam(req.params.id);
    const job = mustGet(db, `SELECT j.*, cl.name AS client_name, cl.fee_percent, cl.fixed_fee FROM jobs j
      JOIN clients cl ON cl.id = j.client_id WHERE j.id = ?`, id);
    job.assignees = db.prepare('SELECT u.id, u.name FROM job_assignees ja JOIN users u ON u.id = ja.user_id WHERE ja.job_id = ?').all(id);
    job.applications = A.can(req.user.role, 'pipeline:read') ? db.prepare(`
      SELECT a.*, c.name AS candidate_name, c.phone, c.experience_years, c.qualification, c.current_location, c.expected_ctc,
        c.notice_days, u.name AS recruiter_name,
        (SELECT MIN(scheduled_at) FROM interviews i WHERE i.application_id = a.id AND i.status = 'scheduled') AS next_interview
      FROM applications a JOIN candidates c ON c.id = a.candidate_id LEFT JOIN users u ON u.id = a.recruiter_id
      WHERE a.job_id = ? ORDER BY a.updated_at DESC`).all(id) : [];
    res.json(job);
  });

  function setAssignees(jobId, ids) {
    if (!Array.isArray(ids)) return;
    db.prepare('DELETE FROM job_assignees WHERE job_id = ?').run(jobId);
    const ins = db.prepare('INSERT OR IGNORE INTO job_assignees (job_id, user_id) VALUES (?, ?)');
    for (const uid of ids) {
      const n = intParam(uid);
      if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(n)) throw new HttpError(400, 'Unknown recruiter');
      ins.run(jobId, n);
    }
  }

  r.post('/jobs', A.requirePerm('jobs:write'), (req, res) => {
    const data = clean(req.body, jobSpec);
    mustGet(db, 'SELECT id FROM clients WHERE id = ?', data.client_id);
    const id = tx(db, () => {
      const id = insert(db, 'jobs', { ...data, created_by: req.user.id });
      setAssignees(id, req.body.assignee_ids);
      audit(db, req.user.id, 'create', 'job', id, { title: data.title });
      return id;
    });
    res.status(201).json({ id });
  });

  r.patch('/jobs/:id', A.requirePerm('jobs:write'), (req, res) => {
    const id = intParam(req.params.id);
    mustGet(db, 'SELECT id FROM jobs WHERE id = ?', id);
    const data = clean(req.body, jobSpec, { partial: true });
    if (data.client_id) mustGet(db, 'SELECT id FROM clients WHERE id = ?', data.client_id);
    tx(db, () => {
      update(db, 'jobs', id, data);
      setAssignees(id, req.body.assignee_ids);
      audit(db, req.user.id, 'update', 'job', id, data);
    });
    res.json({ ok: true });
  });

  // ---------------- Pipeline ----------------
  r.get('/applications', A.requirePerm('pipeline:read'), (req, res) => {
    const where = [];
    const params = [];
    if (req.query.mine === '1') { where.push('a.recruiter_id = ?'); params.push(req.user.id); }
    if (req.query.stage) { where.push('a.stage = ?'); params.push(String(req.query.stage)); }
    if (req.query.open === '1') {
      where.push(`a.stage IN (${C.OPEN_APP_STAGES.map(() => '?').join(',')})`);
      params.push(...C.OPEN_APP_STAGES);
    }
    res.json(db.prepare(`
      SELECT a.*, c.name AS candidate_name, c.phone, j.title AS job_title, cl.name AS client_name, u.name AS recruiter_name
      FROM applications a JOIN candidates c ON c.id = a.candidate_id JOIN jobs j ON j.id = a.job_id
      JOIN clients cl ON cl.id = j.client_id LEFT JOIN users u ON u.id = a.recruiter_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.updated_at DESC LIMIT 500`).all(...params));
  });

  r.get('/applications/:id', A.requirePerm('pipeline:read'), (req, res) => {
    const id = intParam(req.params.id);
    const app = mustGet(db, `
      SELECT a.*, c.name AS candidate_name, c.phone, c.email, j.title AS job_title, j.client_id, j.engagement_model, cl.name AS client_name
      FROM applications a JOIN candidates c ON c.id = a.candidate_id JOIN jobs j ON j.id = a.job_id
      JOIN clients cl ON cl.id = j.client_id WHERE a.id = ?`, id);
    app.history = db.prepare(`SELECT h.*, u.name AS user_name FROM stage_history h LEFT JOIN users u ON u.id = h.user_id
      WHERE application_id = ? ORDER BY h.id`).all(id);
    app.interviews = db.prepare('SELECT * FROM interviews WHERE application_id = ? ORDER BY scheduled_at').all(id);
    app.placement = db.prepare('SELECT * FROM placements WHERE application_id = ?').get(id) || null;
    res.json(app);
  });

  r.post('/applications', A.requirePerm('pipeline:write'), (req, res) => {
    const data = clean(req.body, {
      job_id: { type: 'int', required: true, label: 'Job' },
      candidate_id: { type: 'int', required: true, label: 'Candidate' },
      stage: { type: 'enum', values: C.APP_STAGES, default: 'sourced' },
      note: { type: 'text', max: 1000 },
    });
    const job = mustGet(db, 'SELECT id, status FROM jobs WHERE id = ?', data.job_id);
    if (job.status !== 'open') throw new HttpError(400, 'This job is not open');
    const cand = mustGet(db, 'SELECT id, status FROM candidates WHERE id = ?', data.candidate_id);
    if (cand.status === 'blacklisted') throw new HttpError(400, 'This candidate is blacklisted');
    if (['offered', 'joined'].includes(data.stage)) throw new HttpError(400, 'Add the candidate first, then move them to offer/joined');
    if (db.prepare('SELECT 1 FROM applications WHERE job_id = ? AND candidate_id = ?').get(data.job_id, data.candidate_id)) {
      throw new HttpError(409, 'This candidate is already in the pipeline for this job');
    }
    const id = tx(db, () => {
      const id = insert(db, 'applications', { job_id: data.job_id, candidate_id: data.candidate_id, stage: data.stage, recruiter_id: req.user.id });
      insert(db, 'stage_history', { application_id: id, from_stage: null, to_stage: data.stage, user_id: req.user.id, note: data.note ?? null });
      db.prepare("UPDATE candidates SET updated_at = datetime('now') WHERE id = ?").run(data.candidate_id);
      return id;
    });
    res.status(201).json({ id });
  });

  function computeFee(clientId, annualCtc) {
    const cl = db.prepare('SELECT fee_percent, fixed_fee FROM clients WHERE id = ?').get(clientId);
    if (cl?.fixed_fee) return cl.fixed_fee;
    const pct = cl?.fee_percent ?? Number(getSettings(db).default_fee_percent || 0);
    return round2((annualCtc * pct) / 100);
  }

  r.patch('/applications/:id', A.requirePerm('pipeline:write'), (req, res) => {
    const id = intParam(req.params.id);
    const app = mustGet(db, `SELECT a.*, j.client_id, j.openings, j.id AS jid FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.id = ?`, id);
    const data = clean(req.body, {
      stage: { type: 'enum', values: C.APP_STAGES, label: 'Stage' },
      note: { type: 'text', max: 1000 },
      rejection_reason: { type: 'string', max: 300 },
      recruiter_id: { type: 'int' },
      annual_ctc: { type: 'number', min: 1, label: 'Annual CTC' },
      joining_date: { type: 'date', label: 'Joining date' },
      fee_amount: { type: 'number', min: 0, label: 'Fee amount' },
    }, { partial: true });

    const result = tx(db, () => {
      if (data.recruiter_id) {
        mustGet(db, 'SELECT id FROM users WHERE id = ?', data.recruiter_id);
        update(db, 'applications', id, { recruiter_id: data.recruiter_id }, { touch: true });
      }
      if (!data.stage || data.stage === app.stage) return { stage: app.stage };

      const to = data.stage;
      let placement = db.prepare('SELECT * FROM placements WHERE application_id = ?').get(id);

      if (to === 'offered' || to === 'joined') {
        const ctc = data.annual_ctc ?? placement?.annual_ctc;
        if (!ctc) throw new HttpError(400, 'Annual CTC is required to record an offer');
        const fee = data.fee_amount ?? (placement && !data.annual_ctc ? placement.fee_amount : computeFee(app.client_id, ctc));
        const joining = data.joining_date ?? placement?.joining_date ?? null;
        if (to === 'joined' && !joining) throw new HttpError(400, 'Joining date is required');
        const g = db.prepare('SELECT guarantee_days FROM clients WHERE id = ?').get(app.client_id);
        const pdata = {
          annual_ctc: ctc, fee_amount: fee, joining_date: joining,
          guarantee_until: joining ? addDays(joining, g?.guarantee_days ?? 90) : null,
          status: to === 'joined' ? 'joined' : 'offered',
        };
        if (placement) update(db, 'placements', placement.id, pdata);
        else insert(db, 'placements', { ...pdata, application_id: id });
        if (to === 'joined') {
          db.prepare("UPDATE candidates SET status = 'placed', updated_at = datetime('now') WHERE id = ?").run(app.candidate_id);
          const joined = db.prepare("SELECT COUNT(*) AS n FROM applications WHERE job_id = ? AND (stage = 'joined' OR id = ?)").get(app.jid, id).n;
          if (joined >= app.openings) db.prepare("UPDATE jobs SET status = 'filled' WHERE id = ? AND status = 'open'").run(app.jid);
        }
      } else if (placement && ['rejected', 'dropped'].includes(to)) {
        update(db, 'placements', placement.id, { status: 'dropped' });
        if (placement.status === 'joined') {
          db.prepare("UPDATE candidates SET status = 'active' WHERE id = ? AND status = 'placed'").run(app.candidate_id);
          db.prepare("UPDATE jobs SET status = 'open' WHERE id = ? AND status = 'filled'").run(app.jid);
        }
      }

      update(db, 'applications', id, { stage: to, rejection_reason: ['rejected', 'dropped'].includes(to) ? (data.rejection_reason ?? null) : null }, { touch: true });
      insert(db, 'stage_history', { application_id: id, from_stage: app.stage, to_stage: to, user_id: req.user.id, note: data.note ?? data.rejection_reason ?? null });
      db.prepare("UPDATE candidates SET updated_at = datetime('now') WHERE id = ?").run(app.candidate_id);
      audit(db, req.user.id, 'stage', 'application', id, { from: app.stage, to });
      return { stage: to };
    });
    res.json({ ok: true, ...result });
  });

  r.delete('/applications/:id', A.requirePerm('pipeline:write'), (req, res) => {
    const id = intParam(req.params.id);
    const app = mustGet(db, 'SELECT * FROM applications WHERE id = ?', id);
    if (db.prepare('SELECT 1 FROM placements WHERE application_id = ?').get(id)) {
      throw new HttpError(400, 'This candidate has an offer/placement recorded. Move them to Dropped instead.');
    }
    db.prepare('DELETE FROM applications WHERE id = ?').run(id);
    audit(db, req.user.id, 'delete', 'application', id, { job_id: app.job_id, candidate_id: app.candidate_id });
    res.json({ ok: true });
  });

  // ---------------- Interviews ----------------
  r.get('/interviews', A.requirePerm('pipeline:read'), (req, res) => {
    const from = req.query.from ? clean({ d: req.query.from }, { d: { type: 'date' } }).d : today();
    const to = req.query.to ? clean({ d: req.query.to }, { d: { type: 'date' } }).d : addDays(from, 14);
    const params = [from, addDays(to, 1)];
    let extra = '';
    if (req.query.status) { extra += ' AND i.status = ?'; params.push(String(req.query.status)); }
    if (req.query.mine === '1') { extra += ' AND a.recruiter_id = ?'; params.push(req.user.id); }
    res.json(db.prepare(`
      SELECT i.*, a.stage, a.candidate_id, a.job_id, c.name AS candidate_name, c.phone, j.title AS job_title,
        cl.name AS client_name, u.name AS recruiter_name
      FROM interviews i JOIN applications a ON a.id = i.application_id JOIN candidates c ON c.id = a.candidate_id
      JOIN jobs j ON j.id = a.job_id JOIN clients cl ON cl.id = j.client_id LEFT JOIN users u ON u.id = a.recruiter_id
      WHERE i.scheduled_at >= ? AND i.scheduled_at < ? ${extra} ORDER BY i.scheduled_at`).all(...params));
  });

  r.post('/interviews', A.requirePerm('pipeline:write'), (req, res) => {
    const applicationId = intParam(req.body?.application_id);
    const app = mustGet(db, 'SELECT * FROM applications WHERE id = ?', applicationId);
    if (['rejected', 'dropped', 'joined'].includes(app.stage)) throw new HttpError(400, `Candidate is already ${app.stage}`);
    const data = clean(req.body, interviewSpec);
    const id = tx(db, () => {
      const id = insert(db, 'interviews', { ...data, application_id: applicationId, created_by: req.user.id });
      const before = C.APP_STAGES.indexOf(app.stage) < C.APP_STAGES.indexOf('interview');
      if (before) {
        update(db, 'applications', applicationId, { stage: 'interview' }, { touch: true });
        insert(db, 'stage_history', { application_id: applicationId, from_stage: app.stage, to_stage: 'interview', user_id: req.user.id,
          note: `Interview scheduled for ${data.scheduled_at.replace('T', ' ').slice(0, 16)}` });
      }
      audit(db, req.user.id, 'create', 'interview', id, { application_id: applicationId });
      return id;
    });
    res.status(201).json({ id });
  });

  r.patch('/interviews/:id', A.requirePerm('pipeline:write'), (req, res) => {
    const id = intParam(req.params.id);
    const iv = mustGet(db, 'SELECT i.*, a.stage FROM interviews i JOIN applications a ON a.id = i.application_id WHERE i.id = ?', id);
    const data = clean(req.body, interviewSpec, { partial: true });
    if (data.outcome && !data.status) data.status = 'completed';
    tx(db, () => {
      update(db, 'interviews', id, data);
      // Interview outcome moves the pipeline forward
      const target = data.outcome === 'selected' ? 'selected' : data.outcome === 'rejected' ? 'rejected' : null;
      if (target && iv.stage === 'interview') {
        update(db, 'applications', iv.application_id, { stage: target, rejection_reason: target === 'rejected' ? 'Rejected after interview' : null }, { touch: true });
        insert(db, 'stage_history', { application_id: iv.application_id, from_stage: 'interview', to_stage: target, user_id: req.user.id, note: data.feedback ?? null });
      }
      audit(db, req.user.id, 'update', 'interview', id, data);
    });
    res.json({ ok: true });
  });

  // ---------------- Placements ----------------
  r.get('/placements', A.requirePerm('pipeline:read'), (req, res) => {
    const params = [];
    let where = '';
    if (req.query.status) { where = 'WHERE p.status = ?'; params.push(String(req.query.status)); }
    res.json(db.prepare(`
      SELECT p.*, a.candidate_id, a.job_id, c.name AS candidate_name, j.title AS job_title, j.client_id, j.engagement_model,
        cl.name AS client_name, u.name AS recruiter_name,
        (SELECT id FROM invoices i WHERE i.placement_id = p.id AND i.status != 'cancelled' LIMIT 1) AS invoice_id,
        (SELECT number FROM invoices i WHERE i.placement_id = p.id AND i.status != 'cancelled' LIMIT 1) AS invoice_number
      FROM placements p JOIN applications a ON a.id = p.application_id JOIN candidates c ON c.id = a.candidate_id
      JOIN jobs j ON j.id = a.job_id JOIN clients cl ON cl.id = j.client_id LEFT JOIN users u ON u.id = a.recruiter_id
      ${where} ORDER BY COALESCE(p.joining_date, p.created_at) DESC LIMIT 500`).all(...params));
  });

  r.patch('/placements/:id', A.requirePerm('pipeline:write'), (req, res) => {
    const id = intParam(req.params.id);
    const p = mustGet(db, 'SELECT * FROM placements WHERE id = ?', id);
    const data = clean(req.body, {
      annual_ctc: { type: 'number', min: 1 },
      fee_amount: { type: 'number', min: 0 },
      joining_date: { type: 'date' },
      notes: { type: 'text', max: 2000 },
    }, { partial: true });
    if (data.joining_date) {
      const g = db.prepare('SELECT cl.guarantee_days FROM applications a JOIN jobs j ON j.id = a.job_id JOIN clients cl ON cl.id = j.client_id WHERE a.id = ?').get(p.application_id);
      data.guarantee_until = addDays(data.joining_date, g?.guarantee_days ?? 90);
    }
    update(db, 'placements', id, data);
    audit(db, req.user.id, 'update', 'placement', id, data);
    res.json({ ok: true });
  });

  // ---------------- Daily call logs ----------------
  r.put('/calls', A.requirePerm('calls:write'), (req, res) => {
    const data = clean(req.body, {
      log_date: { type: 'date', default: today() },
      calls_made: { type: 'int', min: 0, maxValue: 2000, default: 0 },
      connected: { type: 'int', min: 0, maxValue: 2000, default: 0 },
      interested: { type: 'int', min: 0, maxValue: 2000, default: 0 },
      notes: { type: 'text', max: 2000 },
    });
    if (data.log_date > today() || data.log_date < addDays(today(), -7)) throw new HttpError(400, 'You can only log calls for the last 7 days');
    if (data.connected > data.calls_made || data.interested > data.connected) {
      throw new HttpError(400, 'Connected cannot exceed calls made, and interested cannot exceed connected');
    }
    db.prepare(`INSERT INTO call_logs (user_id, log_date, calls_made, connected, interested, notes) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, log_date) DO UPDATE SET calls_made = excluded.calls_made, connected = excluded.connected,
      interested = excluded.interested, notes = excluded.notes, updated_at = datetime('now')`)
      .run(req.user.id, data.log_date, data.calls_made, data.connected, data.interested, data.notes ?? null);
    res.json({ ok: true });
  });

  // Team daily productivity (admin sees everyone; others see themselves)
  r.get('/calls', A.requireUser, (req, res) => {
    const date = req.query.date ? clean({ d: req.query.date }, { d: { type: 'date' } }).d : today();
    const all = req.user.role === 'admin';
    const rows = db.prepare(`
      SELECT u.id AS user_id, u.name, u.role, cl.calls_made, cl.connected, cl.interested, cl.notes,
        (SELECT COUNT(*) FROM stage_history h WHERE h.user_id = u.id AND h.to_stage = 'submitted' AND date(h.created_at, '+330 minutes') = ?) AS submissions,
        (SELECT COUNT(*) FROM interviews i WHERE i.created_by = u.id AND date(i.created_at, '+330 minutes') = ?) AS interviews_scheduled,
        (SELECT COUNT(*) FROM candidates c WHERE c.owner_id = u.id AND date(c.created_at, '+330 minutes') = ?) AS candidates_added
      FROM users u LEFT JOIN call_logs cl ON cl.user_id = u.id AND cl.log_date = ?
      WHERE u.active = 1 AND ${all ? "u.role IN ('recruiter','admin')" : 'u.id = ?'}
      ORDER BY u.name`).all(date, date, date, date, ...(all ? [] : [req.user.id]));
    res.json({ date, rows });
  });

  return r;
};
