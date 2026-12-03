// Loads realistic demo data through the real API so every business rule applies.
// Usage (your computer):   npm run seed:demo            (refuses if the database already has clients)
//                          npm run seed:demo -- --force
// Against a running app:   BASE_URL=https://... ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run seed:demo
//   (creates the demo users with the admin account, then loads the data). Don't do this on the real system.
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openSqlite } from '../src/node/sqlite.js';
import { ensureReady } from '../src/setup.js';
import { hashPassword } from '../src/auth.js';
import { today, addDays } from '../src/util.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEMO_PASSWORD = 'OxivDemo2026';
const demoUsers = [
  ['Director (Demo)', 'director@demo.oxivhr.com', 'admin', 'Director'],
  ['Kavya Sri', 'kavya@demo.oxivhr.com', 'recruiter', 'Senior Dental Recruiter'],
  ['Rohan Verma', 'rohan@demo.oxivhr.com', 'recruiter', 'Nursing & RMO Recruiter'],
  ['Anil Kumar', 'anil@demo.oxivhr.com', 'sales', 'Business Development Manager'],
  ['Meena Iyer', 'meena@demo.oxivhr.com', 'finance', 'Accounts'],
];
const force = process.argv.includes('--force');
let base;

async function signIn(email, password) {
  const res = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Oxiv-Request': '1' }, body: JSON.stringify({ email, password }) });
  if (!res.ok) throw new Error(`Sign-in as ${email} failed: ${(await res.json()).error}`);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const call = async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'X-Oxiv-Request': '1', Cookie: cookie }, body: body && JSON.stringify(body) });
    const data = await r.json();
    if (!r.ok) throw Object.assign(new Error(`${method} ${url}: ${data.error}`), { status: r.status });
    return data;
  };
  return { get: (u) => call('GET', u), post: (u, b) => call('POST', u, b), patch: (u, b) => call('PATCH', u, b), put: (u, b) => call('PUT', u, b) };
}
const as = (email) => signIn(email, DEMO_PASSWORD);

/** Local mode: add the demo users straight into the database, then start the app on a spare port. */
async function startLocal() {
  const dataDir = path.resolve(process.env.DATA_DIR || path.join(root, 'data'));
  const db = openSqlite(path.join(dataDir, 'oxiv.db'));
  await ensureReady(db, {});
  if ((await db.get('SELECT 1 FROM clients LIMIT 1')) && !force) {
    console.error('Database already has data. Re-run with --force to add demo data anyway.');
    process.exit(1);
  }
  const pw = await hashPassword(DEMO_PASSWORD, { passwordIterations: 100000 });
  for (const [name, email, role, title] of demoUsers) {
    await db.run('INSERT OR IGNORE INTO users (name, email, role, title, password_hash) VALUES (?, ?, ?, ?, ?)', name, email, role, title, pw);
  }
  db.close();
  const port = await new Promise((resolve) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], {
    cwd: root, env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'ignore',
  });
  base = `http://127.0.0.1:${port}/api`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return child; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error('The app did not start');
}

