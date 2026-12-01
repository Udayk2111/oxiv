/* ==========================================================================
   Oxiv HR - Google Apps Script backend (paste into your Google Sheet)
   --------------------------------------------------------------------------
   This file is NOT loaded by the website. It runs inside Google Sheets and is
   the only place where passwords / the admin key are checked.

   ONE-TIME SETUP
   1. Open the Google Sheet -> Extensions -> Apps Script.
      Replace ALL existing code with this file and click Save.
   2. Project Settings (gear icon) -> Script Properties -> Add:
        ADMIN_KEY     a long passphrase (at least 12 characters). This is the
                      admin portal login. Never put it in the website code.
        NOTIFY_EMAIL  the inbox that should receive new-submission alerts.
   3. In the editor, choose the function "setup" and click Run once.
      Approve the permissions Google asks for (Sheets, Drive, Mail).
   4. Deploy -> Manage deployments -> pencil icon on your EXISTING deployment
      -> Version: "New version" -> Deploy.
      Keep "Execute as: Me" and "Who has access: Anyone".
      Editing the existing deployment keeps the same URL, so the website keeps
      working. After this, the URL no longer returns any candidate data to the
      public.

   Tabs used (created automatically if missing): Candidates, Employers,
   Contact Messages, Employees, Work Logs, Interviews, Jobs.
   If your existing tabs have other names, rename them or edit SHEET_NAMES.
   Columns are matched by header name, so existing columns are kept and any
   missing ones are added at the end.

   To change the job openings on the website, edit the "Jobs" tab
   (set "active" to "no" to hide a job).
   ========================================================================== */

const BACKEND_VERSION = 2;

const SHEET_NAMES = {
  candidates: 'Candidates',
  employers: 'Employers',
  contacts: 'Contact Messages',
  employees: 'Employees',
  worklogs: 'Work Logs',
  interviews: 'Interviews',
  jobs: 'Jobs'
};

const SHEET_FIELDS = {
  candidates: ['timestamp', 'name', 'phone', 'email', 'specialty', 'experience', 'location', 'councilReg', 'bio', 'resumeUrl', 'source', 'stage'],
  employers: ['timestamp', 'placementType', 'hospitalName', 'contactPerson', 'phone', 'email', 'roleRequired', 'count', 'notes'],
  contacts: ['timestamp', 'name', 'phone', 'email', 'message'],
  employees: ['empId', 'name', 'role', 'phone', 'status', 'salt', 'passwordHash', 'createdAt'],
  worklogs: ['date', 'empId', 'name', 'callsMade', 'callsConnected', 'notes', 'updatedAt'],
  interviews: ['id', 'createdAt', 'candName', 'candPhone', 'role', 'clinic', 'time', 'shortlistedBy'],
  jobs: ['title', 'category', 'hospital', 'location', 'experience', 'salary', 'shifts', 'qualification', 'urgent', 'active']
};

