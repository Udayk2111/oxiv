// Candidates, jobs, pipeline (applications), interviews, placements, daily call logs
import * as A from '../auth.js';
import * as C from '../constants.js';
import { getSettings } from '../setup.js';
import {
  HttpError, clean, audit, auditStmt, insert, insertStmt, update, updateStmt, mustGet, intParam, normPhone,
  parseCsv, toCsv, today, addDays, round2, batch, stmt, lastId, randomHex,
} from '../util.js';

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


const IMPORT_MAX_ROWS = 500;
const IMPORT_ALIAS = { full_name: 'name', candidate_name: 'name', mobile: 'phone', phone_number: 'phone', contact: 'phone',
  email_id: 'email', experience: 'experience_years', exp: 'experience_years', location: 'current_location',
  city: 'current_location', councilreg: 'council_reg_no', council_reg: 'council_reg_no', registration_no: 'council_reg_no',
  bio: 'notes', remarks: 'notes', role: 'specialty' };
// Columns an import may set (owner and status are set by the app)
const IMPORT_COLS = Object.keys(candidateSpec).filter((k) => !['owner_id', 'status', 'consent'].includes(k));

const fileExt = (name) => (String(name).match(/\.[^.]+$/)?.[0] || '').toLowerCase();

async function computeFee(db, clientId, annualCtc) {
  const cl = await db.get('SELECT fee_percent, fixed_fee FROM clients WHERE id = ?', clientId);
  if (cl?.fixed_fee) return cl.fixed_fee;
  const pct = cl?.fee_percent ?? Number((await getSettings(db)).default_fee_percent || 0);
  return round2((annualCtc * pct) / 100);
}

