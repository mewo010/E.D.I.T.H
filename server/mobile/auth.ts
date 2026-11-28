/**
 * Phone pairing, device credentials and the connection audit trail.
 *
 * Flow (all server-side; the phone never sees another device's token):
 *   1. desktop creates an offer (3 minutes, single use) with a QR secret and
 *      a short manual code, both stored only as SHA-256 hashes;
 *   2. the phone scans, which marks the offer `scanned` — it still cannot
 *      connect;
 *   3. the operator approves on the desktop, which marks it `approved`;
 *   4. the phone redeems once, which atomically consumes the offer and mints
 *      an opaque device token (returned exactly once, stored hashed).
 *
 * Tokens are revocable, expire after 90 days, and go stale after 30 days
 * without use. Every step is written to a dedicated audit table.
 */
import crypto from 'node:crypto';
import { db, nowIso } from '../db.js';
import type {
  MobileDevice,
  MobileNotification,
  NotificationKind,
  PairingRecord,
  PairingStatus,
  DeviceScope,
} from '../../shared/mobile.js';

const PAIRING_TTL_MS = 3 * 60_000;
const DEVICE_TTL_MS = 90 * 24 * 60 * 60_000;
const DEVICE_IDLE_MS = 30 * 24 * 60 * 60_000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function randomToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

function pairingCode(): string {
  const bytes = crypto.randomBytes(8);
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
}

export interface PairingRow {
  id: string;
  status: PairingStatus;
  code_hash: string;
  secret_hash: string;
  device_name: string | null;
  device_platform: string | null;
  host_name: string;
  created_at: string;
  expires_at: string;
  scanned_at: string | null;
  approved_at: string | null;
  consumed_at: string | null;
}

function expireStale(): void {
  db.prepare(
    `UPDATE mobile_pairings SET status = 'expired'
     WHERE status IN ('pending','scanned','approved') AND expires_at < ?`,
  ).run(nowIso());
}