const STAGES = ['New', 'Screened', 'Shortlisted', 'Interview Scheduled', 'Selected', 'Joined', 'Rejected'];
const RESUME_TYPES = ['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
const MAX_RESUME_BYTES = 5 * 1024 * 1024;
const TOKEN_HOURS = 12;

/* ---------------------------------------------------------------- setup -- */

function setup() {
  Object.keys(SHEET_NAMES).forEach(getSheet_);
  const props = PropertiesService.getScriptProperties();
  tokenSecret_();
  if (!props.getProperty('RESUME_FOLDER_ID')) {
    props.setProperty('RESUME_FOLDER_ID', DriveApp.createFolder('Oxiv HR - Candidate Resumes').getId());
  }
  if (readRecords_('jobs').length === 0) {
    DEFAULT_JOBS.forEach(job => appendRecord_('jobs', job));
  }
  MailApp.getRemainingDailyQuota(); // triggers the Mail permission prompt
  const key = props.getProperty('ADMIN_KEY') || '';
  Logger.log(key.length >= 12
    ? 'Setup complete. Now deploy a new version (see step 4 at the top).'
    : 'Setup done, but ADMIN_KEY is missing or shorter than 12 characters. Add it in Project Settings -> Script Properties.');
}

const DEFAULT_JOBS = [
  { title: 'BDS Resident Dental Surgeon', category: 'dental', hospital: 'Multi-chair Dental Clinic', location: 'Gachibowli, Hyderabad', experience: '1 - 4 Years', salary: '₹40,000 - ₹60,000 / month', shifts: 'Clinic OPD Hours', qualification: 'BDS with State Dental Council Registration', urgent: 'yes', active: 'yes' },
  { title: 'MDS Endodontist', category: 'dental', hospital: 'Specialty Dental Centre', location: 'Jubilee Hills, Hyderabad', experience: '3 - 8 Years', salary: '₹75,000 - ₹1,20,000 / month', shifts: 'Consultation Hours', qualification: 'MDS Endodontics / Conservative Dentistry', urgent: 'yes', active: 'yes' },
  { title: 'Chairside Dental Assistant', category: 'dental', hospital: 'Dental Clinic Chain', location: 'Madhapur, Hyderabad', experience: '1 - 3 Years', salary: '₹22,000 - ₹32,000 / month', shifts: 'Oxiv Managed Payroll', qualification: 'Diploma in Dental Hygiene / Assisting', urgent: 'no', active: 'yes' },
  { title: 'ICU Staff Nurse', category: 'nursing', hospital: 'Multi-specialty Hospital', location: 'Gachibowli, Hyderabad', experience: '2 - 5 Years', salary: '₹30,000 - ₹45,000 / month', shifts: 'Oxiv Managed Payroll', qualification: 'B.Sc Nursing / GNM with Nursing Council Registration', urgent: 'yes', active: 'yes' },
  { title: 'Resident Medical Officer (RMO)', category: 'doctors', hospital: 'Tertiary Care Hospital', location: 'Jubilee Hills, Hyderabad', experience: '1 - 4 Years', salary: '₹65,000 - ₹90,000 / month', shifts: 'Day / Night Rotation', qualification: 'MBBS with Medical Council Registration', urgent: 'yes', active: 'yes' },
  { title: 'CT / MRI Technologist', category: 'technicians', hospital: 'Super-specialty Hospital', location: 'Gachibowli, Hyderabad', experience: '2 - 6 Years', salary: '₹35,000 - ₹50,000 / month', shifts: 'General Shift', qualification: 'B.Sc Radiography & Imaging Technology', urgent: 'no', active: 'yes' }
];

/* ------------------------------------------------------------- routing -- */

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || '';
  if (action === 'jobs') return json_({ status: 'success', jobs: publicJobs_() });
  // Never return private data from a GET request.
  return json_({ status: 'ok', service: 'oxiv-hr', version: BACKEND_VERSION });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ status: 'error', message: 'Invalid request.' });
  }

  try {
    const action = body.action || 'submit';
    if (action === 'submit') return json_(handleSubmit_(body));
    if (action === 'login') return json_(handleLogin_(body));

    const user = verifyToken_(body.token);
    if (!user) return json_({ status: 'error', code: 'auth', message: 'Session expired. Please log in again.' });

    switch (action) {
      case 'data': return json_(handleData_(user));
      case 'updateStage': return json_(handleUpdateStage_(body));
      case 'logCalls': return json_(handleLogCalls_(user, body));
      case 'addInterview': return json_(handleAddInterview_(user, body));
      case 'deleteInterview': return json_(handleDeleteInterview_(body));
    }

    if (user.role !== 'admin') return json_({ status: 'error', message: 'Admin access required.' });
    switch (action) {
      case 'addEmployee': return json_(handleAddEmployee_(body));
      case 'deleteEmployee': return json_(handleDeleteEmployee_(body));
      case 'importCandidates': return json_(handleImport_(body));
    }
    return json_({ status: 'error', message: 'Unknown action.' });
  } catch (err) {
    console.error(err);
    return json_({ status: 'error', message: 'Server error. Please try again.' });
  }
}

