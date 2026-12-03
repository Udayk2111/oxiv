'use strict';
// Unauthenticated endpoints used by the public website (oxivhr.com)
const express = require('express');
const C = require('../constants');
const { tx } = require('../db');
const { HttpError, clean, audit, insert, normPhone } = require('../util');

function rateLimiter({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (now - v.start > windowMs) hits.delete(k);
  }, windowMs).unref();
  return (req, _res, next) => {
    const now = Date.now();
    let h = hits.get(req.ip);
    if (!h || now - h.start > windowMs) { h = { start: now, n: 0 }; hits.set(req.ip, h); }
    if (++h.n > max) return next(new HttpError(429, 'Too many requests. Please try again later.'));
    next();
  };
}

module.exports = function publicRoutes(db, config) {
  const r = express.Router();

  // CORS: only the configured website origins may call these endpoints from a browser
  r.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && config.publicOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  const writeLimit = rateLimiter({ windowMs: 60 * 60e3, max: 20 });
  const readLimit = rateLimiter({ windowMs: 60e3, max: 60 });

  // Honeypot: website forms may include a hidden "website" field that bots fill in
  const isBot = (b) => b && typeof b.website === 'string' && b.website.trim() !== '';

  // Open, public job listings
  r.get('/jobs', readLimit, (_req, res) => {
    res.json(db.prepare(`
      SELECT j.id, j.title, j.category, j.location, j.experience_min, j.experience_max, j.salary_min, j.salary_max,
        j.shift, j.qualification, j.urgent, j.engagement_model, cl.name AS hospital
      FROM jobs j JOIN clients cl ON cl.id = j.client_id
      WHERE j.status = 'open' AND j.is_public = 1 ORDER BY j.urgent DESC, j.created_at DESC LIMIT 100`).all());
  });

  // Candidate registers / applies from the website
  r.post('/candidates', writeLimit, (req, res) => {
    if (isBot(req.body)) return res.status(201).json({ ok: true });
    const data = clean(req.body, {
      name: { type: 'string', required: true, max: 120, label: 'Name' },
      phone: { type: 'phone', required: true, label: 'Phone' },
      email: { type: 'email', label: 'Email' },
      specialty: { type: 'string', max: 120 },
      experience: { type: 'string', max: 30 },
      location: { type: 'string', max: 120 },
      councilReg: { type: 'string', max: 60 },
      bio: { type: 'text', max: 2000 },
      jobId: { type: 'string', max: 40 },
    });
    const exp = parseFloat(String(data.experience ?? '').replace(/[^\d.]/g, ''));
    const result = tx(db, () => {
      let cand = db.prepare('SELECT id FROM candidates WHERE phone = ?').get(data.phone);
      let candidateId = cand?.id;
      if (!candidateId) {
        candidateId = insert(db, 'candidates', {
          name: data.name, phone: data.phone, email: data.email ?? null, specialty: data.specialty ?? null,
          experience_years: Number.isFinite(exp) ? exp : null, current_location: data.location ?? null,
          council_reg_no: data.councilReg ?? null, notes: data.bio ?? null, source: 'Website', consent: 1,
        });
      } else {
        // Fill gaps on an existing profile without overwriting recruiter-entered data
        db.prepare(`UPDATE candidates SET email = COALESCE(email, ?), specialty = COALESCE(specialty, ?),
          current_location = COALESCE(current_location, ?), council_reg_no = COALESCE(council_reg_no, ?),
          consent = 1, updated_at = datetime('now') WHERE id = ?`)
          .run(data.email ?? null, data.specialty ?? null, data.location ?? null, data.councilReg ?? null, candidateId);
        if (data.bio) {
          insert(db, 'activities', { entity_type: 'candidate', entity_id: candidateId, kind: 'note', body: `Website message: ${data.bio}`, done: 1 });
        }
      }
      let applicationId = null;
      const jobId = Number(data.jobId);
      if (Number.isInteger(jobId) && jobId > 0) {
        const job = db.prepare("SELECT id FROM jobs WHERE id = ? AND status = 'open' AND is_public = 1").get(jobId);
        if (job && !db.prepare('SELECT 1 FROM applications WHERE job_id = ? AND candidate_id = ?').get(jobId, candidateId)) {
          applicationId = insert(db, 'applications', { job_id: jobId, candidate_id: candidateId, stage: 'sourced' });
          insert(db, 'stage_history', { application_id: applicationId, to_stage: 'sourced', note: 'Applied via website' });
        }
      }
      audit(db, null, 'website_submission', 'candidate', candidateId, { job_id: applicationId ? jobId : undefined });
      return { candidateId, applicationId };
    });
    res.status(201).json({ ok: true, ref: `OXIV-C${result.candidateId}`, applied: Boolean(result.applicationId) });
  });

  // Hospital / clinic staffing request → new lead in the sales pipeline
  r.post('/employer-requests', writeLimit, (req, res) => {
    if (isBot(req.body)) return res.status(201).json({ ok: true });
    const data = clean(req.body, {
      hospitalName: { type: 'string', required: true, max: 150, label: 'Hospital name' },
      contactPerson: { type: 'string', max: 120 },
      phone: { type: 'phone', required: true, label: 'Phone' },
      email: { type: 'email' },
      roleRequired: { type: 'string', max: 150 },
      count: { type: 'string', max: 20 },
      placementType: { type: 'string', max: 80 },
      notes: { type: 'text', max: 2000 },
      city: { type: 'string', max: 100 },
    });
    const client = db.prepare('SELECT id, owner_id FROM clients WHERE name = ? COLLATE NOCASE').get(data.hospitalName);
    const id = insert(db, 'deals', {
      title: `${data.roleRequired || 'Staffing'}${data.count ? ` × ${data.count}` : ''} – ${data.placementType || 'Requirement'}`.slice(0, 200),
      org_name: data.hospitalName, client_id: client?.id ?? null, owner_id: client?.owner_id ?? null,
      contact_name: data.contactPerson ?? null, phone: data.phone, email: data.email ?? null, city: data.city ?? null,
      source: client ? 'Existing Client' : 'Website', stage: 'new', notes: data.notes ?? null,
    });
    audit(db, null, 'website_submission', 'deal', id);
    res.status(201).json({ ok: true, ref: `OXIV-L${id}` });
  });

  // Application status tracker. Returns minimal information to limit exposure.
  r.get('/status', readLimit, (req, res) => {
    const phone = normPhone(req.query.phone);
    if (!phone || phone.length < 10) throw new HttpError(400, 'Enter your registered phone number');
    const cand = db.prepare('SELECT id, name, created_at FROM candidates WHERE phone = ?').get(phone);
    if (!cand) return res.json({ found: false });
    const apps = db.prepare(`SELECT a.id, a.stage, a.created_at, a.updated_at, j.title, cl.name AS hospital, j.location,
        (SELECT MIN(scheduled_at) FROM interviews i WHERE i.application_id = a.id AND i.status = 'scheduled') AS interview_at
      FROM applications a JOIN jobs j ON j.id = a.job_id JOIN clients cl ON cl.id = j.client_id
      WHERE a.candidate_id = ? ORDER BY a.updated_at DESC LIMIT 5`).all(cand.id);
    res.json({
      found: true,
      firstName: cand.name.replace(/^(dr\.?\s+)/i, 'Dr. ').split(/\s+/).slice(0, 2).join(' '),
      ref: `OXIV-C${cand.id}`,
      registeredOn: cand.created_at.slice(0, 10),
      applications: apps.map((a) => ({
        ref: `OXIV-A${a.id}`, role: a.title, hospital: a.hospital, location: a.location,
        step: C.PUBLIC_STEP[a.stage] ?? 0, status: C.PUBLIC_STATUS[a.stage], appliedOn: a.created_at.slice(0, 10),
        interviewAt: a.stage === 'interview' ? a.interview_at : null,
      })),
    });
  });

  return r;
};
