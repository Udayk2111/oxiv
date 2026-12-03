// Shared helpers. Platform-neutral: runs on Node.js and on Cloudflare Workers.

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra; // extra fields added to the JSON error body
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Normalise an Indian phone number to its 10 digits where possible. */
export function normPhone(v) {
  if (v == null) return v;
  let d = String(v).replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}

/**
 * Validate and clean a request body against a field spec.
 * spec: { field: { type, required, max, values, min } }
 * With partial=true (PATCH), missing fields are skipped instead of required.
 */
export function clean(body, spec, { partial = false } = {}) {
  body = body || {};
  const out = {};
  for (const [key, rule] of Object.entries(spec)) {
    const has = Object.prototype.hasOwnProperty.call(body, key);
    let v = body[key];
    if (!has || v === undefined) {
      if (partial) continue;
      if (rule.required) throw new HttpError(400, `${rule.label || key} is required`);
      if ('default' in rule) out[key] = rule.default;
      continue;
    }
    if (v === '' || v === null) {
      if (rule.required) throw new HttpError(400, `${rule.label || key} is required`);
      out[key] = rule.type === 'bool' ? 0 : null;
      continue;
    }
    const name = rule.label || key;
    switch (rule.type) {
      case 'string':
      case 'text': {
        v = String(v).trim();
        const max = rule.max || (rule.type === 'text' ? 5000 : 200);
        if (v.length > max) throw new HttpError(400, `${name} is too long (max ${max})`);
        if (rule.required && !v) throw new HttpError(400, `${name} is required`);
        break;
      }
      case 'email':
        v = String(v).trim().toLowerCase();
        if (!EMAIL_RE.test(v) || v.length > 200) throw new HttpError(400, `${name} is not a valid email`);
        break;
      case 'phone':
        v = normPhone(v);
        if (v.length < 10 || v.length > 13) throw new HttpError(400, `${name} must be a valid phone number`);
        break;
      case 'number':
      case 'int': {
        const n = Number(v);
        if (!Number.isFinite(n)) throw new HttpError(400, `${name} must be a number`);
        if (rule.type === 'int' && !Number.isInteger(n)) throw new HttpError(400, `${name} must be a whole number`);
        if (rule.min != null && n < rule.min) throw new HttpError(400, `${name} must be at least ${rule.min}`);
        if (rule.maxValue != null && n > rule.maxValue) throw new HttpError(400, `${name} must be at most ${rule.maxValue}`);
        v = n;
        break;
      }
      case 'bool':
        v = v === true || v === 1 || v === '1' || v === 'true' || v === 'on' ? 1 : 0;
        break;
      case 'date':
        v = String(v).trim();
        if (!DATE_RE.test(v)) throw new HttpError(400, `${name} must be a date (YYYY-MM-DD)`);
        break;
      case 'datetime':
        v = String(v).trim().replace(' ', 'T');
        if (!DATETIME_RE.test(v)) throw new HttpError(400, `${name} must be a date and time`);
        if (v.length === 16) v += ':00';
        break;
      case 'enum':
        v = String(v);
        if (!rule.values.includes(v)) throw new HttpError(400, `${name} must be one of: ${rule.values.join(', ')}`);
        break;
      default:
        throw new Error(`Unknown rule type ${rule.type}`);
    }
    out[key] = v;
  }
  return out;
}

// ---- Database helpers -------------------------------------------------------
// The database object (see src/node/sqlite.js and src/cloudflare.js) is async:
//   get(sql, ...params), all(sql, ...params), run(sql, ...params) -> { lastId, changes },
//   batch([stmt, ...]) runs statements atomically (all or nothing).
// Multi-step writes are built as statement lists and sent as one batch. A later
// statement refers to a row inserted earlier in the same batch with lastId(table).

/** A fragment of SQL used as a value, e.g. raw("datetime('now')"). */
export class Raw {
  constructor(sql) { this.sql = sql; }
}
export const raw = (sql) => new Raw(sql);
/** The id of the row most recently inserted into `table` (valid inside a batch). */
export const lastId = (table) => raw(`(SELECT MAX(id) FROM ${table})`);
export const NOW = raw("datetime('now')");

export const stmt = (sql, ...params) => ({ sql, params });

function placeholders(values) {
  const params = [];
  const sql = values.map((v) => {
    if (v instanceof Raw) return v.sql;
    params.push(v === undefined ? null : v);
    return '?';
  });
  return { sql, params };
}

export function insertStmt(table, obj) {
  const keys = Object.keys(obj);
  const { sql, params } = placeholders(keys.map((k) => obj[k]));
  return stmt(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${sql.join(', ')})`, ...params);
}

export function updateStmt(table, id, obj, { touch = false } = {}) {
  const keys = Object.keys(obj);
  const { sql, params } = placeholders(keys.map((k) => obj[k]));
  const sets = keys.map((k, i) => `${k} = ${sql[i]}`);
  if (touch) sets.push("updated_at = datetime('now')");
  if (!sets.length) return null;
  const idPh = placeholders([id]);
  return stmt(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ${idPh.sql[0]}`, ...params, ...idPh.params);
}

export function auditStmt(userId, action, entity, entityId, details) {
  return insertStmt('audit_log', {
    user_id: userId ?? null, action, entity: entity ?? null, entity_id: entityId ?? null,
    details: details == null ? null : JSON.stringify(details),
  });
}

/** Run a list of statements atomically. Null entries are skipped. */
export const batch = (db, list) => db.batch(list.filter(Boolean));

export const audit = (db, ...args) => db.batch([auditStmt(...args)]);

export async function insert(db, table, obj) {
  const s = insertStmt(table, obj);
  return (await db.run(s.sql, ...s.params)).lastId;
}

export async function update(db, table, id, obj, opts) {
  const s = updateStmt(table, id, obj, opts);
  if (!s) return 0;
  return (await db.run(s.sql, ...s.params)).changes;
}

export async function mustGet(db, sql, ...params) {
  const row = await db.get(sql, ...params);
  if (!row) throw new HttpError(404, 'Not found');
  return row;
}

export function intParam(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'Invalid id');
  return n;
}

/** Minimal RFC-4180 CSV parser. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  text = String(text).replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

export function toCsv(rows, columns) {
  const esc = (v) => {
    if (v == null) return '';
    let s = String(v);
    // Neutralise spreadsheet formula injection
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map(esc).join(',')];
  for (const r of rows) lines.push(columns.map((c) => esc(r[c])).join(','));
  return lines.join('\r\n');
}

// Business dates are in India Standard Time. SQL timestamps are stored in UTC;
// use date(col, '+330 minutes') in queries to get the IST date.
const IST_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
export const today = () => IST_FMT.format(new Date());
export function addDays(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
}
export const round2 = (n) => Math.round(n * 100) / 100;

export const randomHex = (bytes = 8) => [...crypto.getRandomValues(new Uint8Array(bytes))]
  .map((b) => b.toString(16).padStart(2, '0')).join('');
