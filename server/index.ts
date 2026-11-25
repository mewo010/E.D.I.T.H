/**
 * E.D.I.T.H. server entry point.
 * Express API + SQLite + Gemini, serving the built React client in production
 * and mounting Vite's dev middleware in development.
 */
import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import fs from 'node:fs';
import { IS_PROD, PORT, ROOT, APP_VERSION } from './config.js';
import { requireSession, rateLimit, sessionMiddleware } from './security.js';
import { chatRouter } from './routes/chat.js';
import { conversationsRouter } from './routes/conversations.js';
import { memoriesRouter } from './routes/memories.js';
import { productivityRouter } from './routes/productivity.js';
import { systemRouter } from './routes/system.js';
import { developerRouter } from './routes/developer.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  // Framing is intentionally not denied: E.D.I.T.H. is previewed inside the
  // Freebuff panel iframe. Set X-Frame-Options here for a locked-down deploy.
  if (IS_PROD) {
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data:",
        "connect-src 'self'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; '),
    );
  }
  next();
});

app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

app.get('/healthz', (_req, res) => {
  res.json({ ok: true, version: APP_VERSION, uptime: Math.round(process.uptime()) });
});

const apiLimiter = rateLimit(600, 'api');
const chatLimiter = rateLimit(30, 'chat');

app.use('/api', apiLimiter, sessionMiddleware, requireSession);
app.use('/api/chat', chatLimiter);
app.use('/api/developer', chatLimiter);
app.use('/api', chatRouter);
app.use('/api', conversationsRouter);
app.use('/api', memoriesRouter);
app.use('/api', productivityRouter);
app.use('/api', systemRouter);
app.use('/api', developerRouter);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Unknown API route.' });
});

// Central error handler: never leak internals or credentials.
app.use((err: Error & { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[server] unhandled error:', err.message);
  if (res.headersSent) {
    res.end();
    return;
  }
  res.status(err.status && err.status < 500 ? err.status : 500).json({
    error: 'The server could not complete that request. Check the server log for details.',
  });
});

async function start(): Promise<void> {
  if (IS_PROD) {
    const dist = path.join(ROOT, 'dist');
    if (!fs.existsSync(path.join(dist, 'index.html'))) {
      console.error('[server] dist/index.html not found — run `npm run build` first.');
      process.exit(1);
    }
    app.use(
      express.static(dist, {
        index: false,
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(dist, 'index.html'));
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({
      root: ROOT,
      server: { middlewareMode: true, host: '0.0.0.0', allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[edith] ${APP_VERSION} listening on http://0.0.0.0:${PORT} (${IS_PROD ? 'production' : 'development'})`);
  });
}

start().catch((error) => {
  console.error('[server] failed to start:', error);
  process.exit(1);
});
