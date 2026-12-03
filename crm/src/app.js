'use strict';
const path = require('node:path');
const express = require('express');
const { authMiddleware } = require('./auth');
const { HttpError } = require('./util');

function createApp(db, config) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
      "object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    next();
  });

  app.get('/healthz', (_req, res) => res.json({ ok: true }));

  // Public website endpoints (CORS-enabled, no session)
  app.use('/api/public', express.json({ limit: '50kb' }), require('./routes/public')(db, config));

  // Internal API
  const api = express.Router();
  api.use(authMiddleware(db));
  // CSRF defence: state-changing calls must carry a custom header, which browsers
  // will not send cross-site without a CORS preflight (which we never allow here).
  api.use((req, _res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('X-Oxiv-Request') !== '1') {
      return next(new HttpError(403, 'Missing request header'));
    }
    next();
  });
  // Resume upload uses a raw body; everything else is JSON
  api.use((req, res, next) => (req.path.endsWith('/resume') ? next() : express.json({ limit: '2mb' })(req, res, next)));
  api.use(require('./routes/core')(db, config));
  api.use(require('./routes/sales')(db, config));
  api.use(require('./routes/recruitment')(db, config));
  api.use(require('./routes/finance')(db, config));
  api.use(require('./routes/reports')(db, config));
  api.use((_req, _res, next) => next(new HttpError(404, 'Not found')));
  app.use('/api', api);

  // Web app (single-page)
  const pub = path.join(__dirname, '..', 'public');
  app.use(express.static(pub, { index: 'index.html', maxAge: config.production ? '1h' : 0 }));
  app.get('*', (_req, res) => res.sendFile(path.join(pub, 'index.html')));

  // Errors → JSON
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    let status = err.status || err.statusCode || 500;
    let message = err.message;
    if (err.type === 'entity.parse.failed') { status = 400; message = 'Invalid JSON'; }
    if (err.type === 'entity.too.large') { status = 413; message = 'Upload is too large'; }
    if (status >= 500) {
      console.error(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`, err);
      message = 'Something went wrong. Please try again.';
      if (/FOREIGN KEY constraint failed/.test(err.message)) { status = 400; message = 'This record is linked to other records and cannot be changed this way'; }
    }
    res.status(status).json({ error: message });
  });

  return app;
}

module.exports = { createApp };
