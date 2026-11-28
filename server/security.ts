/**
 * Sessions, request hardening, validation helpers and rate limiting.
 *
 * E.D.I.T.H. runs as a single-operator local agent: the first request mints a
 * server-side session (httpOnly cookie) stored in SQLite. No credentials are
 * ever stored in the browser beyond that opaque cookie. The sessions table is
 * already multi-user shaped, so a hosted multi-user deployment can add real
 * sign-in on top (documented in README → Security).
 */
import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { db, LOCAL_USER_ID, nowIso } from './db.js';
import { IS_PROD } from './config.js';
import { authenticateDevice } from './mobile/auth.js';

const COOKIE = 'edith_sid';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      sessionId?: string;
      userId?: string;
      isMutation?: boolean;
      /** Set when the request was authenticated by a paired phone token. */
      deviceId?: string;
      deviceName?: string;
      deviceScope?: 'control' | 'chat';
    }
  }
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export function findSession(token: string | undefined): { id: string; userId: string; expiresAt: string } | null {
  if (!token) return null;
  const row = db
    .prepare<[string], { id: string; user_id: string; expires_at: string }>(
      'SELECT id, user_id, expires_at FROM sessions WHERE token_hash = ?',
    )
    .get(hashToken(token));
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.id);
    return null;
  }
  return { id: row.id, userId: row.user_id, expiresAt: row.expires_at };
}

export function createSession(userAgent: string): { token: string; id: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  const id = crypto.randomUUID();
  const now = new Date();
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, created_at, last_seen_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    LOCAL_USER_ID,
    hashToken(token),
    userAgent.slice(0, 200),
    now.toISOString(),
    now.toISOString(),
    new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
  );
  return { token, id };
}

export function isLoopbackRequest(req: Request): boolean {
  const address = req.socket.remoteAddress ?? '';
  return address === '127.0.0.1' || address === '::1' || address.startsWith('127.') || address === '::ffff:127.0.0.1';
}

/**
 * A paired phone authenticates with its own bearer token; the webview and
 * same-machine browsers keep using the httpOnly session cookie.
 */
function bearerDevice(req: Request) {
  const header = req.headers.authorization;
  if (!header || !/^Bearer /i.test(header)) return null;
  return authenticateDevice(header.replace(/^Bearer /i, '').trim());
}

