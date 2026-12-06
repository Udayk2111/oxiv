// Oxiv Workspace on Node.js (your computer, or a server/VPS).
// On Cloudflare Pages the same API runs from functions/api/[[path]].js instead.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createHandler, SECURITY_HEADERS, UPLOAD_LIMIT } from './src/web.js';
import { openSqlite } from './src/node/sqlite.js';
import { folderFiles } from './src/node/files.js';
import { validatePassword } from './src/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const production = env.NODE_ENV === 'production';
const dataDir = path.resolve(env.DATA_DIR || path.join(here, 'data'));
const publicDir = path.join(here, 'public');
const port = Number(env.PORT || 3000);
const host = env.HOST || undefined; // e.g. 127.0.0.1 behind a reverse proxy
const trustProxy = Number(env.TRUST_PROXY ?? (production ? 1 : 0)) || 0;

// Passwords saved by earlier versions used scrypt; they still work and are upgraded at next sign-in.
function legacyVerify(password, stored) {
  const [, saltHex, hashHex] = String(stored).split('$');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, actual);
}

let adminPassword = env.ADMIN_PASSWORD;
if (adminPassword) {
  try { validatePassword(adminPassword); } catch (e) {
    console.error(`ADMIN_PASSWORD rejected: ${e.message}`);
    process.exit(1);
  }
} else adminPassword = crypto.randomBytes(9).toString('base64url') + '7a';

const db = openSqlite(path.join(dataDir, 'oxiv.db'));
const config = {
  publicOrigins: (env.PUBLIC_ORIGINS || 'https://oxiv.in,https://www.oxiv.in,https://oxivhr.com,https://www.oxivhr.com').split(',').map((s) => s.trim()).filter(Boolean),
  secureCookies: env.SECURE_COOKIES ? env.SECURE_COOKIES === 'true' : production,
  passwordIterations: env.PASSWORD_ITERATIONS || 100000,
  adminEmail: env.ADMIN_EMAIL || 'admin@oxivhr.com',
  adminPassword,
  legacyVerify,
  resendApiKey: env.RESEND_API_KEY,
  mailFrom: env.MAIL_FROM,
  resendApiUrl: env.RESEND_API_URL, // for testing only
};
const api = createHandler({ db, files: folderFiles(path.join(dataDir, 'resumes')), config });

// First run: create the initial admin account
const setup = await api.ready();
if (setup.created) {
  console.log('\n================ FIRST RUN ================');
  console.log(`Admin account created: ${setup.email}`);
  if (!env.ADMIN_PASSWORD) console.log(`Temporary password:   ${adminPassword}`);
  console.log('Sign in and change this password under "My account".');
  console.log('===========================================\n');
}

// Clean up expired sessions hourly
setInterval(() => db.run('DELETE FROM sessions WHERE expires_at < ?', new Date().toISOString()).catch(() => {}), 3600e3).unref();

// ---- Static files (the web app) ----
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.json': 'application/json', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8',
};

function serveStatic(req, res, pathname) {
  let file = path.normalize(path.join(publicDir, decodeURIComponent(pathname)));
  if (!file.startsWith(publicDir + path.sep) && file !== publicDir) file = publicDir;
  let stat = fs.statSync(file, { throwIfNoEntry: false });
  if (stat?.isDirectory()) { file = path.join(file, 'index.html'); stat = fs.statSync(file, { throwIfNoEntry: false }); }
  const name = path.basename(file);
  if (!stat?.isFile() || name.startsWith('_') || name.startsWith('.')) {
    file = path.join(publicDir, 'index.html'); // single-page app: unknown paths load the app
    stat = fs.statSync(file);
  }
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': production && !file.endsWith('.html') ? 'public, max-age=3600' : 'no-cache',
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

function clientIp(req) {
  const socketIp = req.socket.remoteAddress || 'unknown';
  if (!trustProxy) return socketIp;
  const chain = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return chain[chain.length - trustProxy] || chain[0] || socketIp;
}

/** Read the request body; returns null (after discarding the rest) when it is too large. */
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= UPLOAD_LIMIT + 1024) chunks.push(chunk);
  }
  return size > UPLOAD_LIMIT + 1024 ? null : Buffer.concat(chunks);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end('{"ok":true}');
    }
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
      return serveStatic(req, res, url.pathname);
    }
    const hasBody = !['GET', 'HEAD'].includes(req.method);
    if (hasBody && Number(req.headers['content-length'] || 0) > UPLOAD_LIMIT + 1024) {
      res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end('{"error":"Upload is too large"}');
      req.resume();
      return;
    }
    const body = hasBody ? await readBody(req) : undefined;
    if (body === null) {
      res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' });
      return res.end('{"error":"Upload is too large"}');
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
    }
    const request = new Request(`http://${req.headers.host || 'localhost'}${req.url}`, { method: req.method, headers, body });
    const response = await api(request, { ip: clientIp(req) });
    const out = {};
    response.headers.forEach((v, k) => { if (k !== 'set-cookie') out[k] = v; });
    const cookies = response.headers.getSetCookie();
    if (cookies.length) out['set-cookie'] = cookies;
    const buf = Buffer.from(await response.arrayBuffer());
    out['content-length'] = buf.length;
    res.writeHead(response.status, out);
    res.end(req.method === 'HEAD' ? undefined : buf);
  } catch (e) {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end('{"error":"Something went wrong. Please try again."}');
    } else res.destroy();
    console.error(e);
  }
});

server.listen(port, host, () => {
  console.log(`Oxiv Recruitment & Sales running on http://${host || 'localhost'}:${port}`);
});
