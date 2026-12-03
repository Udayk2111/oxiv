'use strict';
// Consistent online backup of the SQLite database (safe while the server runs).
// Usage: npm run backup            -> backups/oxiv-YYYY-MM-DDTHH-MM.db
// Schedule daily with cron, e.g.:  15 2 * * * cd /opt/oxiv/crm && npm run backup
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const outDir = path.resolve(process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups'));
const keep = Number(process.env.BACKUP_KEEP || 30);

fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 16).replace(':', '-');
const target = path.join(outDir, `oxiv-${stamp}.db`);
const db = new DatabaseSync(path.join(dataDir, 'oxiv.db'));
db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
db.close();
console.log(`Backup written: ${target}`);
console.log(`Note: resumes are files in ${path.join(dataDir, 'resumes')} – back up that folder too.`);

const old = fs.readdirSync(outDir).filter((f) => /^oxiv-.*\.db$/.test(f)).sort().reverse().slice(keep);
for (const f of old) fs.rmSync(path.join(outDir, f));