/** Attaches (or issues) a session for every /api request. */
export function sessionMiddleware(req: Request, res: Response, next: NextFunction): void {
  const presented = Boolean(req.headers.authorization && /^Bearer /i.test(req.headers.authorization));
  const device = bearerDevice(req);
  // A presented-but-invalid device token is final: never fall back to an
  // ambient cookie, or a revoked phone could keep acting through it.
  if (presented && !device) {
    res.status(401).json({
      error: 'This device token is invalid or has been revoked. Pair the phone again.',
      code: 'device_unauthorised',
    });
    return;
  }
  if (device) {
    req.userId = LOCAL_USER_ID;
    req.deviceId = device.id;
    req.deviceName = device.name;
    req.deviceScope = device.scope;
    req.sessionId = `device:${device.id}`;
  }

  const token = parseCookies(req.headers.cookie)[COOKIE];
  let session = req.deviceId ? { id: `device:${req.deviceId}`, userId: LOCAL_USER_ID, expiresAt: '' } : findSession(token);

  // Off-machine browsers get no implicit session: remote access needs a paired
  // device token. Only the pairing endpoints and /healthz stay public.
  if (!session && !isLoopbackRequest(req)) {
    const origin = req.headers.origin;
    if (origin) {
      try {
        if (new URL(origin).host !== req.headers.host) {
          res.status(403).json({ error: 'Cross-origin request blocked.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Invalid origin.' });
        return;
      }
    }
    next();
    return;
  }

  if (!session) {
    const created = createSession(req.headers['user-agent'] || 'unknown');
    res.cookie(COOKIE, created.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: IS_PROD && req.protocol === 'https',
      maxAge: SESSION_TTL_MS,
      path: '/',
    });
    session = { id: created.id, userId: LOCAL_USER_ID, expiresAt: '' };
  } else {
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(nowIso(), session.id);
  }

  req.sessionId = session.id;
  req.userId = session.userId;

  // Same-origin guard for state-changing requests (CSRF defence, layered with SameSite).
  const origin = req.headers.origin;
  if (origin) {
    try {
      const host = new URL(origin).host;
      if (host !== req.headers.host) {
        res.status(403).json({ error: 'Cross-origin request blocked.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Invalid origin.' });
      return;
    }
  }
  next();
}

export function requireSession(req: Request, res: Response, next: NextFunction): void {
  if (!req.userId) {
    res.status(401).json({ error: 'No active session.' });
    return;
  }
  next();
}

/**
 * Anything arriving from off this machine must present a paired device token.
 * Pairing itself stays reachable (it is rate-limited and single-use), and the
 * health check stays public so a phone can tell whether the PC is awake.
 * A VPN does not bypass this: it only changes the address.
 */
const PUBLIC_REMOTE_PATHS = [
  /^\/mobile\/info$/,
  /^\/mobile\/pairing\/prepare$/,
  /^\/mobile\/pairing\/complete$/,
  /^\/mobile\/pairing\/[^/]+\/state$/,
];

export function requirePairedRemote(req: Request, res: Response, next: NextFunction): void {
  if (isLoopbackRequest(req) || req.deviceId) {
    next();
    return;
  }
  // The phone must be able to reach the pairing handshake itself.
  if (PUBLIC_REMOTE_PATHS.some((pattern) => pattern.test(req.path))) {
    next();
    return;
  }
  res.status(401).json({
    error: 'This device is not paired with E.D.I.T.H. Pair it from Settings → Mobile devices.',
    code: 'device_pairing_required',
  });
}

/**
 * The /api entry chain, in this order: identify the caller, then gate remote
 * callers. The gate decides from `req.deviceId`, which only sessionMiddleware
 * sets, so running it first rejected every paired phone with
 * `device_pairing_required` the moment it left the pairing handshake.
 */
export const apiGate: RequestHandler[] = [sessionMiddleware, requirePairedRemote];

// ── Rate limiting (in-memory token bucket; single-process local server) ──

interface Bucket {
  tokens: number;
  updated: number;
}
const buckets = new Map<string, Bucket>();

export function rateLimit(limitPerMinute: number, scope = 'default') {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${scope}:${req.sessionId || req.ip}`;
    const now = Date.now();
    const bucket = buckets.get(key) ?? { tokens: limitPerMinute, updated: now };
    const refill = ((now - bucket.updated) / 60000) * limitPerMinute;
    bucket.tokens = Math.min(limitPerMinute, bucket.tokens + refill);
    bucket.updated = now;
    if (bucket.tokens < 1) {
      buckets.set(key, bucket);
      res.status(429).json({ error: 'Rate limit reached. Please wait a moment before retrying.' });
      return;
    }
    bucket.tokens -= 1;
    buckets.set(key, bucket);
    next();
  };
}

/** Trim + hard length caps on untrusted text. */
export function cleanText(value: unknown, max = 4000): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\u0000/g, '').slice(0, max);
}

export function bool(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function activity(kind: string, message: string, meta: Record<string, unknown> = {}): void {
  db.prepare(
    'INSERT INTO activity_logs (id, user_id, kind, message, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(crypto.randomUUID(), LOCAL_USER_ID, kind, message.slice(0, 300), JSON.stringify(meta), nowIso());
}

export function listSessions(currentId: string | undefined) {
  return db
    .prepare<[string], { id: string; created_at: string; last_seen_at: string; expires_at: string; user_agent: string }>(
      'SELECT id, created_at, last_seen_at, expires_at, user_agent FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC',
    )
    .all(LOCAL_USER_ID)
    .map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
      expiresAt: r.expires_at,
      userAgent: r.user_agent,
      current: r.id === currentId,
    }));
}
