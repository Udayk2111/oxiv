'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DEFAULT_SETTINGS = {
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
};

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  migrate(db);
  const ins = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
  return db;
}

/** Upgrade databases created by earlier versions. Each step is safe to re-run. */
function migrate(db) {
  const hasColumn = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
  if (!hasColumn('invoices', 'type')) {
    db.exec("ALTER TABLE invoices ADD COLUMN type TEXT NOT NULL DEFAULT 'gst' CHECK (type IN ('gst','regular'))");
  }
}

/** Run fn inside a transaction; rolls back on throw. */
function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function getSettings(db) {
  const out = {};
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
  return out;
}

module.exports = { openDb, tx, getSettings };