/* --------------------------------------------------- public submissions -- */

function handleSubmit_(b) {
  // Hidden "website" field: real people leave it empty, spam bots fill it.
  if (b.website) return { status: 'success' };

  const type = String(b.type || '');
  if (['candidate', 'employer', 'contact'].indexOf(type) === -1) {
    return { status: 'error', message: 'Unknown form.' };
  }

  const phone = normalizePhone_(b.phone);
  if (!phone) return { status: 'error', message: 'Please enter a valid 10-digit mobile number.' };
  if (!clean_(b.name || b.contactPerson || b.hospitalName)) return { status: 'error', message: 'Please enter your name.' };

  // Max 5 submissions per phone number every 10 minutes.
  const cache = CacheService.getScriptCache();
  const rateKey = 'sub_' + phone;
  const count = Number(cache.get(rateKey) || 0);
  if (count >= 5) return { status: 'error', message: 'Too many submissions. Please try again later or call us.' };
  cache.put(rateKey, String(count + 1), 600);

  const now = new Date();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (type === 'candidate') {
      const rec = {
        timestamp: now,
        name: clean_(b.name),
        phone: phone,
        email: clean_(b.email, 120),
        specialty: clean_(b.specialty),
        experience: clean_(b.experience, 10),
        location: clean_(b.location),
        councilReg: clean_(b.councilReg, 60),
        bio: clean_(b.bio, 2000),
        resumeUrl: '',
        source: clean_(b.source || 'Website', 60),
        stage: 'New'
      };
      if (b.resume && b.resume.data) {
        const saved = saveResume_(b.resume, rec.name, now);
        if (saved.error) return { status: 'error', message: saved.error };
        rec.resumeUrl = saved.url;
      }
      appendRecord_('candidates', rec);
      notify_('New candidate: ' + rec.name + ' (' + rec.specialty + ')', rec);
    } else if (type === 'employer') {
      const rec = {
        timestamp: now,
        placementType: clean_(b.placementType, 60),
        hospitalName: clean_(b.hospitalName),
        contactPerson: clean_(b.contactPerson),
        phone: phone,
        email: clean_(b.email, 120),
        roleRequired: clean_(b.roleRequired),
        count: clean_(b.count, 6),
        notes: clean_(b.notes, 2000)
      };
      appendRecord_('employers', rec);
      notify_('New staffing request: ' + rec.hospitalName + ' - ' + rec.roleRequired, rec);
    } else {
      const rec = {
        timestamp: now,
        name: clean_(b.name),
        phone: phone,
        email: clean_(b.email, 120),
        message: clean_(b.message, 2000)
      };
      appendRecord_('contacts', rec);
      notify_('New website message from ' + rec.name, rec);
    }
  } finally {
    lock.releaseLock();
  }
  return { status: 'success' };
}

function saveResume_(resume, candName, now) {
  const mime = String(resume.mimeType || '');
  if (RESUME_TYPES.indexOf(mime) === -1) return { error: 'Resume must be a PDF or Word document.' };
  const bytes = Utilities.base64Decode(String(resume.data));
  if (bytes.length > MAX_RESUME_BYTES) return { error: 'Resume must be smaller than 5 MB.' };
  const folderId = PropertiesService.getScriptProperties().getProperty('RESUME_FOLDER_ID');
  if (!folderId) return { error: 'Resume upload is not set up yet. Please submit without a file.' };
  const safeName = (candName + '_' + String(resume.name || 'resume'))
    .replace(/[^\w.\- ]+/g, '_').slice(0, 120);
  const stamp = Utilities.formatDate(now, Session.getScriptTimeZone(), 'yyyy-MM-dd_HHmm');
  const blob = Utilities.newBlob(bytes, mime, stamp + '_' + safeName);
  const file = DriveApp.getFolderById(folderId).createFile(blob); // private to the sheet owner
  return { url: file.getUrl() };
}