export function audit(
  event: string,
  detail: string,
  deviceId: string | null = null,
  ip: string | null = null,
): void {
  db.prepare(
    'INSERT INTO mobile_audit (id, event, detail, device_id, ip, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(crypto.randomUUID(), event.slice(0, 80), detail.slice(0, 400), deviceId, ip, nowIso());
}

export function notify(kind: NotificationKind, title: string, body = ''): void {
  db.prepare(
    'INSERT INTO mobile_notifications (id, kind, title, body, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(crypto.randomUUID(), kind, title.slice(0, 160), body.slice(0, 600), nowIso());
}

export interface PairingOfferResult {
  id: string;
  code: string;
  secret: string;
  expiresAt: string;
  qr: string;
}

export function createPairing(origin: string, hostName: string): PairingOfferResult {
  expireStale();
  const id = crypto.randomUUID();
  const secret = randomToken(24);
  const code = pairingCode();
  const expiresAt = new Date(Date.now() + PAIRING_TTL_MS).toISOString();
  db.prepare(
    `INSERT INTO mobile_pairings
       (id, status, code_hash, secret_hash, device_name, device_platform, host_name, created_at, expires_at)
     VALUES (?, 'pending', ?, ?, NULL, NULL, ?, ?, ?)`,
  ).run(id, hashToken(code), hashToken(secret), hostName.slice(0, 80), nowIso(), expiresAt);

  const payload = Buffer.from(
    JSON.stringify({ v: 1, u: origin, p: id, t: secret, h: hostName.slice(0, 80) }),
  ).toString('base64url');
  audit('pairing.offer', `Pairing offer created for ${hostName}`);
  return { id, code, secret, expiresAt, qr: payload };
}

export function pairingRow(id: string): PairingRow | null {
  return (
    db
      .prepare<[string], PairingRow>('SELECT * FROM mobile_pairings WHERE id = ?')
      .get(id) ?? null
  );
}

/**
 * The offer the desktop panel should show. A completed offer is included for a
 * few minutes: the row leaves 'approved' the instant the phone redeems it, so
 * without this the panel could never observe the completion and would sit on
 * "waiting for the phone" until the offer expired.
 */
export function currentPairing(): PairingRow | null {
  expireStale();
  const since = new Date(Date.now() - 5 * 60_000).toISOString();
  return (
    db
      .prepare<[string], PairingRow>(
        `SELECT * FROM mobile_pairings
         WHERE status IN ('pending','scanned','approved')
            OR (status = 'consumed' AND consumed_at IS NOT NULL AND consumed_at >= ?)
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(since) ?? null
  );
}

export function pairingView(row: PairingRow): PairingRecord {
  return {
    id: row.id,
    status: row.status,
    code: '',
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    scannedAt: row.scanned_at,
    approvedAt: row.approved_at,
    consumedAt: row.consumed_at,
    deviceName: row.device_name,
    devicePlatform: (row.device_platform as PairingRecord['devicePlatform']) ?? null,
    hostName: row.host_name,
  };
}

export interface ScanInput {
  pairId?: string;
  secret?: string;
  code?: string;
  deviceName: string;
  platform: string;
  model?: string;
}

export type PairingAttempt =
  | { ok: true; status: PairingStatus; id: string; hostName: string }
  | { ok: false; code: string; message: string };

function matchPairing(input: ScanInput): PairingRow | null {
  if (input.pairId && input.secret) {
    const row = pairingRow(input.pairId);
    if (row && row.secret_hash === hashToken(input.secret)) return row;
    return null;
  }
  if (input.code) {
    const codeHash = hashToken(input.code.trim().toUpperCase());
    return (
      db
        .prepare<[string], PairingRow>(
          `SELECT * FROM mobile_pairings WHERE code_hash = ?
           ORDER BY created_at DESC LIMIT 1`,
        )
        .get(codeHash) ?? null
    );
  }
  return null;
}

export function scanPairing(input: ScanInput, ip: string | null): PairingAttempt {
  expireStale();
  const row = matchPairing(input);
  if (!row) return { ok: false, code: 'pairing_invalid', message: 'That pairing code is not valid.' };
  if (row.status === 'consumed') {
    return { ok: false, code: 'pairing_used', message: 'That pairing code has already been used.' };
  }
  if (row.status === 'expired' || new Date(row.expires_at).getTime() < Date.now()) {
    return { ok: false, code: 'pairing_expired', message: 'That pairing code has expired. Generate a new one.' };
  }
  if (row.status === 'denied') {
    return { ok: false, code: 'pairing_denied', message: 'The desktop refused this pairing request.' };
  }
  if (row.status === 'pending') {
    db.prepare(
      `UPDATE mobile_pairings SET status = 'scanned', scanned_at = ?, device_name = ?, device_platform = ?
       WHERE id = ?`,
    ).run(nowIso(), input.deviceName.slice(0, 80), input.platform.slice(0, 20), row.id);
    audit('pairing.scan', `${input.deviceName} scanned the pairing code`, null, ip);
    notify('pairing', 'Pairing request', `${input.deviceName} wants to connect to E.D.I.T.H.`);
  } else if (row.status === 'scanned' && row.device_name !== input.deviceName.slice(0, 80)) {
    // A second phone scanning the same code must not hijack the request.
    return { ok: false, code: 'pairing_in_progress', message: 'Another device is already pairing with this code.' };
  }
  return { ok: true, status: row.status === 'approved' ? 'approved' : 'scanned', id: row.id, hostName: row.host_name };
}

export function approvePairing(id: string): PairingRow | null {
  const row = pairingRow(id);
  if (!row) return null;
  if (row.status !== 'scanned' && row.status !== 'pending') return row;
  db.prepare(`UPDATE mobile_pairings SET status = 'approved', approved_at = ? WHERE id = ?`).run(nowIso(), id);
  audit('pairing.approve', `Pairing approved for ${row.device_name ?? 'a device'}`);
  return pairingRow(id);
}

export function denyPairing(id: string): PairingRow | null {
  const row = pairingRow(id);
  if (!row) return null;
  db.prepare(`UPDATE mobile_pairings SET status = 'denied' WHERE id = ?`).run(id);
  audit('pairing.deny', `Pairing refused for ${row.device_name ?? 'a device'}`);
  return pairingRow(id);
}

export interface CompleteResult {
  ok: boolean;
  code?: string;
  message?: string;
  device?: MobileDevice;
  token?: string;
}

export function completePairing(input: ScanInput, ip: string | null): CompleteResult {
  expireStale();
  const row = matchPairing(input);
  if (!row) return { ok: false, code: 'pairing_invalid', message: 'That pairing code is not valid.' };
  if (row.status === 'consumed') {
    return { ok: false, code: 'pairing_used', message: 'That pairing code has already been used.' };
  }
  if (row.status === 'expired' || new Date(row.expires_at).getTime() < Date.now()) {
    return { ok: false, code: 'pairing_expired', message: 'That pairing code expired. Generate a new one on the desktop.' };
  }
  if (row.status === 'denied') {
    return { ok: false, code: 'pairing_denied', message: 'The desktop refused this pairing request.' };
  }
  if (row.status !== 'approved') {
    return {
      ok: false,
      code: row.status === 'pending' ? 'pairing_pending' : 'pairing_waiting_approval',
      message:
        row.status === 'pending'
          ? 'Scan the code from the desktop first.'
          : 'Waiting for approval on the desktop.',
    };
  }

  const token = randomToken(32);
  const id = crypto.randomUUID();
  const now = nowIso();
  const expiresAt = new Date(Date.now() + DEVICE_TTL_MS).toISOString();
  const scope: DeviceScope = 'control';

  const tx = db.transaction(() => {
    // Single use: only the first completion can flip the row.
    const updated = db
      .prepare(
        `UPDATE mobile_pairings SET status = 'consumed', consumed_at = ?
         WHERE id = ? AND status = 'approved'`,
      )
      .run(now, row.id);
    if (updated.changes !== 1) throw new Error('pairing_already_consumed');
    db.prepare(
      `INSERT INTO mobile_devices
         (id, name, platform, model, token_hash, scope, pair_id, created_at, last_seen_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.deviceName.slice(0, 80),
      input.platform.slice(0, 20),
      (input.model ?? '').slice(0, 80),
      hashToken(token),
      scope,
      row.id,
      now,
      now,
      expiresAt,
    );
  });

  try {
    tx();
  } catch {
    return { ok: false, code: 'pairing_used', message: 'That pairing code has already been used.' };
  }

  audit('device.paired', `${input.deviceName} paired`, id, ip);
  notify('pairing', 'Device paired', `${input.deviceName} can now connect to E.D.I.T.H.`);
  return {
    ok: true,
    token,
    device: {
      id,
      name: input.deviceName.slice(0, 80),
      platform: input.platform as MobileDevice['platform'],
      model: (input.model ?? '').slice(0, 80),
      scope,
      createdAt: now,
      lastSeenAt: now,
      expiresAt,
      revokedAt: null,
      connection: 'local',
    },
  };
}

export interface AuthenticatedDevice {
  id: string;
  name: string;
  scope: DeviceScope;
}

/** Resolve a bearer token. Expired/revoked/idle tokens are rejected outright. */
export function authenticateDevice(token: string | undefined): AuthenticatedDevice | null {
  if (!token || token.length < 20) return null;
  const row = db
    .prepare<[string], {
      id: string;
      name: string;
      scope: string;
      expires_at: string;
      revoked_at: string | null;
      last_seen_at: string | null;
    }>(
      `SELECT id, name, scope, expires_at, revoked_at, last_seen_at
       FROM mobile_devices WHERE token_hash = ?`,
    )
    .get(hashToken(token));
  if (!row) return null;
  if (row.revoked_at) return null;
  const expires = new Date(row.expires_at).getTime();
  if (!Number.isFinite(expires) || expires < Date.now()) return null;
  if (row.last_seen_at && Date.now() - new Date(row.last_seen_at).getTime() > DEVICE_IDLE_MS) return null;
  db.prepare('UPDATE mobile_devices SET last_seen_at = ? WHERE id = ?').run(nowIso(), row.id);
  return { id: row.id, name: row.name, scope: row.scope === 'chat' ? 'chat' : 'control' };
}

export function listDevices(): MobileDevice[] {
  const rows = db
    .prepare<[], {
      id: string;
      name: string;
      platform: string;
      model: string;
      scope: string;
      created_at: string;
      last_seen_at: string | null;
      expires_at: string;
      revoked_at: string | null;
    }>(
      `SELECT id, name, platform, model, scope, created_at, last_seen_at, expires_at, revoked_at
       FROM mobile_devices ORDER BY created_at DESC`,
    )
    .all();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    platform: row.platform as MobileDevice['platform'],
    model: row.model,
    scope: row.scope === 'chat' ? 'chat' : 'control',
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    connection: 'offline',
  }));
}