/** Remote mode: create the demo users through the API with the admin account. */
async function prepareRemote() {
  base = process.env.BASE_URL.replace(/\/$/, '') + '/api';
  const admin = await signIn(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
  if ((await admin.get('/clients')).length && !force) {
    console.error('The app already has data. Re-run with --force to add demo data anyway.');
    process.exit(1);
  }
  for (const [name, email, role, title] of demoUsers) {
    try {
      await admin.post('/users', { name, email, role, title, password: DEMO_PASSWORD });
    } catch (e) {
      if (e.status !== 409) throw e;
    }
  }
}

async function seed() {
  const sales = await as('anil@demo.oxivhr.com');
  const kavya = await as('kavya@demo.oxivhr.com');
  const rohan = await as('rohan@demo.oxivhr.com');
  const fin = await as('meena@demo.oxivhr.com');
  const admin = await as('director@demo.oxivhr.com');

  await admin.put('/settings', { company_address: 'Madhapur, Hyderabad, Telangana 500081', company_phone: '+91 83099 72506', bank_details: 'Bank: (add your bank)\nA/c: XXXXXXXXXX\nIFSC: XXXX0000000' });

  // Clients
  const clients = {};
  for (const c of [
    { name: 'Care Hospitals', type: 'Multi-specialty Hospital', city: 'Gachibowli, Hyderabad', state: 'Telangana', fee_percent: 8.33, guarantee_days: 90, engagement_model: 'both' },
    { name: 'Dantam Dental Clinics', type: 'Dental Clinic / Chain', city: 'Gachibowli, Hyderabad', state: 'Telangana', fee_percent: 10, guarantee_days: 60, engagement_model: 'permanent' },
    { name: 'Galaxy Dental', type: 'Dental Clinic / Chain', city: 'Jubilee Hills, Hyderabad', state: 'Telangana', fixed_fee: 40000, engagement_model: 'permanent' },
    { name: 'Sunrise Multispeciality', type: 'Multi-specialty Hospital', city: 'Bengaluru', state: 'Karnataka', fee_percent: 8.33, engagement_model: 'permanent' },
  ]) {
    clients[c.name] = (await sales.post('/clients', { status: 'active', payment_terms_days: 30, agreement_expiry: addDays(today(), 300), ...c })).id;
  }
  await sales.post(`/clients/${clients['Care Hospitals']}/contacts`, { name: 'Dr. Suresh Rao', designation: 'Medical Superintendent', phone: '9848000001' });
  await sales.post(`/clients/${clients['Dantam Dental Clinics']}/contacts`, { name: 'Lakshmi P', designation: 'HR Manager', phone: '9848000002', email: 'hr@example.com' });

  // Deals
  const d1 = await sales.post('/deals', { title: '15 staff nurses – payroll staffing', org_name: 'Yashoda Hospitals', contact_name: 'Ms. Radha', phone: '9848000010', city: 'Secunderabad', source: 'Referral', value: 600000, stage: 'proposal', expected_close: addDays(today(), 10) });
  await sales.post('/activities', { entity_type: 'deal', entity_id: d1.id, kind: 'task', body: 'Follow up on proposal – revised rate card', due_at: today() + 'T11:00' });
  await sales.post('/deals', { title: 'RMOs for night shifts', org_name: 'Medicover Hospitals', city: 'Hitech City', source: 'Cold Call', value: 250000, stage: 'meeting' });
  await sales.post('/deals', { title: 'Dental assistants x4', org_name: 'Smile Studio', city: 'Kondapur', source: 'Website', value: 80000, stage: 'new' });
  await sales.post('/deals', { title: 'Lab technicians', org_name: 'Vijaya Diagnostics', source: 'LinkedIn', value: 150000, stage: 'contacted' });
  await sales.post('/deals', { title: 'Anaesthetist (permanent)', org_name: 'City Nursing Home', source: 'Cold Call', value: 120000, stage: 'lost', lost_reason: 'Went with a competitor on price' });
  const won = await sales.post('/deals', { title: 'ICU nurses & RMO – annual', org_name: 'Care Hospitals', client_id: clients['Care Hospitals'], value: 450000, stage: 'negotiation' });
  await sales.patch(`/deals/${won.id}`, { stage: 'won' });

  // Jobs
  const users = await admin.get('/users');
  const uid = (email) => users.find((u) => u.email === email).id;
  const K = uid('kavya@demo.oxivhr.com');
  const R = uid('rohan@demo.oxivhr.com');
  const job = async (o) => (await sales.post('/jobs', o)).id;
  const jBds = await job({ client_id: clients['Dantam Dental Clinics'], title: 'BDS Resident Dental Surgeon', category: 'dental', qualification: 'BDS with DCI State Registration', experience_min: 1, experience_max: 4, salary_min: 40000, salary_max: 60000, location: 'Gachibowli, Hyderabad', shift: 'Clinic OPD hours', openings: 2, urgent: true, assignee_ids: [K] });
  const jEndo = await job({ client_id: clients['Galaxy Dental'], title: 'MDS Endodontist Specialist', category: 'dental', qualification: 'MDS Endodontics', experience_min: 3, experience_max: 8, salary_min: 75000, salary_max: 120000, location: 'Jubilee Hills, Hyderabad', urgent: true, assignee_ids: [K] });
  const jIcu = await job({ client_id: clients['Care Hospitals'], deal_id: won.id, title: 'ICU Staff Nurse', category: 'nursing', qualification: 'B.Sc Nursing / GNM with TSNC Registration', experience_min: 2, experience_max: 5, salary_min: 30000, salary_max: 45000, location: 'Gachibowli, Hyderabad', shift: 'Rotational', openings: 5, engagement_model: 'permanent', urgent: true, assignee_ids: [R] });
  const jRmo = await job({ client_id: clients['Sunrise Multispeciality'], title: 'Resident Medical Officer (RMO)', category: 'doctors', qualification: 'MBBS with NMC registration', experience_min: 1, experience_max: 4, salary_min: 65000, salary_max: 90000, location: 'Bengaluru', shift: 'Night duty', openings: 2, assignee_ids: [R] });

  // Candidates
  const cand = async (who, o) => (await who.post('/candidates', { consent: true, status: 'active', ...o })).id;
  const c = {
    ananya: await cand(kavya, { name: 'Dr. Ananya Sharma', phone: '9000000101', specialty: 'Dental Surgeon', qualification: 'BDS', experience_years: 2, current_location: 'Kukatpally, Hyderabad', council_reg_no: 'TSDC/2022/1145', council_reg_valid_till: addDays(today(), 700), expected_ctc: 600000, notice_days: 30, source: 'Website' }),
    karthik: await cand(kavya, { name: 'Dr. Karthik Reddy', phone: '9000000102', specialty: 'Dental Surgeon', qualification: 'BDS', experience_years: 3, current_location: 'Ameerpet, Hyderabad', expected_ctc: 660000, notice_days: 15, source: 'Naukri' }),
    sneha: await cand(kavya, { name: 'Dr. Sneha Patil', phone: '9000000103', specialty: 'Endodontist', qualification: 'MDS Endodontics', experience_years: 5, current_location: 'Banjara Hills, Hyderabad', expected_ctc: 1200000, notice_days: 30, source: 'LinkedIn' }),
    priya: await cand(rohan, { name: 'Priya Thomas', phone: '9000000201', specialty: 'ICU Nurse', qualification: 'B.Sc Nursing', experience_years: 3, current_location: 'Miyapur, Hyderabad', council_reg_no: 'TSNC/45512', expected_ctc: 420000, notice_days: 30, source: 'Referral' }),
    divya: await cand(rohan, { name: 'Divya Kumari', phone: '9000000202', specialty: 'ICU Nurse', qualification: 'GNM', experience_years: 4, current_location: 'Kondapur, Hyderabad', expected_ctc: 400000, notice_days: 15, source: 'WhatsApp' }),
    joseph: await cand(rohan, { name: 'Joseph M', phone: '9000000203', specialty: 'Staff Nurse', qualification: 'B.Sc Nursing', experience_years: 2, current_location: 'Secunderabad', expected_ctc: 360000, source: 'Walk-in' }),
    vikram: await cand(rohan, { name: 'Dr. Vikram Reddy', phone: '9000000301', specialty: 'RMO', qualification: 'MBBS', experience_years: 2, current_location: 'Hyderabad', preferred_locations: 'Hyderabad, Bengaluru', council_reg_no: 'NMC/2021/88231', expected_ctc: 1000000, notice_days: 30, source: 'Naukri' }),
    farah: await cand(rohan, { name: 'Dr. Farah Khan', phone: '9000000302', specialty: 'RMO', qualification: 'MBBS', experience_years: 1, current_location: 'Bengaluru', expected_ctc: 840000, source: 'Indeed' }),
  };

  // Pipeline
  const add = async (who, jobId, candId) => (await who.post('/applications', { job_id: jobId, candidate_id: candId })).id;
  const move = (who, id, stage, extra = {}) => who.patch(`/applications/${id}`, { stage, ...extra });

  const a1 = await add(kavya, jBds, c.ananya);
  await move(kavya, a1, 'screened'); await move(kavya, a1, 'submitted');
  await kavya.post('/interviews', { application_id: a1, scheduled_at: addDays(today(), 1) + 'T10:30', mode: 'in_person', location: 'Dantam Dental, Gachibowli', round: 'Clinical round' });
  const a2 = await add(kavya, jBds, c.karthik); await move(kavya, a2, 'screened');
  const a3 = await add(kavya, jEndo, c.sneha); await move(kavya, a3, 'submitted');
  await kavya.post('/interviews', { application_id: a3, scheduled_at: today() + 'T16:00', mode: 'video', location: 'Google Meet', round: 'Director' });

  const a4 = await add(rohan, jIcu, c.priya); await move(rohan, a4, 'submitted');
  const iv = await rohan.post('/interviews', { application_id: a4, scheduled_at: addDays(today(), -3) + 'T11:00', mode: 'in_person', location: 'Care Hospitals' });
  await rohan.patch(`/interviews/${iv.id}`, { outcome: 'selected', feedback: 'Good ventilator handling; can join in 2 weeks' });
  await move(rohan, a4, 'offered', { annual_ctc: 432000 });
  await move(rohan, a4, 'joined', { joining_date: addDays(today(), -1) });
  const a5 = await add(rohan, jIcu, c.divya); await move(rohan, a5, 'submitted');
  await rohan.post('/interviews', { application_id: a5, scheduled_at: addDays(today(), 1) + 'T14:00', mode: 'in_person', location: 'Care Hospitals' });
  const a6 = await add(rohan, jIcu, c.joseph); await move(rohan, a6, 'rejected', { rejection_reason: 'Needs ICU experience' });
  const a7 = await add(rohan, jRmo, c.vikram); await move(rohan, a7, 'screened');
  const a8 = await add(rohan, jRmo, c.farah); await move(rohan, a8, 'submitted');

  await rohan.post('/activities', { entity_type: 'candidate', entity_id: c.vikram, kind: 'task', body: 'Collect NMC certificate and updated CV', due_at: today() + 'T15:00' });
  await kavya.post('/activities', { entity_type: 'candidate', entity_id: c.ananya, kind: 'whatsapp', body: 'Shared interview venue and timing' });

  // Calls
  await kavya.put('/calls', { calls_made: 64, connected: 38, interested: 9, notes: 'BDS profiles for Dantam; 2 MDS leads' });
  await rohan.put('/calls', { calls_made: 72, connected: 41, interested: 12, notes: 'ICU nurse drive – Miyapur & Kondapur' });

  // Finance: invoice the joined ICU nurse
  const pl = (await fin.get('/placements?status=joined'))[0];
  const inv = await fin.post(`/placements/${pl.id}/invoice`, {});
  await fin.patch(`/invoices/${inv.id}`, { status: 'sent' });
  await fin.post('/invoices', { client_id: clients['Sunrise Multispeciality'], issue_date: addDays(today(), -45), items: [{ description: 'Recruitment fee – Staff Nurse (Oct)', amount: 30000 }] })
    .then((r) => fin.patch(`/invoices/${r.id}`, { status: 'sent' }));
  await fin.post('/invoices', { client_id: clients['Galaxy Dental'], type: 'regular', items: [{ description: 'Candidate background verification charges', amount: 6000 }], notes: 'GST not applicable.' });

  console.log('\nDemo data loaded. Sign in with any of these (password: ' + DEMO_PASSWORD + '):');
  for (const [name, email, role] of demoUsers) console.log(`  ${role.padEnd(10)} ${email.padEnd(30)} ${name}`);
}

async function main() {
  const child = process.env.BASE_URL ? await prepareRemote() : await startLocal();
  try {
    await seed();
  } finally {
    child?.kill();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
