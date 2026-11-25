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
import type { NextFunction, Request, Response } from 'express';
import { db, LOCAL_USER_ID, nowIso } from './db.js';
import { IS_PROD } from './config.js';

const COOKIE = 'edith_sid';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      sessionId?: string;
      userId?: string;
      isMutation?: boolean;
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

/** Attaches (or issues) a session for every /api request. */
export function sessionMiddleware(req: Request, res: Response, next: NextFunction): void {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  let session = findSession(token);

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
