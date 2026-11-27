/**
 * E.D.I.T.H. server entry point.
 * Express API + SQLite + Groq, serving the built React client in production
 * and mounting Vite's dev middleware in development.
 *
 * In the packaged desktop app this file is bundled into a `pkg` executable
 * that Tauri launches as a sidecar; STATIC_DIR then points at the client
 * resources shipped inside the installer.
 */
import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import fs from 'node:fs';
import { IS_PROD, PORT, HOST, STATIC_DIR, APP_VERSION, IS_PACKAGED } from './config.js';
import { requirePairedRemote, requireSession, rateLimit, sessionMiddleware } from './security.js';
import { chatRouter } from './routes/chat.js';
import { conversationsRouter } from './routes/conversations.js';
import { memoriesRouter } from './routes/memories.js';
import { productivityRouter } from './routes/productivity.js';
import { systemRouter } from './routes/system.js';
import { developerRouter } from './routes/developer.js';
import { voiceRouter } from './routes/voice.js';
import { desktopRouter } from './routes/desktop.js';
import { mobilePublicRouter, mobileRouter } from './routes/mobile.js';
import { notify } from './mobile/auth.js';
import { getPrefs } from './settings.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  // The paired phone scans the pairing QR with its camera and speaks to the
  // assistant with its microphone; nothing else may use either device.
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(self), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  // Framing is intentionally not denied: E.D.I.T.H. is previewed inside the
  // Freebuff panel iframe. Set X-Frame-Options here for a locked-down deploy.
  if (IS_PROD) {
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        // 'wasm-unsafe-eval' lets the on-device wake-word engine instantiate
        // its WebAssembly module; worker-src covers its audio worklet.
        "script-src 'self' 'wasm-unsafe-eval'",
        "worker-src 'self' blob:",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: blob:",
        "media-src 'self' blob: data:",
        // The local neural voice downloads its model once from Hugging Face and
        // then runs entirely offline from the browser cache.
        "connect-src 'self' https://huggingface.co https://*.huggingface.co https://*.hf.co blob:",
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
// Pairing handshakes and remote control bursts have their own budgets.
const mobileLimiter = rateLimit(180, 'mobile');
const chatLimiter = rateLimit(30, 'chat');
const voiceLimiter = rateLimit(90, 'voice');
// The desktop channel is a long-lived SSE stream; panel calls are short bursts.
const desktopLimiter = rateLimit(240, 'desktop');

// Off-machine callers must present a paired device token before they can read
// or change anything; the pairing handshake itself is exempt.
app.use('/api', apiLimiter, requirePairedRemote, sessionMiddleware);
app.use('/api', mobilePublicRouter);
app.use('/api', requireSession);
app.use('/api/chat', chatLimiter);
app.use('/api/developer', chatLimiter);
// Speech chunks are small but frequent while a reply is spoken.
app.use('/api/voice/speech', voiceLimiter);
app.use('/api/desktop', desktopLimiter);
app.use('/api/mobile', mobileLimiter);
app.use('/api', chatRouter);
app.use('/api', conversationsRouter);
app.use('/api', memoriesRouter);
app.use('/api', productivityRouter);
app.use('/api', systemRouter);
app.use('/api', voiceRouter);
app.use('/api', desktopRouter);
app.use('/api', mobileRouter);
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
    if (!fs.existsSync(path.join(STATIC_DIR, 'index.html'))) {
      console.error(`[server] index.html not found in ${STATIC_DIR} — run \`npm run build\` first.`);
      process.exit(1);
    }
    app.use(
      express.static(STATIC_DIR, {
        index: false,
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
          // The service worker and manifest must update immediately; a stale
          // worker would keep the installed app on an old shell.
          if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(STATIC_DIR, 'index.html'));
    });
  } else {
    // Resolved at runtime so bundlers/packagers do not pull Vite into the
    // production sidecar executable.
    const vitePackage = 'vite';
    const { createServer } = (await import(vitePackage)) as typeof import('vite');
    const vite = await createServer({
      root: path.resolve(STATIC_DIR, '..'),
      server: { middlewareMode: true, host: HOST, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(
      `[edith] ${APP_VERSION} listening on http://${HOST}:${PORT} (${IS_PROD ? 'production' : 'development'}${IS_PACKAGED ? ', sidecar' : ''})`,
    );
    console.log(`[edith] static: ${STATIC_DIR}`);
    // Tell a paired phone the desktop is ready again after a reboot or restart.
    try {
      if (getPrefs().mobile.notifyOnStartup) {
        notify('pc_online', 'E.D.I.T.H. is online', `The desktop server started on ${require('node:os').hostname()}.`);
      }
    } catch {
      /* notifications are advisory; never block startup on them */
    }
  });

  server.on('error', (error: NodeJS.ErrnoException) => {
    console.error(`[server] could not listen on ${HOST}:${PORT}: ${error.message}`);
    process.exit(1);
  });

  // The desktop shell kills this process on exit. If it is force-killed (Task
  // Manager, crash), no shutdown code runs, so stop as soon as the parent PID
  // disappears instead of leaving an orphaned server holding the database.
  const parentPid = Number(process.env.EDITH_PARENT_PID || 0);
  if (IS_PACKAGED && Number.isInteger(parentPid) && parentPid > 0) {
    const watchdog = setInterval(() => {
      try {
        process.kill(parentPid, 0);
      } catch {
        console.log('[server] desktop shell is gone; shutting down');
        process.exit(0);
      }
    }, 5_000);
    watchdog.unref();
  }
}

start().catch((error) => {
  console.error('[server] failed to start:', error);
  process.exit(1);
});
