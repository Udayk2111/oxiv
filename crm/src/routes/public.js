// Unauthenticated endpoints used by the public website (oxivhr.com).
// CORS for these is handled in web.js (only PUBLIC_ORIGINS may call them from a browser).
import * as C from '../constants.js';
import { HttpError, clean, auditStmt, insertStmt, updateStmt, normPhone, batch, stmt, lastId, NOW } from '../util.js';

// Simple per-IP limits, kept in memory (per server process / Cloudflare isolate)
function rateLimiter({ windowMs, max }) {
  const hits = new Map();
  return (c) => {
    const now = Date.now();
    if (hits.size > 10000) for (const [k, v] of hits) if (now - v.start > windowMs) hits.delete(k);
    let h = hits.get(c.ip);
    if (!h || now - h.start > windowMs) { h = { start: now, n: 0 }; hits.set(c.ip, h); }
    if (++h.n > max) throw new HttpError(429, 'Too many requests. Please try again later.');
  };
}

const writeLimit = rateLimiter({ windowMs: 60 * 60e3, max: 20 });
const readLimit = rateLimiter({ windowMs: 60e3, max: 60 });

// Honeypot: website forms may include a hidden "website" field that bots fill in
const isBot = (b) => b && typeof b.website === 'string' && b.website.trim() !== '';

export default function publicRoutes(r) {
  // Open, public job listings
  r.get('/jobs', readLimit, (c) => c.db.all(`
    SELECT j.id, j.title, j.category, j.location, j.experience_min, j.experience_max, j.salary_min, j.salary_max,
      j.shift, j.qualification, j.urgent, j.engagement_model, cl.name AS hospital
    FROM jobs j JOIN clients cl ON cl.id = j.client_id
    WHERE j.status = 'open' AND j.is_public = 1 ORDER BY j.urgent DESC, j.created_at DESC LIMIT 100`));

  // Candidate registers / applies from the website
  r.post('/candidates', writeLimit, async (c) => {
    const { db } = c;
    c.status = 201;
    if (isBot(c.body)) return { ok: true };
    const data = clean(c.body, {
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
    const existing = await db.get('SELECT id FROM candidates WHERE phone = ?', data.phone);
    const candidate = existing ? existing.id : lastId('candidates');
    const list = [];
    if (!existing) {
      list.push(insertStmt('candidates', {
        name: data.name, phone: data.phone, email: data.email ?? null, specialty: data.specialty ?? null,
        experience_years: Number.isFinite(exp) ? exp : null, current_location: data.location ?? null,
        council_reg_no: data.councilReg ?? null, notes: data.bio ?? null, source: 'Website', consent: 1,
      }));
    } else {
      // Fill gaps on an existing profile without overwriting recruiter-entered data
      list.push(stmt(`UPDATE candidates SET email = COALESCE(email, ?), specialty = COALESCE(specialty, ?),
        current_location = COALESCE(current_location, ?), council_reg_no = COALESCE(council_reg_no, ?),
        consent = 1, updated_at = datetime('now') WHERE id = ?`,
      data.email ?? null, data.specialty ?? null, data.location ?? null, data.councilReg ?? null, existing.id));
      if (data.bio) {
        list.push(insertStmt('activities', { entity_type: 'candidate', entity_id: existing.id, kind: 'note', body: `Website message: ${data.bio}`, done: 1 }));
      }
    }
    let applied = false;
    const jobId = Number(data.jobId);
    if (Number.isInteger(jobId) && jobId > 0) {
      const job = await db.get("SELECT id FROM jobs WHERE id = ? AND status = 'open' AND is_public = 1", jobId);
      const already = existing && (await db.get('SELECT 1 FROM applications WHERE job_id = ? AND candidate_id = ?', jobId, existing.id));
      if (job && !already) {
        applied = true;
        list.push(insertStmt('applications', { job_id: jobId, candidate_id: candidate, stage: 'sourced' }));
        list.push(insertStmt('stage_history', { application_id: lastId('applications'), to_stage: 'sourced', note: 'Applied via website' }));
      }
    }
    list.push(auditStmt(null, 'website_submission', 'candidate', candidate, { job_id: applied ? jobId : undefined }));
    const results = await batch(db, list);
    const candidateId = existing ? existing.id : results[0].lastId;
    return { ok: true, ref: `OXIV-C${candidateId}`, applied };
  });

  // Hospital / clinic staffing request → new lead in the sales pipeline
  r.post('/employer-requests', writeLimit, async (c) => {
    const { db } = c;
    c.status = 201;
    if (isBot(c.body)) return { ok: true };
    const data = clean(c.body, {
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
    const client = await db.get('SELECT id, owner_id FROM clients WHERE name = ? COLLATE NOCASE', data.hospitalName);
    const [res] = await batch(db, [insertStmt('deals', {
      title: `${data.roleRequired || 'Staffing'}${data.count ? ` × ${data.count}` : ''} – ${data.placementType || 'Requirement'}`.slice(0, 200),
      org_name: data.hospitalName, client_id: client?.id ?? null, owner_id: client?.owner_id ?? null,
      contact_name: data.contactPerson ?? null, phone: data.phone, email: data.email ?? null, city: data.city ?? null,
      source: client ? 'Existing Client' : 'Website', stage: 'new', notes: data.notes ?? null,
    }), auditStmt(null, 'website_submission', 'deal', lastId('deals'))]);
    return { ok: true, ref: `OXIV-L${res.lastId}` };
  });

  // Application status tracker. Returns minimal information to limit exposure.
  r.get('/status', readLimit, async (c) => {
    const { db } = c;
    const phone = normPhone(c.query.phone);
    if (!phone || phone.length < 10) throw new HttpError(400, 'Enter your registered phone number');
    const cand = await db.get('SELECT id, name, created_at FROM candidates WHERE phone = ?', phone);
    if (!cand) return { found: false };
    const apps = await db.all(`SELECT a.id, a.stage, a.created_at, a.updated_at, j.title, cl.name AS hospital, j.location,
        (SELECT MIN(scheduled_at) FROM interviews i WHERE i.application_id = a.id AND i.status = 'scheduled') AS interview_at
      FROM applications a JOIN jobs j ON j.id = a.job_id JOIN clients cl ON cl.id = j.client_id
      WHERE a.candidate_id = ? ORDER BY a.updated_at DESC LIMIT 5`, cand.id);
    return {
      found: true,
      firstName: cand.name.replace(/^(dr\.?\s+)/i, 'Dr. ').split(/\s+/).slice(0, 2).join(' '),
      ref: `OXIV-C${cand.id}`,
      registeredOn: cand.created_at.slice(0, 10),
      applications: apps.map((a) => ({
        ref: `OXIV-A${a.id}`, role: a.title, hospital: a.hospital, location: a.location,
        step: C.PUBLIC_STEP[a.stage] ?? 0, status: C.PUBLIC_STATUS[a.stage], appliedOn: a.created_at.slice(0, 10),
        interviewAt: a.stage === 'interview' ? a.interview_at : null,
      })),
    };
  });
}
