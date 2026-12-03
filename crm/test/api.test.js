'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/auth');
const { today, addDays } = require('../src/util');

let server, base, db, dataDir;

function client() {
  let cookie = '';
  async function call(method, url, body, headers = {}) {
    const res = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Oxiv-Request': '1', ...(cookie && { Cookie: cookie }), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  }
  return {
    get: (u) => call('GET', u),
    post: (u, b, h) => call('POST', u, b, h),
    patch: (u, b) => call('PATCH', u, b),
    put: (u, b, h) => call('PUT', u, b, h),
    del: (u) => call('DELETE', u),
    login: async (email, password) => call('POST', '/api/auth/login', { email, password }),
  };
}

test.before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxiv-test-'));
  db = openDb(':memory:');
  const add = db.prepare('INSERT INTO users (name, email, role, password_hash) VALUES (?, ?, ?, ?)');
  const pw = hashPassword('Passw0rd!');
  add.run('Admin', 'admin@test.in', 'admin', pw);
  add.run('Sam Sales', 'sales@test.in', 'sales', pw);
  add.run('Rita Recruiter', 'rec@test.in', 'recruiter', pw);
  add.run('Fin Ance', 'fin@test.in', 'finance', pw);
  const app = createApp(db, { dataDir, publicOrigins: ['https://oxivhr.com'], secureCookies: false });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('auth: login, me, wrong password, lockout, logout', async () => {
  const c = client();
  assert.equal((await c.get('/api/auth/me')).status, 401);
  assert.equal((await c.login('admin@test.in', 'nope')).status, 401);
  const ok = await c.login('ADMIN@test.in', 'Passw0rd!');
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  const me = await c.get('/api/auth/me');
  assert.equal(me.data.user.role, 'admin');
  assert.equal(me.data.permissions.invoices.write, true);
  await c.post('/api/auth/logout');
  assert.equal((await c.get('/api/auth/me')).status, 401);

  // lockout after 5 failures
  const x = client();
  for (let i = 0; i < 5; i++) await x.login('fin@test.in', 'bad');
  assert.equal((await x.login('fin@test.in', 'Passw0rd!')).status, 429);
  db.prepare("UPDATE users SET locked_until = NULL WHERE email = 'fin@test.in'").run();
});

test('csrf header required for writes', async () => {
  const c = client();
  await c.login('admin@test.in', 'Passw0rd!');
  const res = await c.post('/api/clients', { name: 'X' }, { 'X-Oxiv-Request': '0' });
  assert.equal(res.status, 403);
});

test('role permissions are enforced', async () => {
  const rec = client();
  await rec.login('rec@test.in', 'Passw0rd!');
  assert.equal((await rec.post('/api/deals', { title: 't', org_name: 'o' })).status, 403);
  assert.equal((await rec.get('/api/invoices')).status, 403);
  assert.equal((await rec.post('/api/users', {})).status, 403);
  assert.equal((await rec.get('/api/clients')).status, 200);

  const fin = client();
  await fin.login('fin@test.in', 'Passw0rd!');
  assert.equal((await fin.post('/api/candidates', { name: 'a', phone: '9876543210' })).status, 403);
  assert.equal((await fin.get('/api/candidates')).status, 200);
});

test('end-to-end: lead → won → job → pipeline → interview → join → invoice → paid', async () => {
  const sales = client();
  await sales.login('sales@test.in', 'Passw0rd!');
  const rec = client();
  await rec.login('rec@test.in', 'Passw0rd!');
  const fin = client();
  await fin.login('fin@test.in', 'Passw0rd!');
  const admin = client();
  await admin.login('admin@test.in', 'Passw0rd!');

  // Sales: create lead and win it → client is auto-created
  const deal = await sales.post('/api/deals', { title: 'ICU nurses x5', org_name: 'Sunrise Hospital', contact_name: 'Dr Rao', phone: '+91 98480 12345', city: 'Hyderabad', value: 250000 });
  assert.equal(deal.status, 201);
  const lost = await sales.patch(`/api/deals/${deal.data.id}`, { stage: 'lost' });
  assert.equal(lost.status, 400, 'lost requires reason');
  const won = await sales.patch(`/api/deals/${deal.data.id}`, { stage: 'won' });
  assert.equal(won.status, 200);
  const clientId = won.data.client_id;
  assert.ok(clientId);
  const cl = await sales.get(`/api/clients/${clientId}`);
  assert.equal(cl.data.name, 'Sunrise Hospital');
  assert.equal(cl.data.contacts[0].phone, '9848012345');
  await sales.patch(`/api/clients/${clientId}`, { fee_percent: 10, guarantee_days: 60, payment_terms_days: 15, state: 'Karnataka' });

  // Job order, assigned to recruiter
  const recId = db.prepare("SELECT id FROM users WHERE email='rec@test.in'").get().id;
  const job = await sales.post('/api/jobs', { client_id: clientId, deal_id: deal.data.id, title: 'ICU Staff Nurse', openings: 1, category: 'nursing', assignee_ids: [recId] });
  assert.equal(job.status, 201);
  const mine = await rec.get('/api/jobs?mine=1');
  assert.equal(mine.data.length, 1);

  // Recruiter: candidate, duplicate detection
  const cand = await rec.post('/api/candidates', { name: 'Priya Sharma', phone: '9000011111', qualification: 'B.Sc Nursing', experience_years: 3 });
  assert.equal(cand.status, 201);
  const dupe = await rec.post('/api/candidates', { name: 'Priya S', phone: '+91-90000 11111' });
  assert.equal(dupe.status, 409);
  assert.equal(dupe.data.existing_id, cand.data.id);

  // Resume upload / download
  const up = await rec.put(`/api/candidates/${cand.data.id}/resume`, Buffer.from('%PDF-1.4 test'), { 'Content-Type': 'application/octet-stream', 'X-Filename': 'priya cv.pdf' });
  assert.equal(up.status, 200);
  const bad = await rec.put(`/api/candidates/${cand.data.id}/resume`, Buffer.from('x'), { 'Content-Type': 'application/octet-stream', 'X-Filename': 'evil.exe' });
  assert.equal(bad.status, 400);
  const dl = await rec.get(`/api/candidates/${cand.data.id}/resume`);
  assert.equal(dl.status, 200);
  assert.match(dl.data, /%PDF/);

  // Pipeline
  const app = await rec.post('/api/applications', { job_id: job.data.id, candidate_id: cand.data.id });
  assert.equal(app.status, 201);
  assert.equal((await rec.post('/api/applications', { job_id: job.data.id, candidate_id: cand.data.id })).status, 409);
  await rec.patch(`/api/applications/${app.data.id}`, { stage: 'submitted' });

  // Interview → selected via outcome
  const when = addDays(today(), 1) + 'T10:30';
  const iv = await rec.post('/api/interviews', { application_id: app.data.id, scheduled_at: when, mode: 'in_person', location: 'Sunrise, Banjara Hills' });
  assert.equal(iv.status, 201);
  let a = await rec.get(`/api/applications/${app.data.id}`);
  assert.equal(a.data.stage, 'interview');
  const ivs = await rec.get('/api/interviews');
  assert.equal(ivs.data.length, 1);
  await rec.patch(`/api/interviews/${iv.data.id}`, { outcome: 'selected', feedback: 'Strong ICU skills' });
  a = await rec.get(`/api/applications/${app.data.id}`);
  assert.equal(a.data.stage, 'selected');

  // Offer requires CTC; join requires date
  assert.equal((await rec.patch(`/api/applications/${app.data.id}`, { stage: 'offered' })).status, 400);
  assert.equal((await rec.patch(`/api/applications/${app.data.id}`, { stage: 'offered', annual_ctc: 480000 })).status, 200);
  assert.equal((await rec.patch(`/api/applications/${app.data.id}`, { stage: 'joined' })).status, 400);
  const joinDate = today();
  assert.equal((await rec.patch(`/api/applications/${app.data.id}`, { stage: 'joined', joining_date: joinDate })).status, 200);
  a = await rec.get(`/api/applications/${app.data.id}`);
  assert.equal(a.data.placement.fee_amount, 48000); // 10% of 4.8L
  assert.equal(a.data.placement.guarantee_until, addDays(joinDate, 60));
  assert.equal(a.data.history.length, 6);
  const jobAfter = await rec.get(`/api/jobs/${job.data.id}`);
  assert.equal(jobAfter.data.status, 'filled', 'job auto-filled when openings reached');
  const c2 = await rec.get(`/api/candidates/${cand.data.id}`);
  assert.equal(c2.data.status, 'placed');

  // Finance: invoice the placement (Karnataka client vs Telangana company => IGST)
  const pl = await fin.get('/api/placements');
  assert.equal(pl.data.length, 1);
  const inv = await fin.post(`/api/placements/${pl.data[0].id}/invoice`, {});
  assert.equal(inv.status, 201);
  assert.equal((await fin.post(`/api/placements/${pl.data[0].id}/invoice`, {})).status, 409);
  const invoice = await fin.get(`/api/invoices/${inv.data.id}`);
  assert.equal(invoice.data.subtotal, 48000);
  assert.equal(invoice.data.igst, 8640);
  assert.equal(invoice.data.cgst, 0);
  assert.equal(invoice.data.total, 56640);
  assert.match(invoice.data.number, /^OXIV\/\d{4}-\d{2}\/0001$/);
  assert.equal(invoice.data.due_date, addDays(invoice.data.issue_date, 15));

  // Intra-state invoice => CGST + SGST
  await admin.patch(`/api/clients/${clientId}`, { state: 'Telangana' });
  const inv2 = await fin.post('/api/invoices', { client_id: clientId, items: [{ description: 'Advisory', amount: 10000 }] });
  const i2 = await fin.get(`/api/invoices/${inv2.data.id}`);
  assert.equal(i2.data.cgst, 900);
  assert.equal(i2.data.sgst, 900);
  assert.equal(i2.data.number.endsWith('/0002'), true);

  await fin.patch(`/api/invoices/${inv.data.id}`, { status: 'sent' });
  await fin.patch(`/api/invoices/${inv.data.id}`, { status: 'paid' });
  const paid = await fin.get(`/api/invoices/${inv.data.id}`);
  assert.equal(paid.data.paid_on, today());
  assert.equal((await fin.patch(`/api/invoices/${inv.data.id}`, { status: 'sent' })).status, 403);

  // Dashboard and reports
  const dash = await admin.get('/api/dashboard');
  assert.equal(dash.status, 200);
  assert.equal(dash.data.joinsThisMonth, 1);
  assert.equal(dash.data.revenue.collected_month, 56640);
  const rep = await admin.get('/api/reports/recruiters');
  const rita = rep.data.rows.find((r) => r.name === 'Rita Recruiter');
  assert.equal(rita.joins, 1);
  assert.equal(rita.revenue, 48000);
  assert.equal(rita.submissions, 1);
  assert.equal((await admin.get('/api/reports/funnel')).status, 200);
  assert.equal((await admin.get('/api/reports/sales')).data.people.find((p) => p.name === 'Sam Sales').won, 1);

  // Dropping a joined candidate reverts statuses
  await rec.patch(`/api/applications/${app.data.id}`, { stage: 'dropped', rejection_reason: 'Left in week 2' });
  assert.equal((await rec.get(`/api/jobs/${job.data.id}`)).data.status, 'open');
  assert.equal((await rec.get(`/api/candidates/${cand.data.id}`)).data.status, 'active');
});

test('activities and tasks', async () => {
  const s = client();
  await s.login('sales@test.in', 'Passw0rd!');
  const d = await s.post('/api/deals', { title: 'Dental chain', org_name: 'Smile Co' });
  const t = await s.post('/api/activities', { entity_type: 'deal', entity_id: d.data.id, kind: 'task', body: 'Call back', due_at: today() + 'T09:00' });
  assert.equal(t.status, 201);
  const tasks = await s.get('/api/tasks');
  assert.equal(tasks.data[0].entity_label, 'Smile Co');
  await s.patch(`/api/activities/${t.data.id}`, { done: true });
  assert.equal((await s.get('/api/tasks')).data.length, 0);
  const r = client();
  await r.login('rec@test.in', 'Passw0rd!');
  assert.equal((await r.patch(`/api/activities/${t.data.id}`, { done: false })).status, 403);
});

test('call logs', async () => {
  const r = client();
  await r.login('rec@test.in', 'Passw0rd!');
  assert.equal((await r.put('/api/calls', { calls_made: 10, connected: 12 })).status, 400);
  assert.equal((await r.put('/api/calls', { calls_made: 60, connected: 30, interested: 8 })).status, 200);
  assert.equal((await r.put('/api/calls', { calls_made: 70, connected: 30, interested: 8 })).status, 200);
  const mine = await r.get('/api/calls');
  assert.equal(mine.data.rows.length, 1);
  assert.equal(mine.data.rows[0].calls_made, 70);
});

test('csv import and export', async () => {
  const a = client();
  await a.login('admin@test.in', 'Passw0rd!');
  const csv = 'Full Name,Mobile,Email,Specialty,Experience,City\n"Dr. Kiran, MDS",9123456780,k@x.in,Endodontist,5 years,Hyderabad\nNo Phone,,,,,\nRavi,9123456781,,RMO,2,Secunderabad\n';
  const res = await a.post('/api/candidates/import', { csv });
  assert.equal(res.status, 200);
  assert.equal(res.data.created, 2);
  assert.equal(res.data.skipped, 1);
  const again = await a.post('/api/candidates/import', { csv });
  assert.equal(again.data.created, 0);
  const exp = await a.get('/api/candidates/export.csv');
  assert.match(exp.data, /"Dr\. Kiran, MDS"/);
  const search = await a.get('/api/candidates?q=endodontist');
  assert.equal(search.data.total, 1);
});

test('public website endpoints', async () => {
  const admin = client();
  await admin.login('admin@test.in', 'Passw0rd!');
  const cl = await admin.post('/api/clients', { name: 'Galaxy Dental', city: 'Hyderabad' });
  const job = await admin.post('/api/jobs', { client_id: cl.data.id, title: 'BDS Dentist', category: 'dental' });
  await admin.post('/api/jobs', { client_id: cl.data.id, title: 'Hidden job', is_public: false });

  const pubJobs = await fetch(`${base}/api/public/jobs`, { headers: { Origin: 'https://oxivhr.com' } });
  assert.equal(pubJobs.headers.get('access-control-allow-origin'), 'https://oxivhr.com');
  const jobs = await pubJobs.json();
  assert.ok(jobs.some((j) => j.title === 'BDS Dentist'));
  assert.ok(!jobs.some((j) => j.title === 'Hidden job'));
  assert.equal(jobs.find((j) => j.title === 'BDS Dentist').hospital, 'Galaxy Dental');

  const evil = await fetch(`${base}/api/public/jobs`, { headers: { Origin: 'https://evil.example' } });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);

  const post = (u, b) => fetch(base + u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const apply = await post('/api/public/candidates', { name: 'Dr. Ananya Sharma', phone: '9988776655', specialty: 'BDS', experience: '2 Years', jobId: String(job.data.id) });
  assert.equal(apply.status, 201);
  assert.equal((await apply.json()).applied, true);
  const bad = await post('/api/public/candidates', { name: 'x' });
  assert.equal(bad.status, 400);

  const status = await (await fetch(`${base}/api/public/status?phone=+919988776655`)).json();
  assert.equal(status.found, true);
  assert.equal(status.applications[0].step, 1);
  assert.equal(status.applications[0].hospital, 'Galaxy Dental');
  assert.equal(status.phone, undefined);
  assert.equal((await (await fetch(`${base}/api/public/status?phone=9000000000`)).json()).found, false);

  const lead = await post('/api/public/employer-requests', { hospitalName: 'New Hospital', phone: '9000000001', roleRequired: 'RMO', count: '3', placementType: 'Permanent Recruitment' });
  assert.equal(lead.status, 201);
  const deals = await admin.get('/api/deals?q=New Hospital');
  assert.equal(deals.data[0].source, 'Website');
  assert.equal(deals.data[0].stage, 'new');

  // honeypot
  const bot = await post('/api/public/employer-requests', { hospitalName: 'Spam', phone: '9000000002', website: 'http://spam' });
  assert.equal(bot.status, 201);
  assert.equal((await admin.get('/api/deals?q=Spam')).data.length, 0);
});

test('GST and regular invoices', async () => {
  const fin = client();
  await fin.login('fin@test.in', 'Passw0rd!');
  const admin = client();
  await admin.login('admin@test.in', 'Passw0rd!');
  const cl = await admin.post('/api/clients', { name: 'Invoice Type Clinic', state: 'Telangana' });
  const items = [{ description: 'Recruitment fee', amount: 50000 }];

  const g = await fin.post('/api/invoices', { client_id: cl.data.id, type: 'gst', items });
  const r1 = await fin.post('/api/invoices', { client_id: cl.data.id, type: 'regular', items });
  const r2 = await fin.post('/api/invoices', { client_id: cl.data.id, type: 'regular', items });
  const def = await fin.post('/api/invoices', { client_id: cl.data.id, items });
  assert.equal((await fin.post('/api/invoices', { client_id: cl.data.id, type: 'other', items })).status, 400);

  const gi = (await fin.get(`/api/invoices/${g.data.id}`)).data;
  assert.equal(gi.type, 'gst');
  assert.equal(gi.cgst + gi.sgst, 9000);
  assert.equal(gi.total, 59000);

  const ri = (await fin.get(`/api/invoices/${r1.data.id}`)).data;
  assert.equal(ri.type, 'regular');
  assert.equal(ri.cgst + ri.sgst + ri.igst, 0);
  assert.equal(ri.total, 50000);
  assert.match(ri.number, /^OXIV-INV\/\d{4}-\d{2}\/0001$/);
  assert.match((await fin.get(`/api/invoices/${r2.data.id}`)).data.number, /\/0002$/, 'regular series is consecutive');
  assert.equal((await fin.get(`/api/invoices/${def.data.id}`)).data.type, 'gst', 'defaults to GST');
  // The GST series is not interrupted by regular invoices
  const gNum = Number(gi.number.split('/').pop());
  const defNum = Number((await fin.get(`/api/invoices/${def.data.id}`)).data.number.split('/').pop());
  assert.equal(defNum, gNum + 1);

  const onlyRegular = await fin.get('/api/invoices?type=regular');
  assert.ok(onlyRegular.data.length >= 2 && onlyRegular.data.every((i) => i.type === 'regular'));
});

test('older databases are upgraded with the invoice type column', () => {
  const file = path.join(dataDir, 'old.db');
  const { DatabaseSync } = require('node:sqlite');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE clients (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE invoices (id INTEGER PRIMARY KEY, number TEXT NOT NULL UNIQUE, client_id INTEGER NOT NULL, placement_id INTEGER,
      issue_date TEXT NOT NULL, due_date TEXT NOT NULL, subtotal REAL NOT NULL, cgst REAL NOT NULL DEFAULT 0, sgst REAL NOT NULL DEFAULT 0,
      igst REAL NOT NULL DEFAULT 0, total REAL NOT NULL, status TEXT NOT NULL DEFAULT 'draft', paid_on TEXT, notes TEXT, created_at TEXT);
    INSERT INTO clients VALUES (1, 'Old Client');
    INSERT INTO invoices (number, client_id, issue_date, due_date, subtotal, total) VALUES ('OXIV/2026-27/0001', 1, '2026-12-01', '2026-12-31', 100, 118);`);
  old.close();
  const upgraded = openDb(file);
  assert.equal(upgraded.prepare('SELECT type FROM invoices').get().type, 'gst');
  assert.equal(upgraded.prepare("SELECT value FROM settings WHERE key = 'regular_invoice_prefix'").get().value, 'OXIV-INV');
  upgraded.close();
  openDb(file).close(); // re-running the upgrade is harmless
});

test('user management', async () => {
  const a = client();
  await a.login('admin@test.in', 'Passw0rd!');
  assert.equal((await a.post('/api/users', { name: 'New', email: 'n@test.in', role: 'recruiter', password: '123' })).status, 400);
  const u = await a.post('/api/users', { name: 'New', email: 'n@test.in', role: 'recruiter', password: 'Recruit3r!' });
  assert.equal(u.status, 201);
  const n = client();
  assert.equal((await n.login('n@test.in', 'Recruit3r!')).status, 200);
  await a.patch(`/api/users/${u.data.id}`, { active: false });
  assert.equal((await n.get('/api/auth/me')).status, 401, 'deactivated user session is revoked');
  const selfId = db.prepare("SELECT id FROM users WHERE email='admin@test.in'").get().id;
  assert.equal((await a.patch(`/api/users/${selfId}`, { role: 'sales' })).status, 400);
  const audit = await a.get('/api/audit');
  assert.ok(audit.data.length > 0);
});
