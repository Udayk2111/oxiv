// Database schema (SQLite / Cloudflare D1). Every statement is safe to re-run.
export const SCHEMA = `CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone         TEXT,
  role          TEXT NOT NULL CHECK (role IN ('admin','sales','recruiter','finance')),
  title         TEXT,
  password_hash TEXT NOT NULL,
  active        INTEGER NOT NULL DEFAULT 1,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until  TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- Client accounts (hospitals, clinics, labs, dental chains)
CREATE TABLE IF NOT EXISTS clients (
  id                  INTEGER PRIMARY KEY,
  name                TEXT NOT NULL,
  type                TEXT,
  city                TEXT,
  state               TEXT,
  address             TEXT,
  gstin               TEXT,
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('prospect','active','inactive')),
  owner_id            INTEGER REFERENCES users(id) ON DELETE SET NULL,
  engagement_model    TEXT CHECK (engagement_model IN ('permanent','contract','both')),
  fee_percent         REAL,
  fixed_fee           REAL,
  guarantee_days      INTEGER DEFAULT 90,
  payment_terms_days  INTEGER DEFAULT 30,
  agreement_expiry    TEXT,
  notes               TEXT,
  created_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contacts (
  id          INTEGER PRIMARY KEY,
  client_id   INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  designation TEXT,
  phone       TEXT,
  email       TEXT
);

-- Sales pipeline (leads and deals live in one table; "new" stage = lead)
CREATE TABLE IF NOT EXISTS deals (
  id             INTEGER PRIMARY KEY,
  title          TEXT NOT NULL,
  org_name       TEXT NOT NULL,
  client_id      INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  contact_name   TEXT,
  phone          TEXT,
  email          TEXT,
  city           TEXT,
  source         TEXT,
  stage          TEXT NOT NULL DEFAULT 'new'
                 CHECK (stage IN ('new','contacted','meeting','proposal','negotiation','won','lost')),
  value          REAL DEFAULT 0,
  expected_close TEXT,
  owner_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  lost_reason    TEXT,
  notes          TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Activities and follow-up tasks attached to any record
CREATE TABLE IF NOT EXISTS activities (
  id          INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('deal','client','candidate','job','application')),
  entity_id   INTEGER NOT NULL,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('note','call','meeting','email','whatsapp','task')),
  body        TEXT NOT NULL,
  due_at      TEXT,
  done        INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_activities_entity ON activities(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_activities_due ON activities(user_id, done, due_at);

CREATE TABLE IF NOT EXISTS candidates (
  id                    INTEGER PRIMARY KEY,
  name                  TEXT NOT NULL,
  phone                 TEXT NOT NULL,
  email                 TEXT,
  specialty             TEXT,
  qualification         TEXT,
  experience_years      REAL,
  current_location      TEXT,
  preferred_locations   TEXT,
  council_reg_no        TEXT,
  council_reg_valid_till TEXT,
  current_ctc           REAL,
  expected_ctc          REAL,
  notice_days           INTEGER,
  source                TEXT,
  status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','placed','inactive','blacklisted')),
  consent               INTEGER NOT NULL DEFAULT 0,
  resume_file           TEXT,
  resume_name           TEXT,
  notes                 TEXT,
  owner_id              INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_candidates_phone ON candidates(phone);
CREATE INDEX IF NOT EXISTS idx_candidates_email ON candidates(email);
CREATE INDEX IF NOT EXISTS idx_candidates_specialty ON candidates(specialty);

-- Job orders
CREATE TABLE IF NOT EXISTS jobs (
  id               INTEGER PRIMARY KEY,
  client_id        INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  deal_id          INTEGER REFERENCES deals(id) ON DELETE SET NULL,
  title            TEXT NOT NULL,
  category         TEXT,
  specialty        TEXT,
  qualification    TEXT,
  experience_min   REAL,
  experience_max   REAL,
  location         TEXT,
  salary_min       REAL,
  salary_max       REAL,
  openings         INTEGER NOT NULL DEFAULT 1,
  shift            TEXT,
  engagement_model TEXT NOT NULL DEFAULT 'permanent' CHECK (engagement_model IN ('permanent','contract')),
  urgent           INTEGER NOT NULL DEFAULT 0,
  status           TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','on_hold','filled','cancelled')),
  is_public        INTEGER NOT NULL DEFAULT 1,
  description      TEXT,
  created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS job_assignees (
  job_id  INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (job_id, user_id)
);

-- A candidate in a job's pipeline
CREATE TABLE IF NOT EXISTS applications (
  id               INTEGER PRIMARY KEY,
  job_id           INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  candidate_id     INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  stage            TEXT NOT NULL DEFAULT 'sourced'
                   CHECK (stage IN ('sourced','screened','submitted','interview','selected','offered','joined','rejected','dropped')),
  recruiter_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  rejection_reason TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (job_id, candidate_id)
);
CREATE INDEX IF NOT EXISTS idx_applications_stage ON applications(stage);

CREATE TABLE IF NOT EXISTS stage_history (
  id             INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  from_stage     TEXT,
  to_stage       TEXT NOT NULL,
  user_id        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  note           TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS interviews (
  id             INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  scheduled_at   TEXT NOT NULL,
  round          TEXT,
  mode           TEXT NOT NULL DEFAULT 'in_person' CHECK (mode IN ('in_person','video','phone')),
  location       TEXT,
  status         TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','no_show','cancelled')),
  outcome        TEXT CHECK (outcome IN ('selected','rejected','on_hold')),
  feedback       TEXT,
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_interviews_when ON interviews(scheduled_at);

CREATE TABLE IF NOT EXISTS placements (
  id              INTEGER PRIMARY KEY,
  application_id  INTEGER NOT NULL UNIQUE REFERENCES applications(id) ON DELETE CASCADE,
  annual_ctc      REAL NOT NULL,
  joining_date    TEXT,
  fee_amount      REAL NOT NULL DEFAULT 0,
  guarantee_until TEXT,
  status          TEXT NOT NULL DEFAULT 'offered' CHECK (status IN ('offered','joined','dropped','replaced')),
  notes           TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS invoices (
  id           INTEGER PRIMARY KEY,
  number       TEXT NOT NULL UNIQUE,
  type         TEXT NOT NULL DEFAULT 'gst' CHECK (type IN ('gst','regular')),
  client_id    INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  placement_id INTEGER REFERENCES placements(id) ON DELETE SET NULL,
  issue_date   TEXT NOT NULL,
  due_date     TEXT NOT NULL,
  subtotal     REAL NOT NULL,
  cgst         REAL NOT NULL DEFAULT 0,
  sgst         REAL NOT NULL DEFAULT 0,
  igst         REAL NOT NULL DEFAULT 0,
  total        REAL NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','paid','cancelled')),
  paid_on      TEXT,
  notes        TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS invoice_items (
  id          INTEGER PRIMARY KEY,
  invoice_id  INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  sac         TEXT DEFAULT '998512',
  amount      REAL NOT NULL
);

-- Recruiter daily calling metrics
CREATE TABLE IF NOT EXISTS call_logs (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  log_date   TEXT NOT NULL,
  calls_made INTEGER NOT NULL DEFAULT 0,
  connected  INTEGER NOT NULL DEFAULT 0,
  interested INTEGER NOT NULL DEFAULT 0,
  notes      TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, log_date)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER,
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  INTEGER,
  details    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity, entity_id);

-- Uploaded files (resumes) when there is no file system, e.g. on Cloudflare.
-- Large files are split into chunks, because a database row is limited to about 2 MB.
CREATE TABLE IF NOT EXISTS files (
  key   TEXT NOT NULL,
  seq   INTEGER NOT NULL,
  data  BLOB NOT NULL,
  PRIMARY KEY (key, seq)
);
`;