function publicJobs_() {
  return readRecords_('jobs')
    .filter(j => j.title && !/^(no|false|0)$/i.test(String(j.active || 'yes').trim()))
    .map(j => ({
      title: String(j.title),
      category: String(j.category || '').toLowerCase().trim(),
      hospital: String(j.hospital || ''),
      location: String(j.location || ''),
      experience: String(j.experience || ''),
      salary: String(j.salary || ''),
      shifts: String(j.shifts || ''),
      qualification: String(j.qualification || ''),
      urgent: /^(yes|true|1)$/i.test(String(j.urgent || '').trim())
    }));
}

/* ------------------------------------------------------------- login -- */

function handleLogin_(b) {
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('login_fails') || 0);
  if (fails >= 10) return { status: 'error', message: 'Too many failed attempts. Try again in 15 minutes.' };

  const fail = () => {
    cache.put('login_fails', String(fails + 1), 900);
    Utilities.sleep(800);
    return { status: 'error', message: 'Incorrect login details.' };
  };

  let user = null;
  if (b.role === 'admin') {
    const adminKey = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY') || '';
    if (adminKey.length < 12) return { status: 'error', message: 'ADMIN_KEY is not configured in Script Properties (minimum 12 characters).' };
    if (String(b.key || '') !== adminKey) return fail();
    user = { role: 'admin', empId: 'ADMIN', name: 'Administrator', designation: 'Oxiv HR Admin' };
  } else if (b.role === 'employee') {
    const empId = String(b.empId || '').trim().toUpperCase();
    const emp = readRecords_('employees').find(x => String(x.empId).toUpperCase() === empId && x.status === 'Active');
    if (!emp || hashPassword_(String(emp.salt), String(b.password || '')) !== String(emp.passwordHash)) return fail();
    user = { role: 'employee', empId: emp.empId, name: String(emp.name), designation: String(emp.role) };
  } else {
    return { status: 'error', message: 'Choose a login type.' };
  }
  return { status: 'success', auth: 'ok', version: BACKEND_VERSION, token: makeToken_(user), user: user };
}

function tokenSecret_() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('TOKEN_SECRET');
  if (!secret) {
    secret = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('TOKEN_SECRET', secret);
  }
  return secret;
}

function sign_(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, tokenSecret_()));
}

function makeToken_(user) {
  const payload = Utilities.base64EncodeWebSafe(JSON.stringify({
    role: user.role, empId: user.empId, name: user.name, exp: Date.now() + TOKEN_HOURS * 3600 * 1000
  }));
  return payload + '.' + sign_(payload);
}

function verifyToken_(token) {
  if (!token || String(token).indexOf('.') === -1) return null;
  const parts = String(token).split('.');
  if (parts.length !== 2 || sign_(parts[0]) !== parts[1]) return null;
  let data;
  try {
    data = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString());
  } catch (err) {
    return null;
  }
  if (!data.exp || data.exp < Date.now()) return null;
  if (data.role === 'employee') {
    const emp = readRecords_('employees').find(x => String(x.empId) === data.empId && x.status === 'Active');
    if (!emp) return null; // deleted or disabled accounts lose access immediately
  }
  return data;
}

function hashPassword_(salt, password) {
  let bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + password, Utilities.Charset.UTF_8);
  for (let i = 0; i < 500; i++) {
    bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes);
  }
  return bytes.map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}

/* ------------------------------------------------------ portal actions -- */

function handleData_(user) {
  const today = todayStr_();
  const candidates = readRecords_('candidates').reverse();
  const interviews = readRecords_('interviews').reverse();
  let worklogs = readRecords_('worklogs').filter(l => dateStr_(l.date) === today);
  const result = { status: 'success', user: user, candidates: candidates, interviews: interviews };

  if (user.role === 'admin') {
    result.employers = readRecords_('employers').reverse();
    result.contacts = readRecords_('contacts').reverse();
    result.employees = readRecords_('employees')
      .filter(e => e.status === 'Active')
      .map(e => ({ empId: e.empId, name: e.name, role: e.role, phone: e.phone, status: e.status }));
  } else {
    worklogs = worklogs.filter(l => String(l.empId) === user.empId);
  }
  result.worklogs = worklogs.map(l => Object.assign({}, l, { date: dateStr_(l.date) }));
  return result;
}

