// API tests. They talk to the app only over HTTP, so the same tests run against:
//   - the Node.js server (default: started here with a temporary database), and
//   - Cloudflare's local emulator: start `npm run cf:dev` with a fresh database and
//     ADMIN_EMAIL=admin@test.in ADMIN_PASSWORD=Passw0rd!, then run
//     BASE_URL=http://localhost:8788 npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA } from '../src/schema.js';
import { today, addDays } from '../src/util.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const onNode = !process.env.BASE_URL;
let base = process.env.BASE_URL;
let dataDir;
const servers = [];

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

/** Start server.js on a free port with the given data folder. */
async function startNode(dir, extraEnv = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], {
    cwd: root,
    env: { ...process.env, DATA_DIR: dir, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test',
      ADMIN_EMAIL: 'admin@test.in', ADMIN_PASSWORD: 'Passw0rd!', PASSWORD_ITERATIONS: '10000', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  servers.push(child);
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url + '/healthz')).ok) return url; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Server did not start:\n' + log);
}

function client() {
  let cookie = '';
  async function call(method, url, body, headers = {}) {
    const res = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Oxiv-Request': '1', ...(cookie && { Cookie: cookie }), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : ct.includes('pdf') ? new Uint8Array(await res.arrayBuffer()) : await res.text();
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

// Signed-in clients are reused, because the app allows 30 sign-ins per 15 minutes from one address
const sessions = {};
async function as(email) {
  if (!sessions[email]) {
    const c = client();
    assert.equal((await c.login(email, 'Passw0rd!')).status, 200, `sign in as ${email}`);
    sessions[email] = c;
  }
  return sessions[email];
}

async function userId(email) {
  const a = await as('admin@test.in');
  return (await a.get('/api/users')).data.find((u) => u.email === email).id;
}

test.before(async () => {
  if (onNode) {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxiv-test-'));
    base = await startNode(dataDir);
  }
  // The first admin comes from ADMIN_EMAIL / ADMIN_PASSWORD; the other users are created through the API
  const a = client();
  assert.equal((await a.login('admin@test.in', 'Passw0rd!')).status, 200, 'admin bootstrap');
  for (const [name, email, role] of [['Sam Sales', 'sales@test.in', 'sales'], ['Rita Recruiter', 'rec@test.in', 'recruiter'], ['Fin Ance', 'fin@test.in', 'finance']]) {
    assert.equal((await a.post('/api/users', { name, email, role, password: 'Passw0rd!' })).status, 201);
  }
  await a.patch(`/api/users/${(await a.get('/api/auth/me')).data.user.id}`, { name: 'Admin' });
});

test.after(() => {
  for (const s of servers) s.kill();
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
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
  // An admin password reset unlocks the account
  const admin = await as('admin@test.in');
  assert.equal((await admin.patch(`/api/users/${await userId('fin@test.in')}`, { password: 'Passw0rd!' })).status, 200);
  assert.equal((await x.login('fin@test.in', 'Passw0rd!')).status, 200);
});

test('csrf header required for writes', async () => {
  const c = await as('admin@test.in');
  const res = await c.post('/api/clients', { name: 'X' }, { 'X-Oxiv-Request': '0' });
  assert.equal(res.status, 403);
});

test('role permissions are enforced', async () => {
  const rec = await as('rec@test.in');
  assert.equal((await rec.post('/api/deals', { title: 't', org_name: 'o' })).status, 403);
  assert.equal((await rec.get('/api/invoices')).status, 403);
  assert.equal((await rec.post('/api/users', {})).status, 403);
  assert.equal((await rec.get('/api/clients')).status, 200);

  const fin = await as('fin@test.in');
  assert.equal((await fin.post('/api/candidates', { name: 'a', phone: '9876543210' })).status, 403);
  assert.equal((await fin.get('/api/candidates')).status, 200);
});

test('end-to-end: lead → won → job → pipeline → interview → join → invoice → paid', async () => {
  const sales = await as('sales@test.in');
  const rec = await as('rec@test.in');
  const fin = await as('fin@test.in');
  const admin = await as('admin@test.in');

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
  const recId = await userId('rec@test.in');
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
  const up = await rec.put(`/api/candidates/${cand.data.id}/resume`, new TextEncoder().encode('%PDF-1.4 test'), { 'Content-Type': 'application/octet-stream', 'X-Filename': 'priya cv.pdf' });
  assert.equal(up.status, 200);
  const bad = await rec.put(`/api/candidates/${cand.data.id}/resume`, new TextEncoder().encode('x'), { 'Content-Type': 'application/octet-stream', 'X-Filename': 'evil.exe' });
  assert.equal(bad.status, 400);
  const dl = await rec.get(`/api/candidates/${cand.data.id}/resume`);
  assert.equal(dl.status, 200);
  assert.equal(new TextDecoder().decode(dl.data), '%PDF-1.4 test');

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
  const s = await as('sales@test.in');
  const d = await s.post('/api/deals', { title: 'Dental chain', org_name: 'Smile Co' });
  const t = await s.post('/api/activities', { entity_type: 'deal', entity_id: d.data.id, kind: 'task', body: 'Call back', due_at: today() + 'T09:00' });
  assert.equal(t.status, 201);
  const tasks = await s.get('/api/tasks');
  assert.equal(tasks.data[0].entity_label, 'Smile Co');
  await s.patch(`/api/activities/${t.data.id}`, { done: true });
  assert.equal((await s.get('/api/tasks')).data.length, 0);
  const r = await as('rec@test.in');
  assert.equal((await r.patch(`/api/activities/${t.data.id}`, { done: false })).status, 403);
});

test('call logs', async () => {
  const r = await as('rec@test.in');
  assert.equal((await r.put('/api/calls', { calls_made: 10, connected: 12 })).status, 400);
  assert.equal((await r.put('/api/calls', { calls_made: 60, connected: 30, interested: 8 })).status, 200);
  assert.equal((await r.put('/api/calls', { calls_made: 70, connected: 30, interested: 8 })).status, 200);
  const mine = await r.get('/api/calls');
  assert.equal(mine.data.rows.length, 1);
  assert.equal(mine.data.rows[0].calls_made, 70);
});

test('csv import and export', async () => {
  const a = await as('admin@test.in');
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
  const admin = await as('admin@test.in');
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
  const fin = await as('fin@test.in');
  const admin = await as('admin@test.in');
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

test('user management', async () => {
  const a = await as('admin@test.in');
  assert.equal((await a.post('/api/users', { name: 'New', email: 'n@test.in', role: 'recruiter', password: '123' })).status, 400);
  const u = await a.post('/api/users', { name: 'New', email: 'n@test.in', role: 'recruiter', password: 'Recruit3r!' });
  assert.equal(u.status, 201);
  const n = client();
  assert.equal((await n.login('n@test.in', 'Recruit3r!')).status, 200);
  await a.patch(`/api/users/${u.data.id}`, { active: false });
  assert.equal((await n.get('/api/auth/me')).status, 401, 'deactivated user session is revoked');
  const selfId = (await a.get('/api/auth/me')).data.user.id;
  assert.equal((await a.patch(`/api/users/${selfId}`, { role: 'sales' })).status, 400);
  const audit = await a.get('/api/audit');
  assert.ok(audit.data.length > 0);
});

test('large resumes are stored and returned intact', async () => {
  const r = await as('rec@test.in');
  const cand = await r.post('/api/candidates', { name: 'Big File', phone: '9333300000' });
  const pdf = crypto.randomBytes(3 * 1024 * 1024 + 12345);
  pdf.set(new TextEncoder().encode('%PDF-1.7'), 0);
  const up = await r.put(`/api/candidates/${cand.data.id}/resume`, new Uint8Array(pdf), { 'Content-Type': 'application/pdf', 'X-Filename': 'big.pdf' });
  assert.equal(up.status, 200);
  const dl = await r.get(`/api/candidates/${cand.data.id}/resume`);
  assert.equal(dl.data.length, pdf.length);
  assert.ok(Buffer.from(dl.data).equals(pdf), 'same bytes back');
  // Replacing it works, and an oversized file is refused
  await r.put(`/api/candidates/${cand.data.id}/resume`, new TextEncoder().encode('%PDF small'), { 'X-Filename': 'small.pdf' });
  assert.equal((await r.get(`/api/candidates/${cand.data.id}/resume`)).data.length, 10);
  const huge = await r.put(`/api/candidates/${cand.data.id}/resume`, new Uint8Array(9 * 1024 * 1024), { 'X-Filename': 'huge.pdf' });
  assert.equal(huge.status, 413);
});

test('import in parts (as the web app sends it) and update existing', async () => {
  const a = await as('admin@test.in');
  const header = ['Name', 'Phone', 'Specialty', 'Experience'];
  const rows = Array.from({ length: 450 }, (_, i) => [`Bulk ${i}`, String(9400000000 + i), 'Staff Nurse', String(1 + (i % 10))]);
  rows.push(['Dup', String(9400000000), '', '']); // same phone as the first row
  const res = await a.post('/api/candidates/import', { rows: [header, ...rows], first_row: 2 });
  assert.equal(res.status, 200);
  assert.equal(res.data.created, 450);
  assert.equal(res.data.skipped, 1);
  assert.match(res.data.errors[0], /^Row 452: same phone/);
  const upd = await a.post('/api/candidates/import', { rows: [header, ['Bulk Zero', '9400000000', 'ICU Nurse', '']], update_existing: true });
  assert.equal(upd.data.updated, 1);
  const found = (await a.get('/api/candidates?q=9400000000')).data.rows[0];
  assert.equal(found.name, 'Bulk Zero');
  assert.equal(found.specialty, 'ICU Nurse');
  assert.equal(found.experience_years, 1, 'blank cells keep the existing value');
  assert.equal((await a.post('/api/candidates/import', { rows: [header, ...rows, ...rows] })).status, 400, 'too many rows at once');
});

test('invoices raised at the same moment get different numbers', async () => {
  const fin = await as('fin@test.in');
  const admin = await as('admin@test.in');
  const cl = await admin.post('/api/clients', { name: 'Parallel Clinic', state: 'Telangana' });
  const made = await Promise.all(Array.from({ length: 8 }, () =>
    fin.post('/api/invoices', { client_id: cl.data.id, type: 'regular', items: [{ description: 'Fee', amount: 1000 }, { description: 'Extra', amount: 1 }] })));
  assert.ok(made.every((m) => m.status === 201));
  const numbers = await Promise.all(made.map(async (m) => (await fin.get(`/api/invoices/${m.data.id}`)).data));
  assert.equal(new Set(numbers.map((n) => n.number)).size, 8);
  assert.ok(numbers.every((n) => n.items.length === 2 && n.subtotal === 1001));
});

test('a deal won with a new organisation creates the client and contact', async () => {
  const s = await as('sales@test.in');
  const d = await s.post('/api/deals', { title: 'Lab techs', org_name: 'Brand New Labs', contact_name: 'Ms Iyer', phone: '9555512345', stage: 'won' });
  assert.equal(d.status, 201);
  const deal = (await s.get(`/api/deals/${d.data.id}`)).data;
  assert.equal(deal.client_name, 'Brand New Labs');
  const cl = (await s.get(`/api/clients/${deal.client_id}`)).data;
  assert.equal(cl.contacts[0].name, 'Ms Iyer');
});

test('Node: older databases are upgraded, and old passwords still work', { skip: !onNode && 'Node.js only' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxiv-old-'));
  try {
    // A database from version 1: no invoice type column, scrypt password hashes
    const old = new DatabaseSync(path.join(dir, 'oxiv.db'));
    old.exec(SCHEMA.replace(/\n\s*type\s+TEXT NOT NULL DEFAULT 'gst'[^\n]*/, ''));
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync('OldPassw0rd', salt, 64, { N: 16384, r: 8, p: 1 });
    old.prepare("INSERT INTO users (name, email, role, password_hash) VALUES ('Old Admin', 'old@test.in', 'admin', ?)")
      .run(`scrypt$${salt.toString('hex')}$${hash.toString('hex')}`);
    old.exec(`INSERT INTO clients (id, name) VALUES (1, 'Old Client');
      INSERT INTO invoices (number, client_id, issue_date, due_date, subtotal, total) VALUES ('OXIV/2026-27/0001', 1, '2026-12-01', '2026-12-31', 100, 118);`);
    old.close();

    const saved = base;
    base = await startNode(dir);
    try {
      const a = client();
      assert.equal((await a.login('old@test.in', 'OldPassw0rd')).status, 200);
      const list = (await a.get('/api/invoices')).data;
      assert.equal(list[0].type, 'gst');
      assert.equal((await a.get('/api/settings')).data.regular_invoice_prefix, 'OXIV-INV');
      const inv = await a.post('/api/invoices', { client_id: 1, items: [{ description: 'x', amount: 10 }] });
      assert.match((await a.get(`/api/invoices/${inv.data.id}`)).data.number, /\/0002$/);
    } finally {
      base = saved;
    }
    const check = new DatabaseSync(path.join(dir, 'oxiv.db'));
    assert.match(check.prepare("SELECT password_hash FROM users WHERE email = 'old@test.in'").get().password_hash, /^pbkdf2\$/, 'upgraded at sign-in');
    check.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('email: off by default', async () => {
  const a = await as('admin@test.in');
  if (!onNode) return; // the emulator may be started with email settings
  assert.equal((await a.get('/api/settings')).data.email_ready, false);
  assert.equal((await a.post('/api/settings/test-email')).status, 400);
});

test('Node: sign-in and lockout alert emails', { skip: !onNode && 'Node.js only' }, async () => {
  // A stand-in for the Resend API that records what it receives
  const received = [];
  let failNext = false;
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (failNext) {
        failNext = false;
        res.writeHead(422, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ message: 'The from address is not verified' }));
      }
      received.push({ auth: req.headers.authorization, ...JSON.parse(body) });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"id":"x"}');
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxiv-mail-'));
  const saved = base;
  try {
    base = await startNode(dir, { RESEND_API_KEY: 're_test_key', RESEND_API_URL: `http://127.0.0.1:${fake.address().port}/emails`, MAIL_FROM: 'Oxiv <alerts@oxivhr.com>' });
    const waitFor = async (n) => {
      for (let i = 0; i < 50 && received.length < n; i++) await new Promise((r) => setTimeout(r, 50));
      assert.equal(received.length, n);
    };
    const admin = client();
    await admin.login('admin@test.in', 'Passw0rd!');
    assert.equal(received.length, 0, 'no recipients yet, so no email');
    assert.equal((await admin.get('/api/settings')).data.email_ready, true);
    assert.equal((await admin.post('/api/settings/test-email')).status, 400, 'needs recipients first');
    assert.equal((await admin.put('/api/settings', { login_alert_emails: 'owner@oxiv.in, not-an-email' })).status, 400);
    const saved1 = await admin.put('/api/settings', { login_alert_emails: 'Owner@Oxiv.in; ops@oxiv.in' });
    assert.equal(saved1.data.login_alert_emails, 'owner@oxiv.in, ops@oxiv.in');

    // Every successful sign-in sends one email
    const rec = await admin.post('/api/users', { name: 'Rita <b>R</b>', email: 'rita@test.in', role: 'recruiter', password: 'Passw0rd!' });
    const r = client();
    assert.equal((await r.login('rita@test.in', 'Passw0rd!')).status, 200);
    await waitFor(1);
    const m = received[0];
    assert.equal(m.auth, 'Bearer re_test_key');
    assert.equal(m.from, 'Oxiv <alerts@oxivhr.com>');
    assert.deepEqual(m.to, ['owner@oxiv.in', 'ops@oxiv.in']);
    assert.match(m.subject, /^Sign-in: Rita <b>R<\/b> \(recruiter\)/);
    assert.match(m.html, /Rita &lt;b&gt;R&lt;\/b&gt;/, 'names are escaped in the HTML');
    assert.match(m.text, /Email: rita@test\.in/);
    assert.match(m.text, /Time: .* IST/);

    // Wrong passwords send nothing until the account locks; then one lockout email
    const x = client();
    for (let i = 0; i < 4; i++) await x.login('rita@test.in', 'wrong1234');
    await new Promise((res) => setTimeout(res, 200));
    assert.equal(received.length, 1);
    await x.login('rita@test.in', 'wrong1234');
    await waitFor(2);
    assert.match(received[1].subject, /^Account locked: rita@test\.in/);
    assert.equal((await x.login('nobody@test.in', 'wrong1234')).status, 401);

    // Test email, and a clear message when the email service refuses
    assert.equal((await admin.post('/api/settings/test-email')).status, 200);
    await waitFor(3);
    assert.match(received[2].subject, /^Test email/);
    failNext = true;
    const bad = await admin.post('/api/settings/test-email');
    assert.equal(bad.status, 502);
    assert.match(bad.data.error, /not verified/);

    // A failing email never blocks sign-in
    failNext = true;
    assert.equal((await client().login('admin@test.in', 'Passw0rd!')).status, 200);
    assert.ok(rec.data.id);
  } finally {
    base = saved;
    fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