/** Validate recruiter ids and return the statements that replace a job's assignees. */
async function assigneeStatements(db, jobId, ids) {
  if (!Array.isArray(ids)) return [];
  const list = [...new Set(ids.map(intParam))];
  if (list.length > 50) throw new HttpError(400, 'Too many recruiters');
  if (list.length) {
    const found = await db.get('SELECT COUNT(*) AS n FROM users WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(list));
    if (found.n !== list.length) throw new HttpError(400, 'Unknown recruiter');
  }
  const job = typeof jobId === 'number' ? stmt('?', jobId) : { sql: jobId.sql, params: [] };
  return [
    stmt(`DELETE FROM job_assignees WHERE job_id = ${job.sql}`, ...job.params),
    list.length ? stmt(`INSERT OR IGNORE INTO job_assignees (job_id, user_id) SELECT ${job.sql}, value FROM json_each(?)`,
      ...job.params, JSON.stringify(list)) : null,
  ];
}

export default function recruitmentRoutes(r) {
  // ---------------- Candidates ----------------
  r.get('/candidates', A.requirePerm('candidates:read'), async (c) => {
    const where = [];
    const params = [];
    const q = String(c.query.q || '').trim();
    if (q) {
      where.push(`(c.name LIKE ? OR c.phone LIKE ? OR c.email LIKE ? OR c.qualification LIKE ? OR c.specialty LIKE ?
        OR c.council_reg_no LIKE ? OR c.notes LIKE ?)`);
      const like = `%${q}%`;
      const phoneLike = `%${normPhone(q) || q}%`;
      params.push(like, phoneLike, like, like, like, like, like);
    }
    for (const f of ['specialty', 'status', 'source']) {
      if (c.query[f]) { where.push(`c.${f} = ?`); params.push(String(c.query[f])); }
    }
    if (c.query.location) { where.push('(c.current_location LIKE ? OR c.preferred_locations LIKE ?)'); params.push(`%${c.query.location}%`, `%${c.query.location}%`); }
    if (c.query.exp_min) { where.push('c.experience_years >= ?'); params.push(Number(c.query.exp_min)); }
    if (c.query.exp_max) { where.push('c.experience_years <= ?'); params.push(Number(c.query.exp_max)); }
    const limit = Math.min(Number(c.query.limit) || 50, 200);
    const offset = Math.max(Number(c.query.offset) || 0, 0);
    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const total = (await c.db.get(`SELECT COUNT(*) AS n FROM candidates c ${whereSql}`, ...params)).n;
    const rows = await c.db.all(`
      SELECT c.id, c.name, c.phone, c.email, c.specialty, c.qualification, c.experience_years, c.current_location,
        c.expected_ctc, c.notice_days, c.status, c.source, c.council_reg_no, c.council_reg_valid_till,
        c.resume_name IS NOT NULL AS has_resume, c.updated_at, u.name AS owner_name,
        (SELECT COUNT(*) FROM applications a WHERE a.candidate_id = c.id AND a.stage IN ('sourced','screened','submitted','interview','selected','offered')) AS active_apps
      FROM candidates c LEFT JOIN users u ON u.id = c.owner_id ${whereSql}
      ORDER BY c.updated_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
    return { total, rows };
  });

  r.get('/candidates/specialties', A.requirePerm('candidates:read'), (c) => c.db.all(`SELECT specialty, COUNT(*) AS n FROM candidates
    WHERE specialty IS NOT NULL AND specialty != '' GROUP BY specialty ORDER BY n DESC LIMIT 200`));

  r.get('/candidates/export.csv', A.requirePerm('candidates:write'), async (c) => {
    const cols = ['id', 'name', 'phone', 'email', 'specialty', 'qualification', 'experience_years', 'current_location',
      'preferred_locations', 'council_reg_no', 'council_reg_valid_till', 'current_ctc', 'expected_ctc', 'notice_days',
      'source', 'status', 'created_at'];
    const rows = await c.db.all(`SELECT ${cols.join(', ')} FROM candidates ORDER BY id`);
    await audit(c.db, c.user.id, 'export', 'candidate', null, { count: rows.length });
    c.headers.set('Content-Type', 'text/csv; charset=utf-8');
    c.headers.set('Content-Disposition', `attachment; filename="oxiv-candidates-${today()}.csv"`);
    return new Response('﻿' + toCsv(rows, cols), { headers: c.headers });
  });

  // Bulk import (e.g. from the old Google Sheet). Accepts { rows: [[header...], [cells...], ...] }
  // or { csv: "text" }. The web app sends large files in parts of a few hundred rows.
  r.post('/candidates/import', A.requirePerm('candidates:write'), async (c) => {
    const { db } = c;
    const rows = Array.isArray(c.body?.rows) ? c.body.rows : parseCsv(c.body?.csv || '');
    if (rows.length < 2) throw new HttpError(400, 'CSV needs a header row and at least one data row');
    if (rows.length > IMPORT_MAX_ROWS + 1) throw new HttpError(400, `Send at most ${IMPORT_MAX_ROWS} rows at a time`);
    const header = rows[0].map((h) => String(h).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
    const keys = header.map((h) => IMPORT_ALIAS[h] || h);
    if (!keys.includes('name') || !keys.includes('phone')) throw new HttpError(400, 'CSV must have "name" and "phone" columns');
    const firstRow = Number(c.body?.first_row) || 2; // row number of the first data row, for messages
    const result = { created: 0, updated: 0, skipped: 0, errors: [] };
    const good = [];
    const seen = new Set();
    rows.slice(1).forEach((cells, idx) => {
      const obj = {};
      keys.forEach((k, i) => {
        const v = Array.isArray(cells) && cells[i] != null ? String(cells[i]).trim() : '';
        if (IMPORT_COLS.includes(k) && v !== '') obj[k] = v;
      });
      if (obj.experience_years) obj.experience_years = parseFloat(obj.experience_years) || null;
      try {
        const data = clean({ source: 'Import', ...obj }, candidateSpec, { partial: true });
        if (!data.name || !data.phone) throw new HttpError(400, 'name and phone are required');
        if (seen.has(data.phone)) throw new HttpError(400, 'same phone as an earlier row');
        seen.add(data.phone);
        good.push(data);
      } catch (e) {
        if (result.errors.length < 50) result.errors.push(`Row ${idx + firstRow}: ${e.message}`);
        result.skipped++;
      }
    });
    const existing = new Map((await db.all('SELECT id, phone FROM candidates WHERE phone IN (SELECT value FROM json_each(?))',
      JSON.stringify(good.map((d) => d.phone)))).map((x) => [x.phone, x.id]));
    const toInsert = [];
    const toUpdate = [];
    for (const d of good) {
      const id = existing.get(d.phone);
      if (id == null) toInsert.push({ ...d, owner_id: c.user.id });
      else if (c.body?.update_existing) { delete d.source; toUpdate.push({ ...d, id }); }
      else result.skipped++;
    }
    // One statement each for all new rows and all updated rows, using JSON so any number of rows fits
    const col = (k) => `json_extract(j.value, '$.${k}')`;
    const insertCols = [...IMPORT_COLS, 'owner_id'];
    await batch(db, [
      toInsert.length ? stmt(`INSERT INTO candidates (${insertCols.join(', ')})
        SELECT ${insertCols.map(col).join(', ')} FROM json_each(?) j`, JSON.stringify(toInsert)) : null,
      toUpdate.length ? stmt(`UPDATE candidates SET ${IMPORT_COLS.map((k) =>
        `${k} = CASE WHEN json_type(j.value, '$.${k}') IS NULL THEN candidates.${k} ELSE ${col(k)} END`).join(', ')},
        updated_at = datetime('now')
        FROM json_each(?) j WHERE candidates.id = ${col('id')}`, JSON.stringify(toUpdate)) : null,
      auditStmt(c.user.id, 'import', 'candidate', null, { created: toInsert.length, updated: toUpdate.length }),
    ]);
    result.created = toInsert.length;
    result.updated = toUpdate.length;
    return result;
  });

  r.get('/candidates/:id', A.requirePerm('candidates:read'), async (c) => {
    const id = intParam(c.params.id);
    const cand = await mustGet(c.db, 'SELECT c.*, u.name AS owner_name FROM candidates c LEFT JOIN users u ON u.id = c.owner_id WHERE c.id = ?', id);
    delete cand.resume_file;
    cand.applications = await c.db.all(`
      SELECT a.id, a.stage, a.updated_at, a.rejection_reason, j.id AS job_id, j.title AS job_title, cl.name AS client_name, u.name AS recruiter_name
      FROM applications a JOIN jobs j ON j.id = a.job_id JOIN clients cl ON cl.id = j.client_id
      LEFT JOIN users u ON u.id = a.recruiter_id WHERE a.candidate_id = ? ORDER BY a.updated_at DESC`, id);
    return cand;
  });

  r.post('/candidates', A.requirePerm('candidates:write'), async (c) => {
    const { db } = c;
    const data = clean(c.body, candidateSpec);
    const dupe = await db.get('SELECT id, name FROM candidates WHERE phone = ?', data.phone);
    if (dupe) throw new HttpError(409, `A candidate with this phone already exists: ${dupe.name}`, { existing_id: dupe.id });
    if (data.owner_id == null) data.owner_id = c.user.id;
    const [res] = await batch(db, [insertStmt('candidates', data), auditStmt(c.user.id, 'create', 'candidate', lastId('candidates'), { name: data.name })]);
    const id = res.lastId;
    const emailDupe = data.email ? await db.get('SELECT id, name FROM candidates WHERE email = ? AND id != ?', data.email, id) : null;
    c.status = 201;
    return { id, warning: emailDupe ? `Another candidate (${emailDupe.name}) has the same email` : undefined };
  });

  r.patch('/candidates/:id', A.requirePerm('candidates:write'), async (c) => {
    const { db } = c;
    const id = intParam(c.params.id);
    await mustGet(db, 'SELECT id FROM candidates WHERE id = ?', id);
    const data = clean(c.body, candidateSpec, { partial: true });
    if (data.phone) {
      const dupe = await db.get('SELECT id, name FROM candidates WHERE phone = ? AND id != ?', data.phone, id);
      if (dupe) throw new HttpError(409, `Another candidate (${dupe.name}) already has this phone number`);
    }
    await batch(db, [updateStmt('candidates', id, data, { touch: true }), auditStmt(c.user.id, 'update', 'candidate', id, Object.keys(data))]);
    return { ok: true };
  });

  // Data-protection erasure (DPDP): admin only, removes the record and resume file
  r.delete('/candidates/:id', A.requirePerm('settings:write'), async (c) => {
    const id = intParam(c.params.id);
    const cand = await mustGet(c.db, 'SELECT id, resume_file FROM candidates WHERE id = ?', id);
    await batch(c.db, [
      stmt("DELETE FROM activities WHERE entity_type = 'candidate' AND entity_id = ?", id),
      stmt('DELETE FROM candidates WHERE id = ?', id),
      auditStmt(c.user.id, 'delete', 'candidate', id),
    ]);
    if (cand.resume_file) await c.files.delete(cand.resume_file);
    return { ok: true };
  });

  r.put('/candidates/:id/resume', A.requirePerm('candidates:write'), async (c) => {
    const { db } = c;
    const id = intParam(c.params.id);
    const cand = await mustGet(db, 'SELECT id, resume_file FROM candidates WHERE id = ?', id);
    let original;
    try {
      original = decodeURIComponent(String(c.request.headers.get('X-Filename') || 'resume.pdf'));
    } catch {
      throw new HttpError(400, 'Invalid file name');
    }
    original = original.split(/[\\/]/).pop().slice(0, 150);
    const ext = fileExt(original);
    if (!RESUME_TYPES[ext]) throw new HttpError(400, 'Resume must be a PDF, DOC or DOCX file');
    const bytes = new Uint8Array(c.raw || new ArrayBuffer(0));
    if (!bytes.length) throw new HttpError(400, 'Empty file');
    const stored = `${id}-${randomHex(8)}${ext}`;
    await c.files.put(stored, bytes);
    await batch(db, [
      stmt("UPDATE candidates SET resume_file = ?, resume_name = ?, updated_at = datetime('now') WHERE id = ?", stored, original, id),
      auditStmt(c.user.id, 'upload_resume', 'candidate', id),
    ]);
    if (cand.resume_file) await c.files.delete(cand.resume_file);
    return { ok: true, resume_name: original };
  });

  r.get('/candidates/:id/resume', A.requirePerm('candidates:read'), async (c) => {
    const cand = await mustGet(c.db, 'SELECT resume_file, resume_name FROM candidates WHERE id = ?', intParam(c.params.id));
    if (!cand.resume_file) throw new HttpError(404, 'No resume uploaded');
    const bytes = await c.files.get(cand.resume_file);
    if (!bytes) throw new HttpError(404, 'The resume file is missing');
    const ext = fileExt(cand.resume_file);
    c.headers.set('Content-Type', RESUME_TYPES[ext] || 'application/octet-stream');
    c.headers.set('Content-Disposition', `${ext === '.pdf' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(cand.resume_name)}"`);
    return new Response(bytes, { headers: c.headers });
  });

  // ---------------- Jobs ----------------
  r.get('/jobs', A.requirePerm('jobs:read'), (c) => {
    const where = [];
    const params = [];
    if (c.query.status) { where.push('j.status = ?'); params.push(String(c.query.status)); }
    if (c.query.client_id) { where.push('j.client_id = ?'); params.push(intParam(c.query.client_id)); }
    if (c.query.mine === '1') { where.push('EXISTS (SELECT 1 FROM job_assignees ja WHERE ja.job_id = j.id AND ja.user_id = ?)'); params.push(c.user.id); }
    if (c.query.q) {
      where.push('(j.title LIKE ? OR j.specialty LIKE ? OR j.location LIKE ? OR cl.name LIKE ?)');
      const q = `%${c.query.q}%`;
      params.push(q, q, q, q);
    }
    return c.db.all(`
      SELECT j.*, cl.name AS client_name,
        (SELECT GROUP_CONCAT(u.name, ', ') FROM job_assignees ja JOIN users u ON u.id = ja.user_id WHERE ja.job_id = j.id) AS assignees,
        (SELECT COUNT(*) FROM applications a WHERE a.job_id = j.id) AS applicants,
        (SELECT COUNT(*) FROM applications a WHERE a.job_id = j.id AND a.stage IN ('submitted','interview','selected','offered','joined')) AS submitted,
        (SELECT COUNT(*) FROM applications a WHERE a.job_id = j.id AND a.stage = 'joined') AS joined
      FROM jobs j JOIN clients cl ON cl.id = j.client_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY CASE j.status WHEN 'open' THEN 0 WHEN 'on_hold' THEN 1 ELSE 2 END, j.urgent DESC, j.created_at DESC
      LIMIT 500`, ...params);
  });

  r.get('/jobs/:id', A.requirePerm('jobs:read'), async (c) => {
    const { db } = c;
    const id = intParam(c.params.id);
    const job = await mustGet(db, `SELECT j.*, cl.name AS client_name, cl.fee_percent, cl.fixed_fee FROM jobs j
      JOIN clients cl ON cl.id = j.client_id WHERE j.id = ?`, id);
    job.assignees = await db.all('SELECT u.id, u.name FROM job_assignees ja JOIN users u ON u.id = ja.user_id WHERE ja.job_id = ?', id);
    job.applications = A.can(c.user.role, 'pipeline:read') ? await db.all(`
      SELECT a.*, c.name AS candidate_name, c.phone, c.experience_years, c.qualification, c.current_location, c.expected_ctc,
        c.notice_days, u.name AS recruiter_name,
        (SELECT MIN(scheduled_at) FROM interviews i WHERE i.application_id = a.id AND i.status = 'scheduled') AS next_interview
      FROM applications a JOIN candidates c ON c.id = a.candidate_id LEFT JOIN users u ON u.id = a.recruiter_id
      WHERE a.job_id = ? ORDER BY a.updated_at DESC`, id) : [];
    return job;
  });

  r.post('/jobs', A.requirePerm('jobs:write'), async (c) => {
    const { db } = c;
    const data = clean(c.body, jobSpec);
    await mustGet(db, 'SELECT id FROM clients WHERE id = ?', data.client_id);
    const [res] = await batch(db, [
      insertStmt('jobs', { ...data, created_by: c.user.id }),
      ...(await assigneeStatements(db, lastId('jobs'), c.body.assignee_ids)),
      auditStmt(c.user.id, 'create', 'job', lastId('jobs'), { title: data.title }),
    ]);
    c.status = 201;
    return { id: res.lastId };
  });

  r.patch('/jobs/:id', A.requirePerm('jobs:write'), async (c) => {
    const { db } = c;
    const id = intParam(c.params.id);
    await mustGet(db, 'SELECT id FROM jobs WHERE id = ?', id);
    const data = clean(c.body, jobSpec, { partial: true });
    if (data.client_id) await mustGet(db, 'SELECT id FROM clients WHERE id = ?', data.client_id);
    await batch(db, [
      updateStmt('jobs', id, data),
      ...(await assigneeStatements(db, id, c.body.assignee_ids)),
      auditStmt(c.user.id, 'update', 'job', id, data),
    ]);
    return { ok: true };
  });

  // ---------------- Pipeline ----------------
  r.get('/applications', A.requirePerm('pipeline:read'), (c) => {
    const where = [];
    const params = [];
    if (c.query.mine === '1') { where.push('a.recruiter_id = ?'); params.push(c.user.id); }
    if (c.query.stage) { where.push('a.stage = ?'); params.push(String(c.query.stage)); }
    if (c.query.open === '1') {
      where.push(`a.stage IN (${C.OPEN_APP_STAGES.map(() => '?').join(',')})`);
      params.push(...C.OPEN_APP_STAGES);
    }
    return c.db.all(`
      SELECT a.*, c.name AS candidate_name, c.phone, j.title AS job_title, cl.name AS client_name, u.name AS recruiter_name
      FROM applications a JOIN candidates c ON c.id = a.candidate_id JOIN jobs j ON j.id = a.job_id
      JOIN clients cl ON cl.id = j.client_id LEFT JOIN users u ON u.id = a.recruiter_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.updated_at DESC LIMIT 500`, ...params);
  });

  r.get('/applications/:id', A.requirePerm('pipeline:read'), async (c) => {
    const { db } = c;
    const id = intParam(c.params.id);
    const app = await mustGet(db, `
      SELECT a.*, c.name AS candidate_name, c.phone, c.email, j.title AS job_title, j.client_id, j.engagement_model, cl.name AS client_name
      FROM applications a JOIN candidates c ON c.id = a.candidate_id JOIN jobs j ON j.id = a.job_id
      JOIN clients cl ON cl.id = j.client_id WHERE a.id = ?`, id);
    app.history = await db.all(`SELECT h.*, u.name AS user_name FROM stage_history h LEFT JOIN users u ON u.id = h.user_id
      WHERE application_id = ? ORDER BY h.id`, id);
    app.interviews = await db.all('SELECT * FROM interviews WHERE application_id = ? ORDER BY scheduled_at', id);
    app.placement = (await db.get('SELECT * FROM placements WHERE application_id = ?', id)) || null;
    return app;
  });

  r.post('/applications', A.requirePerm('pipeline:write'), async (c) => {
    const { db } = c;
    const data = clean(c.body, {
      job_id: { type: 'int', required: true, label: 'Job' },
      candidate_id: { type: 'int', required: true, label: 'Candidate' },
      stage: { type: 'enum', values: C.APP_STAGES, default: 'sourced' },
      note: { type: 'text', max: 1000 },
    });
    const job = await mustGet(db, 'SELECT id, status FROM jobs WHERE id = ?', data.job_id);
    if (job.status !== 'open') throw new HttpError(400, 'This job is not open');
    const cand = await mustGet(db, 'SELECT id, status FROM candidates WHERE id = ?', data.candidate_id);
    if (cand.status === 'blacklisted') throw new HttpError(400, 'This candidate is blacklisted');
    if (['offered', 'joined'].includes(data.stage)) throw new HttpError(400, 'Add the candidate first, then move them to offer/joined');
    if (await db.get('SELECT 1 FROM applications WHERE job_id = ? AND candidate_id = ?', data.job_id, data.candidate_id)) {
      throw new HttpError(409, 'This candidate is already in the pipeline for this job');
    }
    const [res] = await batch(db, [
      insertStmt('applications', { job_id: data.job_id, candidate_id: data.candidate_id, stage: data.stage, recruiter_id: c.user.id }),
      insertStmt('stage_history', { application_id: lastId('applications'), from_stage: null, to_stage: data.stage, user_id: c.user.id, note: data.note ?? null }),
      stmt("UPDATE candidates SET updated_at = datetime('now') WHERE id = ?", data.candidate_id),
    ]);
    c.status = 201;
    return { id: res.lastId };
  });

  r.patch('/applications/:id', A.requirePerm('pipeline:write'), async (c) => {
    const { db } = c;
    const id = intParam(c.params.id);
    const app = await mustGet(db, 'SELECT a.*, j.client_id, j.openings, j.id AS jid FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.id = ?', id);
    const data = clean(c.body, {
      stage: { type: 'enum', values: C.APP_STAGES, label: 'Stage' },
      note: { type: 'text', max: 1000 },
      rejection_reason: { type: 'string', max: 300 },
      recruiter_id: { type: 'int' },
      annual_ctc: { type: 'number', min: 1, label: 'Annual CTC' },
      joining_date: { type: 'date', label: 'Joining date' },
      fee_amount: { type: 'number', min: 0, label: 'Fee amount' },
    }, { partial: true });

    const list = [];
    if (data.recruiter_id) {
      await mustGet(db, 'SELECT id FROM users WHERE id = ?', data.recruiter_id);
      list.push(updateStmt('applications', id, { recruiter_id: data.recruiter_id }, { touch: true }));
    }
    const to = data.stage;
    if (!to || to === app.stage) {
      await batch(db, list);
      return { ok: true, stage: app.stage };
    }

    const placement = await db.get('SELECT * FROM placements WHERE application_id = ?', id);
    if (to === 'offered' || to === 'joined') {
      const ctc = data.annual_ctc ?? placement?.annual_ctc;
      if (!ctc) throw new HttpError(400, 'Annual CTC is required to record an offer');
      const fee = data.fee_amount ?? (placement && !data.annual_ctc ? placement.fee_amount : await computeFee(db, app.client_id, ctc));
      const joining = data.joining_date ?? placement?.joining_date ?? null;
      if (to === 'joined' && !joining) throw new HttpError(400, 'Joining date is required');
      const g = await db.get('SELECT guarantee_days FROM clients WHERE id = ?', app.client_id);
      const pdata = {
        annual_ctc: ctc, fee_amount: fee, joining_date: joining,
        guarantee_until: joining ? addDays(joining, g?.guarantee_days ?? 90) : null,
        status: to === 'joined' ? 'joined' : 'offered',
      };
      list.push(placement ? updateStmt('placements', placement.id, pdata) : insertStmt('placements', { ...pdata, application_id: id }));
      if (to === 'joined') {
        list.push(stmt("UPDATE candidates SET status = 'placed', updated_at = datetime('now') WHERE id = ?", app.candidate_id));
      }
    } else if (placement && ['rejected', 'dropped'].includes(to)) {
      list.push(updateStmt('placements', placement.id, { status: 'dropped' }));
      if (placement.status === 'joined') {
        list.push(stmt("UPDATE candidates SET status = 'active' WHERE id = ? AND status = 'placed'", app.candidate_id));
        list.push(stmt("UPDATE jobs SET status = 'open' WHERE id = ? AND status = 'filled'", app.jid));
      }
    }
    list.push(
      updateStmt('applications', id, { stage: to, rejection_reason: ['rejected', 'dropped'].includes(to) ? (data.rejection_reason ?? null) : null }, { touch: true }),
      insertStmt('stage_history', { application_id: id, from_stage: app.stage, to_stage: to, user_id: c.user.id, note: data.note ?? data.rejection_reason ?? null }),
      stmt("UPDATE candidates SET updated_at = datetime('now') WHERE id = ?", app.candidate_id),
      auditStmt(c.user.id, 'stage', 'application', id, { from: app.stage, to }),
    );
    // Mark the job filled once enough candidates have joined (counted after this change)
    if (to === 'joined') {
      list.push(stmt(`UPDATE jobs SET status = 'filled' WHERE id = ?1 AND status = 'open'
        AND (SELECT COUNT(*) FROM applications WHERE job_id = ?1 AND stage = 'joined') >= openings`, app.jid));
    }
    await batch(db, list);
    return { ok: true, stage: to };
  });

  r.delete('/applications/:id', A.requirePerm('pipeline:write'), async (c) => {
    const id = intParam(c.params.id);
    const app = await mustGet(c.db, 'SELECT * FROM applications WHERE id = ?', id);
    if (await c.db.get('SELECT 1 FROM placements WHERE application_id = ?', id)) {
      throw new HttpError(400, 'This candidate has an offer/placement recorded. Move them to Dropped instead.');
    }
    await batch(c.db, [
      stmt('DELETE FROM applications WHERE id = ?', id),
      auditStmt(c.user.id, 'delete', 'application', id, { job_id: app.job_id, candidate_id: app.candidate_id }),
    ]);
    return { ok: true };
  });

  // ---------------- Interviews ----------------
  r.get('/interviews', A.requirePerm('pipeline:read'), (c) => {
    const from = c.query.from ? clean({ d: c.query.from }, { d: { type: 'date' } }).d : today();
    const to = c.query.to ? clean({ d: c.query.to }, { d: { type: 'date' } }).d : addDays(from, 14);
    const params = [from, addDays(to, 1)];
    let extra = '';
    if (c.query.status) { extra += ' AND i.status = ?'; params.push(String(c.query.status)); }
    if (c.query.mine === '1') { extra += ' AND a.recruiter_id = ?'; params.push(c.user.id); }
    return c.db.all(`
      SELECT i.*, a.stage, a.candidate_id, a.job_id, c.name AS candidate_name, c.phone, j.title AS job_title,
        cl.name AS client_name, u.name AS recruiter_name
      FROM interviews i JOIN applications a ON a.id = i.application_id JOIN candidates c ON c.id = a.candidate_id
      JOIN jobs j ON j.id = a.job_id JOIN clients cl ON cl.id = j.client_id LEFT JOIN users u ON u.id = a.recruiter_id
      WHERE i.scheduled_at >= ? AND i.scheduled_at < ? ${extra} ORDER BY i.scheduled_at`, ...params);
  });

  r.post('/interviews', A.requirePerm('pipeline:write'), async (c) => {
    const { db } = c;
    const applicationId = intParam(c.body?.application_id);
    const app = await mustGet(db, 'SELECT * FROM applications WHERE id = ?', applicationId);
    if (['rejected', 'dropped', 'joined'].includes(app.stage)) throw new HttpError(400, `Candidate is already ${app.stage}`);
    const data = clean(c.body, interviewSpec);
    const before = C.APP_STAGES.indexOf(app.stage) < C.APP_STAGES.indexOf('interview');
    const [res] = await batch(db, [
      insertStmt('interviews', { ...data, application_id: applicationId, created_by: c.user.id }),
      auditStmt(c.user.id, 'create', 'interview', lastId('interviews'), { application_id: applicationId }),
      before ? updateStmt('applications', applicationId, { stage: 'interview' }, { touch: true }) : null,
      before ? insertStmt('stage_history', { application_id: applicationId, from_stage: app.stage, to_stage: 'interview', user_id: c.user.id,
        note: `Interview scheduled for ${data.scheduled_at.replace('T', ' ').slice(0, 16)}` }) : null,
    ]);
    c.status = 201;
    return { id: res.lastId };
  });

  r.patch('/interviews/:id', A.requirePerm('pipeline:write'), async (c) => {
    const id = intParam(c.params.id);
    const iv = await mustGet(c.db, 'SELECT i.*, a.stage FROM interviews i JOIN applications a ON a.id = i.application_id WHERE i.id = ?', id);
    const data = clean(c.body, interviewSpec, { partial: true });
    if (data.outcome && !data.status) data.status = 'completed';
    // Interview outcome moves the pipeline forward
    const target = data.outcome === 'selected' ? 'selected' : data.outcome === 'rejected' ? 'rejected' : null;
    const move = target && iv.stage === 'interview';
    await batch(c.db, [
      updateStmt('interviews', id, data),
      move ? updateStmt('applications', iv.application_id, { stage: target, rejection_reason: target === 'rejected' ? 'Rejected after interview' : null }, { touch: true }) : null,
      move ? insertStmt('stage_history', { application_id: iv.application_id, from_stage: 'interview', to_stage: target, user_id: c.user.id, note: data.feedback ?? null }) : null,
      auditStmt(c.user.id, 'update', 'interview', id, data),
    ]);
    return { ok: true };
  });

  // ---------------- Placements ----------------
  r.get('/placements', A.requirePerm('pipeline:read'), (c) => {
    const params = [];
    let where = '';
    if (c.query.status) { where = 'WHERE p.status = ?'; params.push(String(c.query.status)); }
    return c.db.all(`
      SELECT p.*, a.candidate_id, a.job_id, c.name AS candidate_name, j.title AS job_title, j.client_id, j.engagement_model,
        cl.name AS client_name, u.name AS recruiter_name,
        (SELECT id FROM invoices i WHERE i.placement_id = p.id AND i.status != 'cancelled' LIMIT 1) AS invoice_id,
        (SELECT number FROM invoices i WHERE i.placement_id = p.id AND i.status != 'cancelled' LIMIT 1) AS invoice_number
      FROM placements p JOIN applications a ON a.id = p.application_id JOIN candidates c ON c.id = a.candidate_id
      JOIN jobs j ON j.id = a.job_id JOIN clients cl ON cl.id = j.client_id LEFT JOIN users u ON u.id = a.recruiter_id
      ${where} ORDER BY COALESCE(p.joining_date, p.created_at) DESC LIMIT 500`, ...params);
  });

  r.patch('/placements/:id', A.requirePerm('pipeline:write'), async (c) => {
    const { db } = c;
    const id = intParam(c.params.id);
    const p = await mustGet(db, 'SELECT * FROM placements WHERE id = ?', id);
    const data = clean(c.body, {
      annual_ctc: { type: 'number', min: 1 },
      fee_amount: { type: 'number', min: 0 },
      joining_date: { type: 'date' },
      notes: { type: 'text', max: 2000 },
    }, { partial: true });
    if (data.joining_date) {
      const g = await db.get('SELECT cl.guarantee_days FROM applications a JOIN jobs j ON j.id = a.job_id JOIN clients cl ON cl.id = j.client_id WHERE a.id = ?', p.application_id);
      data.guarantee_until = addDays(data.joining_date, g?.guarantee_days ?? 90);
    }
    await batch(db, [updateStmt('placements', id, data), auditStmt(c.user.id, 'update', 'placement', id, data)]);
    return { ok: true };
  });

  // ---------------- Daily call logs ----------------
  r.put('/calls', A.requirePerm('calls:write'), async (c) => {
    const data = clean(c.body, {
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
    await c.db.run(`INSERT INTO call_logs (user_id, log_date, calls_made, connected, interested, notes) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, log_date) DO UPDATE SET calls_made = excluded.calls_made, connected = excluded.connected,
      interested = excluded.interested, notes = excluded.notes, updated_at = datetime('now')`,
    c.user.id, data.log_date, data.calls_made, data.connected, data.interested, data.notes ?? null);
    return { ok: true };
  });

  // Team daily productivity (admin sees everyone; others see themselves)
  r.get('/calls', A.requireUser, async (c) => {
    const date = c.query.date ? clean({ d: c.query.date }, { d: { type: 'date' } }).d : today();
    const all = c.user.role === 'admin';
    const rows = await c.db.all(`
      SELECT u.id AS user_id, u.name, u.role, cl.calls_made, cl.connected, cl.interested, cl.notes,
        (SELECT COUNT(*) FROM stage_history h WHERE h.user_id = u.id AND h.to_stage = 'submitted' AND date(h.created_at, '+330 minutes') = ?1) AS submissions,
        (SELECT COUNT(*) FROM interviews i WHERE i.created_by = u.id AND date(i.created_at, '+330 minutes') = ?1) AS interviews_scheduled,
        (SELECT COUNT(*) FROM candidates c WHERE c.owner_id = u.id AND date(c.created_at, '+330 minutes') = ?1) AS candidates_added
      FROM users u LEFT JOIN call_logs cl ON cl.user_id = u.id AND cl.log_date = ?1
      WHERE u.active = 1 AND ${all ? "u.role IN ('recruiter','admin')" : 'u.id = ?2'}
      ORDER BY u.name`, ...(all ? [date] : [date, c.user.id]));
    return { date, rows };
  });
}