function handleUpdateStage_(b) {
  const row = Number(b.row);
  if (STAGES.indexOf(b.stage) === -1 || !(row >= 2)) return { status: 'error', message: 'Invalid stage.' };
  const sh = getSheet_('candidates');
  if (row > sh.getLastRow()) return { status: 'error', message: 'Candidate not found.' };
  const col = headerIndex_(sh)['stage'];
  sh.getRange(row, col + 1).setValue(b.stage);
  return { status: 'success' };
}

function handleLogCalls_(user, b) {
  const today = todayStr_();
  const sh = getSheet_('worklogs');
  const rec = {
    date: today,
    empId: user.empId,
    name: user.name,
    callsMade: Math.max(0, parseInt(b.callsMade, 10) || 0),
    callsConnected: Math.max(0, parseInt(b.callsConnected, 10) || 0),
    notes: clean_(b.notes, 2000),
    updatedAt: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'HH:mm')
  };
  const existing = readRecords_('worklogs').find(l => dateStr_(l.date) === today && String(l.empId) === user.empId);
  if (existing) {
    const idx = headerIndex_(sh);
    const row = sh.getRange(existing._row, 1, 1, sh.getLastColumn()).getValues()[0];
    Object.keys(rec).forEach(k => { row[idx[norm_(k)]] = rec[k]; });
    sh.getRange(existing._row, 1, 1, row.length).setValues([row]);
  } else {
    appendRecord_('worklogs', rec);
  }
  return { status: 'success' };
}

function handleAddInterview_(user, b) {
  const phone = normalizePhone_(b.candPhone);
  if (!phone || !clean_(b.candName)) return { status: 'error', message: 'Enter candidate name and a valid phone number.' };
  appendRecord_('interviews', {
    id: Utilities.getUuid().slice(0, 8),
    createdAt: new Date(),
    candName: clean_(b.candName),
    candPhone: phone,
    role: clean_(b.role),
    clinic: clean_(b.clinic),
    time: clean_(b.time, 60),
    shortlistedBy: user.name + ' (' + user.empId + ')'
  });
  return { status: 'success' };
}

function handleDeleteInterview_(b) {
  const rec = readRecords_('interviews').find(r => String(r.id) === String(b.id));
  if (!rec) return { status: 'error', message: 'Interview not found.' };
  getSheet_('interviews').deleteRow(rec._row);
  return { status: 'success' };
}

function handleAddEmployee_(b) {
  const empId = String(b.empId || '').trim().toUpperCase();
  const password = String(b.password || '');
  if (!/^[A-Z0-9-]{3,20}$/.test(empId)) return { status: 'error', message: 'Employee ID: 3-20 letters, numbers or dashes.' };
  if (password.length < 8) return { status: 'error', message: 'Password must be at least 8 characters.' };
  if (readRecords_('employees').some(e => String(e.empId).toUpperCase() === empId && e.status === 'Active')) {
    return { status: 'error', message: 'Employee ID ' + empId + ' already exists.' };
  }
  const salt = Utilities.getUuid();
  appendRecord_('employees', {
    empId: empId,
    name: clean_(b.name),
    role: clean_(b.role),
    phone: normalizePhone_(b.phone) || clean_(b.phone, 20),
    status: 'Active',
    salt: salt,
    passwordHash: hashPassword_(salt, password),
    createdAt: new Date()
  });
  return { status: 'success' };
}

function handleDeleteEmployee_(b) {
  const empId = String(b.empId || '').toUpperCase();
  const rows = readRecords_('employees').filter(e => String(e.empId).toUpperCase() === empId);
  if (!rows.length) return { status: 'error', message: 'Employee not found.' };
  const sh = getSheet_('employees');
  rows.reverse().forEach(r => sh.deleteRow(r._row));
  return { status: 'success' };
}

