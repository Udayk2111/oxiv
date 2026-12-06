// A small fetch-style web framework: (Request) => Response.
// The same handler serves the API on Node.js (server.js) and on Cloudflare Pages (functions/).
import { HttpError } from './util.js';
import { userFromRequest } from './auth.js';
import { ensureReady } from './setup.js';
import coreRoutes from './routes/core.js';
import salesRoutes from './routes/sales.js';
import recruitmentRoutes from './routes/recruitment.js';
import financeRoutes from './routes/finance.js';
import reportRoutes from './routes/reports.js';
import publicRoutes from './routes/public.js';

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
    + "object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

const JSON_LIMIT = 2 * 1024 * 1024;
const PUBLIC_JSON_LIMIT = 50 * 1024;
export const UPLOAD_LIMIT = 8 * 1024 * 1024;

export class Router {
  constructor() { this.routes = []; }

  on(method, pattern, ...handlers) {
    const keys = [];
    const source = pattern.replace(/\./g, '\\.').replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; });
    this.routes.push({ method, re: new RegExp(`^${source}$`), keys, handlers });
  }

  get(p, ...h) { this.on('GET', p, ...h); }
  post(p, ...h) { this.on('POST', p, ...h); }
  put(p, ...h) { this.on('PUT', p, ...h); }
  patch(p, ...h) { this.on('PATCH', p, ...h); }
  delete(p, ...h) { this.on('DELETE', p, ...h); }

  match(method, path) {
    for (const r of this.routes) {
      if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) continue;
      const m = r.re.exec(path);
      if (!m) continue;
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { handlers: r.handlers, params };
    }
    return null;
  }
}

export function json(data, status = 200, headers = new Headers()) {
  headers.set('Content-Type', 'application/json; charset=utf-8');
  return new Response(status === 204 ? null : JSON.stringify(data), { status, headers });
}

async function readBody(request, limit) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > limit) throw new HttpError(413, 'Upload is too large');
  const buf = await request.arrayBuffer();
  if (buf.byteLength > limit) throw new HttpError(413, 'Upload is too large');
  return buf;
}

async function readJson(request, limit) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return {};
  const text = new TextDecoder().decode(await readBody(request, limit));
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

function errorResponse(err, request, headers = new Headers()) {
  let status = err.status || 500;
  let message = err.message;
  if (!(err instanceof HttpError)) {
    status = 500;
    if (/FOREIGN KEY constraint failed/i.test(err.message)) {
      status = 400;
      message = 'This record is linked to other records and cannot be changed this way';
    } else if (/UNIQUE constraint failed/i.test(err.message)) {
      status = 409;
      message = 'This record already exists';
    } else {
      console.error(`[${new Date().toISOString()}] ${request.method} ${new URL(request.url).pathname}`, err);
      message = 'Something went wrong. Please try again.';
    }
  }
  return json({ error: message, ...(err.extra || {}) }, status, headers);
}

async function run(match, c) {
  let result;
  for (const h of match.handlers) {
    const out = await h(c);
    if (out !== undefined) result = out;
  }
  if (result instanceof Response) return result;
  return json(result ?? { ok: true }, c.status, c.headers);
}

/**
 * Create the request handler.
 *   db:     async database (src/node/sqlite.js or src/cloudflare.js)
 *   files:  file store for resumes ({ put, get, delete })
 *   config: { publicOrigins, secureCookies, passwordIterations, adminEmail, adminPassword, legacyVerify,
 *             resendApiKey, mailFrom }
 * Returns async (request, { ip, where, waitUntil }) => Response, for paths under /api/.
 */
export function createHandler({ db, files, config }) {
  const api = new Router();
  coreRoutes(api);
  salesRoutes(api);
  recruitmentRoutes(api);
  financeRoutes(api);
  reportRoutes(api);
  const pub = new Router();
  publicRoutes(pub);

  let ready = null;
  const setup = {};
  const prepare = () => {
    ready ??= ensureReady(db, config).then((r) => Object.assign(setup, r)).catch((e) => { ready = null; throw e; });
    return ready;
  };

  function context(request, url, { ip, where, waitUntil } = {}, params) {
    const headers = new Headers(SECURITY_HEADERS);
    headers.set('Cache-Control', 'no-store');
    return {
      request, db, files, config, setup, ip: ip || 'unknown', where: where || '', params,
      // Run work after the response is sent (e.g. emails); errors are logged, never shown to the user
      defer: (promise) => {
        const p = Promise.resolve(promise).catch((e) => console.error(`[background] ${e.message}`));
        waitUntil?.(p);
      },
      query: Object.fromEntries(url.searchParams), headers, status: 200, user: null, body: {},
      setCookie: (v) => headers.append('Set-Cookie', v),
    };
  }

  async function handlePublic(request, url, info) {
    const cors = new Headers(SECURITY_HEADERS);
    const origin = request.headers.get('Origin');
    if (origin && config.publicOrigins.includes(origin)) {
      cors.set('Access-Control-Allow-Origin', origin);
      cors.set('Vary', 'Origin');
      cors.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      cors.set('Access-Control-Allow-Headers', 'Content-Type');
      cors.set('Access-Control-Max-Age', '600');
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      const match = pub.match(request.method, url.pathname.slice('/api/public'.length));
      if (!match) throw new HttpError(404, 'Not found');
      const c = context(request, url, info, match.params);
      for (const [k, v] of cors) c.headers.set(k, v);
      c.body = await readJson(request, PUBLIC_JSON_LIMIT);
      await prepare();
      return await run(match, c);
    } catch (e) {
      return errorResponse(e, request, cors);
    }
  }

  async function handleApi(request, url, info) {
    const headers = new Headers(SECURITY_HEADERS);
    try {
      const path = url.pathname.slice('/api'.length);
      const match = api.match(request.method, path);
      if (!match) throw new HttpError(404, 'Not found');
      // CSRF defence: state-changing calls must carry a custom header, which browsers
      // will not send cross-site without a CORS preflight (which we never allow here).
      if (!['GET', 'HEAD'].includes(request.method) && request.headers.get('X-Oxiv-Request') !== '1') {
        throw new HttpError(403, 'Missing request header');
      }
      const c = context(request, url, info, match.params);
      if (path.endsWith('/resume') && request.method === 'PUT') c.raw = await readBody(request, UPLOAD_LIMIT);
      else c.body = await readJson(request, JSON_LIMIT);
      await prepare();
      const s = await userFromRequest(db, request.headers.get('Cookie'));
      c.user = s.user;
      c.sessionToken = s.token;
      return await run(match, c);
    } catch (e) {
      return errorResponse(e, request, headers);
    }
  }

  // info: { ip, where (approximate location, optional), waitUntil (keeps background work alive on Cloudflare) }
  const handler = async (request, info = {}) => {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/public/')) return handlePublic(request, url, info);
    return handleApi(request, url, info);
  };
  handler.ready = prepare;
  return handler;
}
