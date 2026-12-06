// Database setup: creates tables, upgrades older databases, adds default settings,
// and creates the first admin account. Runs once when the app starts.
import { SCHEMA } from './schema.js';
import { hashPassword, validatePassword } from './auth.js';
import { stmt } from './util.js';

const SCHEMA_VERSION = '3'; // raise when tables or default settings change

export const DEFAULT_SETTINGS = {
  company_name: 'Oxiv HR & Recruitment Services',
  company_address: 'Hyderabad, Telangana',
  company_state: 'Telangana',
  company_gstin: '',
  company_email: '',
  company_phone: '',
  invoice_prefix: 'OXIV',
  regular_invoice_prefix: 'OXIV-INV',
  gst_rate: '18',
  bank_details: '',
  default_fee_percent: '8.33',
  login_alert_emails: '',
};

/** Split a SQL script into statements (the schema has no semicolons inside strings). */
export function splitSql(sql) {
  return sql.replace(/--[^\n]*/g, '').split(';').map((s) => s.trim()).filter(Boolean);
}

/** Settings visible to the app. Keys starting with "_" are internal. */
export async function getSettings(db) {
  const out = {};
  for (const r of await db.all('SELECT key, value FROM settings')) if (!r.key.startsWith('_')) out[r.key] = r.value;
  return out;
}

async function ensureSchema(db) {
  let version = null;
  try {
    version = (await db.get("SELECT value FROM settings WHERE key = '_schema_version'"))?.value;
  } catch { /* new database: no tables yet */ }
  if (version === SCHEMA_VERSION) return;
  await db.batch(splitSql(SCHEMA).map((sql) => stmt(sql)));
  await migrate(db);
  await db.batch([
    ...Object.entries(DEFAULT_SETTINGS).map(([k, v]) => stmt('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', k, v)),
    stmt("INSERT INTO settings (key, value) VALUES ('_schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", SCHEMA_VERSION),
  ]);
}

/** Upgrade databases created by earlier versions. Each step is safe to re-run. */
async function migrate(db) {
  const hasColumn = async (table, col) => (await db.all(`PRAGMA table_info(${table})`)).some((c) => c.name === col);
  if (!(await hasColumn('invoices', 'type'))) {
    await db.run("ALTER TABLE invoices ADD COLUMN type TEXT NOT NULL DEFAULT 'gst' CHECK (type IN ('gst','regular'))");
  }
}

/**
 * Create the first admin from config.adminEmail / config.adminPassword when there are no users.
 * Returns { created, email } or { problem } explaining why no admin could be created.
 */
async function bootstrapAdmin(db, config) {
  if (await db.get('SELECT 1 FROM users LIMIT 1')) return {};
  const email = String(config.adminEmail || '').trim().toLowerCase();
  const password = config.adminPassword;
  if (!email || !password) {
    return { problem: 'No admin account yet. Set ADMIN_EMAIL and ADMIN_PASSWORD in the app settings, then redeploy.' };
  }
  try {
    validatePassword(password);
  } catch (e) {
    return { problem: `ADMIN_PASSWORD rejected: ${e.message}` };
  }
  try {
    await db.run("INSERT INTO users (name, email, role, title, password_hash) VALUES (?, ?, 'admin', 'Director', ?)",
      'Oxiv Admin', email, await hashPassword(password, config));
  } catch (e) {
    if (!/UNIQUE/i.test(e.message)) throw e; // another request created it at the same moment
  }
  return { created: true, email };
}

export async function ensureReady(db, config) {
  await ensureSchema(db);
  return bootstrapAdmin(db, config);
}