function handleImport_(b) {
  const rows = Array.isArray(b.rows) ? b.rows.slice(0, 1000) : [];
  const now = new Date();
  let imported = 0;
  rows.forEach(r => {
    if (!r || !clean_(r.name)) return;
    appendRecord_('candidates', {
      timestamp: now,
      name: clean_(r.name),
      phone: normalizePhone_(r.phone) || clean_(r.phone, 20),
      email: clean_(r.email, 120),
      specialty: clean_(r.specialty),
      experience: clean_(r.experience, 10),
      location: clean_(r.location),
      councilReg: clean_(r.councilReg, 60),
      bio: clean_(r.bio, 2000),
      source: 'CSV import',
      stage: 'New'
    });
    imported++;
  });
  return { status: 'success', imported: imported };
}

/* ------------------------------------------------------------ helpers -- */

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function norm_(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
}

// Trims, limits length and stops spreadsheet formula injection (=, +, -, @).
function clean_(value, max) {
  let s = String(value == null ? '' : value).trim().slice(0, max || 200);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function normalizePhone_(value) {
  let d = String(value || '').replace(/\D/g, '');
  if (d.length === 12 && d.indexOf('91') === 0) d = d.slice(2);
  if (d.length === 11 && d.charAt(0) === '0') d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : '';
}

function todayStr_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function dateStr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(v || '').slice(0, 10);
}

function getSheet_(key) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const name = SHEET_NAMES[key];
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  const fields = SHEET_FIELDS[key];
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, fields.length).setValues([fields]).setFontWeight('bold');
    sh.setFrozenRows(1);
    return sh;
  }
  const idx = headerIndex_(sh);
  const missing = fields.filter(f => !(norm_(f) in idx));
  if (missing.length) {
    sh.getRange(1, sh.getLastColumn() + 1, 1, missing.length).setValues([missing]).setFontWeight('bold');
  }
  return sh;
}

function headerIndex_(sh) {
  const headers = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0];
  const idx = {};
  headers.forEach((h, i) => { if (h !== '' && !(norm_(h) in idx)) idx[norm_(h)] = i; });
  return idx;
}

function appendRecord_(key, obj) {
  const sh = getSheet_(key);
  const idx = headerIndex_(sh);
  const row = new Array(sh.getLastColumn()).fill('');
  Object.keys(obj).forEach(k => {
    const i = idx[norm_(k)];
    if (i !== undefined) row[i] = obj[k];
  });
  sh.appendRow(row);
}

function readRecords_(key) {
  const sh = getSheet_(key);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  const values = sh.getRange(1, 1, lastRow, sh.getLastColumn()).getValues();
  const headers = values[0];
  const tz = Session.getScriptTimeZone();
  const fieldByNorm = {};
  SHEET_FIELDS[key].forEach(f => { fieldByNorm[norm_(f)] = f; });
  return values.slice(1).map((r, i) => {
    const rec = { _row: i + 2 };
    headers.forEach((h, c) => {
      if (h === '') return;
      const field = fieldByNorm[norm_(h)] || String(h);
      if (!(field in rec)) rec[field] = r[c] instanceof Date ? Utilities.formatDate(r[c], tz, 'yyyy-MM-dd HH:mm') : r[c];
    });
    return rec;
  }).filter(rec => Object.keys(rec).some(k => k !== '_row' && rec[k] !== ''));
}

function notify_(subject, rec) {
  const to = PropertiesService.getScriptProperties().getProperty('NOTIFY_EMAIL');
  if (!to) return;
  const lines = Object.keys(rec).map(k => k + ': ' + (rec[k] instanceof Date ? rec[k].toLocaleString() : rec[k]));
  try {
    MailApp.sendEmail(to, '[Oxiv HR] ' + subject, lines.join('\n') + '\n\nOpen the Google Sheet or the admin portal for details.');
  } catch (err) {
    console.error('Mail failed', err);
  }
}
