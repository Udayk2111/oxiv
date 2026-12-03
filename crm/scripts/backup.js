// Consistent online backup of the SQLite database (safe while the server runs).
// For the Node.js server only. On Cloudflare, D1 keeps its own 30-day history ("Time Travel").
// Usage: npm run backup            -> backups/oxiv-YYYY-MM-DDTHH-MM.db
// Schedule daily with cron, e.g.:  15 2 * * * cd /opt/oxiv && npm run backup
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.resolve(process.env.DATA_DIR || path.join(root, 'data'));
const outDir = path.resolve(process.env.BACKUP_DIR || path.join(root, 'backups'));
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
