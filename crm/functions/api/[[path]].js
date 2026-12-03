// Cloudflare Pages Function: serves every /api/* request.
// Needs a D1 database bound as DB (Pages project → Settings → Bindings).
// Optional: an R2 bucket bound as RESUMES; without it, resumes are stored in D1.
import { createHandler } from '../../src/web.js';
import { d1Database, d1Files, r2Files } from '../../src/cloudflare.js';

let handler = null;

function getHandler(env, url) {
  if (handler) return handler;
  if (!env.DB) throw new Error('No D1 database bound as "DB". Add it under Settings → Bindings, then redeploy.');
  const db = d1Database(env.DB);
  handler = createHandler({
    db,
    files: env.RESUMES ? r2Files(env.RESUMES) : d1Files(db),
    config: {
      publicOrigins: String(env.PUBLIC_ORIGINS || 'https://oxiv.in,https://www.oxiv.in,https://oxivhr.com,https://www.oxivhr.com').split(',').map((s) => s.trim()).filter(Boolean),
      secureCookies: url.protocol === 'https:',
      passwordIterations: env.PASSWORD_ITERATIONS || 20000,
      adminEmail: env.ADMIN_EMAIL,
      adminPassword: env.ADMIN_PASSWORD,
    },
  });
  return handler;
}

export async function onRequest({ request, env }) {
  try {
    const h = getHandler(env, new URL(request.url));
    return await h(request, { ip: request.headers.get('CF-Connecting-IP') || 'unknown' });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ error: e.message }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
}