export function deviceById(id: string): MobileDevice | undefined {
  return listDevices().find((device) => device.id === id);
}

export function revokeDevice(id: string): boolean {
  const row = db
    .prepare<[string], { name: string; revoked_at: string | null }>(
      'SELECT name, revoked_at FROM mobile_devices WHERE id = ?',
    )
    .get(id);
  if (!row) return false;
  db.prepare('UPDATE mobile_devices SET revoked_at = ? WHERE id = ?').run(nowIso(), id);
  audit('device.revoked', `${row.name} revoked`, id);
  notify('alert', 'Device revoked', `${row.name} can no longer connect.`);
  return true;
}

export function notifications(limit = 50): MobileNotification[] {
  const rows = db
    .prepare<[number], MobileNotification>(
      `SELECT id, kind, title, body, created_at AS createdAt, read_at AS readAt
       FROM mobile_notifications ORDER BY created_at DESC LIMIT ?`,
    )
    .all(limit);
  return rows;
}

export function markNotificationsRead(ids?: string[]): void {
  const now = nowIso();
  if (ids && ids.length) {
    const stmt = db.prepare('UPDATE mobile_notifications SET read_at = ? WHERE id = ? AND read_at IS NULL');
    const tx = db.transaction(() => {
      for (const id of ids.slice(0, 100)) stmt.run(now, id);
    });
    tx();
    return;
  }
  db.prepare('UPDATE mobile_notifications SET read_at = ? WHERE read_at IS NULL').run(now);
}

export function unreadNotifications(): number {
  const row = db
    .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM mobile_notifications WHERE read_at IS NULL')
    .get();
  return row?.count ?? 0;
}

export function auditEntries(limit = 60): { id: string; event: string; detail: string; ip: string | null; createdAt: string }[] {
  return db
    .prepare<[number], { id: string; event: string; detail: string; ip: string | null; created_at: string }>(
      'SELECT id, event, detail, ip, created_at FROM mobile_audit ORDER BY created_at DESC LIMIT ?',
    )
    .all(limit)
    .map((row) => ({ id: row.id, event: row.event, detail: row.detail, ip: row.ip, createdAt: row.created_at }));
}
