// Database adapter for Node.js, using the built-in node:sqlite module.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const norm = (params) => params.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v));

export function openSqlite(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA foreign_keys = ON;');
  if (file !== ':memory:') raw.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');

  const exec = (s) => {
    const r = raw.prepare(s.sql).run(...norm(s.params || []));
    return { lastId: Number(r.lastInsertRowid), changes: Number(r.changes) };
  };

  return {
    raw,
    async get(sql, ...params) { return raw.prepare(sql).get(...norm(params)); },
    async all(sql, ...params) { return raw.prepare(sql).all(...norm(params)); },
    async run(sql, ...params) { return exec({ sql, params }); },
    async batch(stmts) {
      if (!stmts.length) return [];
      raw.exec('BEGIN IMMEDIATE');
      try {
        const out = stmts.map(exec);
        raw.exec('COMMIT');
        return out;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
    close() { raw.close(); },
  };
}
