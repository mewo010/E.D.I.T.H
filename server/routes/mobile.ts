/**
 * Mobile companion API: pairing, device sessions, remote status, Wake-on-LAN,
 * notifications, quick actions, screenshots and audit.
 *
 * Everything a phone can do goes through the same server-side permission
 * registry as the desktop panel (`executeDesktopOp`); this router never adds a
 * way to run a command, only a way to reach the existing approved operations.
 */
import { Router } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import fs from 'node:fs';
import os from 'node:os';
import type { Request } from 'express';
import { db } from '../db.js';
import { getPrefs, resolveApiKey, savePrefs, setCredential, deleteCredential } from '../settings.js';
import { activity, rateLimit } from '../security.js';
import { desktopStatus, executeDesktopOp, systemMetrics } from '../desktop/ops.js';
import { DesktopError } from '../desktop/policy.js';
import {
  approvePairing,
  audit,
  auditEntries,
  completePairing,
  createPairing,
  currentPairing,
  denyPairing,
  deviceById,
  listDevices,
  markNotificationsRead,
  notifications,
  pairingRow,
  pairingView,
  revokeDevice,
  scanPairing,
  unreadNotifications,
} from '../mobile/auth.js';
import { sendMagicPacket, askRelay, validHealthUrl } from '../mobile/wol.js';
import { parseMac, formatMac, isValidBroadcast } from '../../shared/wol.js';
import {
  DEFAULT_QUICK_ACTIONS,
  QUICK_ACTIONS,
  classifyConnection,
  connectionLabel,
  maskMac,
  type MobilePcStatus,
  type MobileStatus,
  type WakeResult,
} from '../../shared/mobile.js';
import { APP_VERSION } from '../config.js';

export const mobileRouter = Router();
/** Pairing endpoints reachable before a device token exists. */
export const mobilePublicRouter = Router();

const pairLimiter = rateLimit(12, 'mobile-pair');
const wakeLimiter = rateLimit(8, 'mobile-wake');

function hostName(): string {
  return os.hostname().slice(0, 80) || 'Windows PC';
}

function originOf(req: Request): string {
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  return `${proto}://${req.headers.host ?? `127.0.0.1:${process.env.PORT ?? 3000}`}`;
}

function isPanel(req: Request): boolean {
  return !req.deviceId;
}

function auditIp(req: Request): string {
  return (req.socket.remoteAddress ?? '').slice(0, 60);
}

// ── Public: reachable before pairing (rate-limited, single use) ───────────

mobilePublicRouter.get('/mobile/info', (req, res) => {
  res.json({
    app: 'E.D.I.T.H.',
    version: APP_VERSION,
    hostName: hostName(),
    origin: originOf(req),
    pairingRequired: true,
    serverTime: new Date().toISOString(),
    connection: classifyConnection(req.socket.remoteAddress),
  });
});

const scanSchema = z.object({
  pairId: z.string().min(8).max(64).optional(),
  secret: z.string().min(16).max(200).optional(),
  code: z.string().min(6).max(20).optional(),
  deviceName: z.string().min(1).max(80),
  platform: z.enum(['android', 'ios', 'web']).default('android'),
  model: z.string().max(80).optional(),
});

mobilePublicRouter.post('/mobile/pairing/prepare', pairLimiter, (req, res) => {
  const parsed = scanSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid pairing request.' });
    return;
  }
  const result = scanPairing(parsed.data, auditIp(req));
  if (!result.ok) {
    res.status(400).json({ error: result.message, code: result.code });
    return;
  }
  res.json({ ok: true, status: result.status, id: result.id, hostName: result.hostName });
});

mobilePublicRouter.post('/mobile/pairing/complete', pairLimiter, (req, res) => {
  const parsed = scanSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid pairing request.' });
    return;
  }
  const result = completePairing(parsed.data, auditIp(req));
  if (!result.ok) {
    res.status(409).json({ error: result.message, code: result.code });
    return;
  }
  res.json({ ok: true, token: result.token, device: result.device });
});

mobilePublicRouter.get('/mobile/pairing/:id/state', (req, res) => {
  const row = pairingRow(req.params.id);
  if (!row) {
    res.status(404).json({ error: 'No such pairing request.' });
    return;
  }
  // The secret is required so an id alone cannot leak device names.
  const secret = typeof req.query.secret === 'string' ? req.query.secret : '';
  const authorised = secret && row.secret_hash === hashSecret(secret);
  const remainingSeconds = Math.max(0, Math.round((new Date(row.expires_at).getTime() - Date.now()) / 1000));
  res.json({
    id: row.id,
    status: row.status,
    expiresAt: row.expires_at,
    remainingSeconds,
    hostName: row.host_name,
    deviceName: authorised ? row.device_name : null,
    devicePlatform: authorised ? row.device_platform : null,
  });
});

// Local hashing helper kept private so the route never re-exports auth internals.
function hashSecret(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

// ── Desktop (session cookie, no device token) ─────────────────────────────

mobileRouter.post('/mobile/pairing', async (req, res) => {
  if (!isPanel(req)) {
    res.status(403).json({ error: 'Pairing offers can only be created on the desktop.' });
    return;
  }
  const offer = createPairing(originOf(req), hostName());
  // Rendered here so the browser never needs a QR library and the secret is
  // not duplicated into a second query string.
  const qrImage = await QRCode.toDataURL(offer.qr, {
    margin: 1,
    width: 320,
    errorCorrectionLevel: 'M',
    color: { dark: '#7fe9ff', light: '#030914' },
  }).catch(() => null);
  res.json({
    offer: {
      id: offer.id,
      code: offer.code,
      qr: offer.qr,
      qrImage,
      expiresAt: offer.expiresAt,
      origin: originOf(req),
    },
    state: pairingView(pairingRow(offer.id)!),
  });
});

mobileRouter.get('/mobile/pairing/current', (req, res) => {
  if (!isPanel(req)) {
    res.status(403).json({ error: 'Desktop only.' });
    return;
  }
  const row = currentPairing();
  res.json({ pairing: row ? pairingView(row) : null });
});

mobileRouter.post('/mobile/pairing/:id/approve', (req, res) => {
  if (!isPanel(req)) {
    res.status(403).json({ error: 'Approval must happen on the desktop.' });
    return;
  }
  const row = approvePairing(req.params.id);
  if (!row) {
    res.status(404).json({ error: 'No such pairing request.' });
    return;
  }
  res.json({ pairing: pairingView(row) });
});

mobileRouter.post('/mobile/pairing/:id/deny', (req, res) => {
  if (!isPanel(req)) {
    res.status(403).json({ error: 'Approval must happen on the desktop.' });
    return;
  }
  const row = denyPairing(req.params.id);
  if (!row) {
    res.status(404).json({ error: 'No such pairing request.' });
    return;
  }
  res.json({ pairing: pairingView(row) });
});

mobileRouter.get('/mobile/devices', (_req, res) => {
  res.json({ devices: listDevices() });
});

mobileRouter.delete('/mobile/devices/:id', (req, res) => {
  // A phone may revoke itself; only the desktop may revoke another device.
  if (req.deviceId && req.deviceId !== req.params.id) {
    res.status(403).json({ error: 'A device can only revoke itself.' });
    return;
  }
  const ok = revokeDevice(req.params.id);
  res.status(ok ? 200 : 404).json(ok ? { ok: true } : { error: 'No such device.' });
});

// ── Device status ─────────────────────────────────────────────────────────

async function pcStatus(userId: string): Promise<MobilePcStatus> {
  const status = desktopStatus(userId);
  let cpuPercent: number | null = null;
  let memoryPercent: number | null = null;
  let batteryPercent: number | null = null;
  let uptimeSeconds = Math.round(os.uptime());
  try {
    const metrics = await systemMetrics(userId);
    cpuPercent = metrics.cpu.usagePercent ?? null;
    memoryPercent = metrics.memory.usagePercent ?? null;
    batteryPercent = metrics.battery?.percent ?? null;
    uptimeSeconds = metrics.uptimeSeconds ?? uptimeSeconds;
  } catch {
    /* metrics are best-effort; the PC still answered */
  }
  return {
    online: true,
    hostConnected: status.host.connected,
    platform: status.host.platform || process.platform,
    cpuPercent,
    memoryPercent,
    batteryPercent,
    uptimeSeconds,
    apps: [],
    checkedAt: new Date().toISOString(),
  };
}

function wakePrerequisites(): MobileStatus['wake'] {
  const prefs = getPrefs().mobile;
  const mac = prefs.wolMac ? maskMac(prefs.wolMac) : null;
  const missing: string[] = [];
  if (!prefs.wolMac) missing.push('a MAC address');
  if (!prefs.wolRelayUrl && !prefs.wolBroadcast) missing.push('a relay URL or broadcast address');
  if (!prefs.pcHealthUrl) missing.push('a health URL to confirm the PC woke');
  return {
    macConfigured: Boolean(prefs.wolMac && parseMac(prefs.wolMac)),
    relayConfigured: Boolean(prefs.wolRelayUrl),
    healthUrlConfigured: Boolean(prefs.pcHealthUrl && validHealthUrl(prefs.pcHealthUrl)),
    broadcast: prefs.wolBroadcast ?? null,
    port: prefs.wolPort ?? 9,
    timeoutMs: prefs.wolTimeoutMs ?? 90_000,
    detail: missing.length
      ? `Wake-on-LAN needs ${missing.join(', ')}. Configure it in Settings → Mobile devices.`
      : `Ready — MAC ${mac}, sent through ${prefs.wolRelayUrl ? 'the relay' : 'a local broadcast'}.`,
  };
}

mobileRouter.get('/mobile/status', async (req, res) => {
  const prefs = getPrefs();
  const device = req.deviceId ? deviceById(req.deviceId) : null;
  if (req.deviceId && !device) {
    res.status(401).json({ error: 'That device has been revoked. Pair again from the desktop.' });
    return;
  }
  const kind = classifyConnection(req.socket.remoteAddress);
  const pc = await pcStatus(req.userId as string);
  const rows = db
    .prepare<[], { id: string; kind: string; message: string; created_at: string }>(
      'SELECT id, kind, message, created_at FROM activity_logs ORDER BY created_at DESC LIMIT 8',
    )
    .all();
  const status: MobileStatus = {
    device:
      device ?? {
        id: 'desktop-panel',
        name: 'This desktop',
        platform: 'web',
        model: '',
        scope: 'control',
        createdAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
        expiresAt: '',
        revokedAt: null,
        connection: kind,
      },
    pc,
    connection: kind,
    origin: originOf(req),
    pairingRequired: kind !== 'loopback',
    devices: listDevices().filter((entry) => !entry.revokedAt).length,
    unreadNotifications: unreadNotifications(),
    desktopEnabled: prefs.desktop.enabled,
    emergencyStopped: prefs.desktop.emergencyStopped,
    wake: wakePrerequisites(),
    activity: rows.map((row) => ({ id: row.id, kind: row.kind, message: row.message, createdAt: row.created_at })),
  };
  res.json(status);
});

mobileRouter.get('/mobile/connection', (req, res) => {
  const kind = classifyConnection(req.socket.remoteAddress);
  res.json({ connection: kind, label: connectionLabel(kind), origin: originOf(req) });
});

// ── Notifications ─────────────────────────────────────────────────────────

mobileRouter.get('/mobile/notifications', (_req, res) => {
  res.json({ notifications: notifications(60), unread: unreadNotifications() });
});

mobileRouter.post('/mobile/notifications/read', (req, res) => {
  const schema = z.object({ ids: z.array(z.string()).max(100).optional() });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid notification request.' });
    return;
  }
  markNotificationsRead(parsed.data.ids);
  res.json({ ok: true, unread: unreadNotifications() });
});

mobileRouter.get('/mobile/audit', (_req, res) => {
  res.json({ entries: auditEntries(80) });
});

// ── Settings ──────────────────────────────────────────────────────────────

const settingsSchema = z.object({
  enabled: z.boolean().optional(),
  wolMac: z.string().max(40).nullable().optional(),
  wolBroadcast: z.string().max(60).nullable().optional(),
  wolPort: z.number().int().min(1).max(65535).optional(),
  wolTimeoutMs: z.number().int().min(15_000).max(300_000).optional(),
  wolRelayUrl: z.string().max(300).nullable().optional(),
  pcHealthUrl: z.string().max(300).nullable().optional(),
  quickActions: z.array(z.string().max(60)).max(20).optional(),
  notifyOnStartup: z.boolean().optional(),
  startupEnabled: z.boolean().optional(),
  /** Write-only; stored encrypted and never returned. */
  relayToken: z.string().max(200).nullable().optional(),
});

mobileRouter.put('/mobile/settings', (req, res) => {
  const parsed = settingsSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid mobile settings.' });
    return;
  }
  const body = parsed.data;
  const patch: Record<string, unknown> = {};
  if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
  if (typeof body.notifyOnStartup === 'boolean') patch.notifyOnStartup = body.notifyOnStartup;
  if (typeof body.startupEnabled === 'boolean') patch.startupEnabled = body.startupEnabled;
  if (typeof body.wolPort === 'number') patch.wolPort = body.wolPort;
  if (typeof body.wolTimeoutMs === 'number') patch.wolTimeoutMs = body.wolTimeoutMs;
  if (body.quickActions) patch.quickActions = body.quickActions.filter((id) => QUICK_ACTIONS.some((a) => a.id === id));
  if (body.wolMac !== undefined) {
    if (body.wolMac === null || body.wolMac === '') patch.wolMac = null;
    else {
      const mac = parseMac(body.wolMac);
      if (!mac) {
        res.status(400).json({ error: 'That is not a valid MAC address (use AA:BB:CC:DD:EE:FF).' });
        return;
      }
      patch.wolMac = formatMac(mac);
    }
  }
  if (body.wolBroadcast !== undefined) {
    if (body.wolBroadcast === null || body.wolBroadcast === '') patch.wolBroadcast = null;
    else if (!isValidBroadcast(body.wolBroadcast)) {
      res.status(400).json({ error: 'Broadcast address must look like 192.168.1.255.' });
      return;
    } else patch.wolBroadcast = body.wolBroadcast;
  }
  if (body.wolRelayUrl !== undefined) {
    if (body.wolRelayUrl === null || body.wolRelayUrl === '') patch.wolRelayUrl = null;
    else if (!validHealthUrl(body.wolRelayUrl)) {
      res.status(400).json({ error: 'Relay URL must start with http:// or https://.' });
      return;
    } else patch.wolRelayUrl = body.wolRelayUrl;
  }
  if (body.pcHealthUrl !== undefined) {
    if (body.pcHealthUrl === null || body.pcHealthUrl === '') patch.pcHealthUrl = null;
    else if (!validHealthUrl(body.pcHealthUrl)) {
      res.status(400).json({ error: 'Health URL must start with http:// or https://.' });
      return;
    } else patch.pcHealthUrl = body.pcHealthUrl;
  }
  savePrefs({ mobile: patch as never });
  if (body.relayToken !== undefined) {
    if (body.relayToken) setCredential('wol_relay_token', body.relayToken.trim());
    else deleteCredential('wol_relay_token');
  }
  activity('mobile', 'Mobile connection settings updated');
  const prefs = getPrefs().mobile;
  res.json({
    enabled: prefs.enabled,
    wake: wakePrerequisites(),
    quickActions: prefs.quickActions.length ? prefs.quickActions : DEFAULT_QUICK_ACTIONS,
    notifyOnStartup: prefs.notifyOnStartup,
    startupEnabled: prefs.startupEnabled,
    relayTokenConfigured: Boolean(resolveApiKey('wol_relay_token')),
  });
});

mobileRouter.get('/mobile/settings', (_req, res) => {
  const prefs = getPrefs().mobile;
  res.json({
    enabled: prefs.enabled,
    wolMac: prefs.wolMac,
    wolBroadcast: prefs.wolBroadcast,
    wolPort: prefs.wolPort,
    wolTimeoutMs: prefs.wolTimeoutMs,
    wolRelayUrl: prefs.wolRelayUrl,
    pcHealthUrl: prefs.pcHealthUrl,
    quickActions: prefs.quickActions.length ? prefs.quickActions : DEFAULT_QUICK_ACTIONS,
    available: QUICK_ACTIONS,
    notifyOnStartup: prefs.notifyOnStartup,
    startupEnabled: prefs.startupEnabled,
    relayTokenConfigured: Boolean(resolveApiKey('wol_relay_token')),
    wake: wakePrerequisites(),
  });
});

// ── Wake-on-LAN ───────────────────────────────────────────────────────────

mobileRouter.post('/mobile/wake', wakeLimiter, async (req, res) => {
  const prefs = getPrefs().mobile;
  const prerequisites = wakePrerequisites();
  if (!prefs.wolMac || !parseMac(prefs.wolMac)) {
    res.status(400).json({
      error: 'Wake-on-LAN is not configured. Add the PC’s MAC address in Settings → Mobile devices.',
      code: 'wol_not_configured',
      wake: prerequisites,
    });
    return;
  }
  const timeoutMs = Math.min(300_000, Math.max(15_000, Number(req.body?.timeoutMs) || prefs.wolTimeoutMs));
  const startedAt = new Date().toISOString();
  let result: WakeResult;

  if (prefs.wolRelayUrl) {
    const relay = await askRelay(prefs.wolRelayUrl, resolveApiKey('wol_relay_token'), prefs.wolMac);
    result = {
      phase: relay.ok ? 'sent' : 'failed',
      sent: relay.ok,
      via: 'relay',
      mac: maskMac(prefs.wolMac),
      startedAt,
      timeoutMs,
      detail: relay.message,
    };
  } else {
    try {
      const sent = await sendMagicPacket(prefs.wolMac, {
        address: prefs.wolBroadcast ?? undefined,
        port: prefs.wolPort,
      });
      result = {
        phase: sent.sent ? 'sent' : 'failed',
        sent: sent.sent,
        via: 'server',
        mac: maskMac(prefs.wolMac),
        startedAt,
        timeoutMs,
        detail: sent.sent
          ? `Sent ${sent.packets} magic packet(s) to ${sent.address} from this PC. This cannot wake a powered-down machine — use the relay for that.`
          : 'No magic packet could be sent. Check the broadcast address and adapter.',
      };
    } catch (error) {
      result = {
        phase: 'failed',
        sent: false,
        via: 'none',
        mac: maskMac(prefs.wolMac),
        startedAt,
        timeoutMs,
        detail: (error as Error).message,
      };
    }
  }

  audit('wol.send', result.detail, req.deviceId ?? null, auditIp(req));
  activity('mobile', `Wake packet ${result.sent ? 'sent' : 'failed'} via ${result.via}`);
  res.status(result.sent ? 200 : 400).json(result);
});

// ── Remote screenshot ─────────────────────────────────────────────────────

mobileRouter.get('/mobile/screenshot', async (req, res) => {
  const userId = req.userId as string;
  try {
    const result = await executeDesktopOp(
      { userId, source: 'mobile', confirmed: false },
      'screenshot.capture',
      {},
    );
    if (!result.ok) {
      res.status(428).json({ error: result.summary, code: 'screenshot_failed', data: result.data });
      return;
    }
    const path = (result.data as { path?: string } | undefined)?.path;
    if (!path || !fs.existsSync(path)) {
      res.status(500).json({ error: 'The capture was made but its file could not be read.' });
      return;
    }
    const stat = fs.statSync(path);
    if (stat.size > 12 * 1024 * 1024) {
      res.status(413).json({ error: 'The screenshot is too large to transfer. Capture a single monitor instead.' });
      return;
    }
    const image = fs.readFileSync(path).toString('base64');
    res.json({
      id: path.split(/[\\/]/).pop() ?? 'capture',
      capturedAt: stat.mtime.toISOString(),
      bytes: stat.size,
      image: `data:image/png;base64,${image}`,
      pc: desktopStatus(userId).host,
    });
  } catch (error) {
    if (error instanceof DesktopError) {
      res.status(error.httpStatus).json({ error: error.message, code: error.code });
      return;
    }
    res.status(500).json({ error: (error as Error).message });
  }
});

// ── Wake relay address helpers (desktop convenience) ──────────────────────

mobileRouter.get('/mobile/relay-info', (req, res) => {
  // `req` is used below for the origin.
  const interfaces = os.networkInterfaces();
  const addresses: { name: string; address: string }[] = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      addresses.push({ name, address: entry.address });
    }
  }
  res.json({
    hostName: hostName(),
    addresses,
    port: Number(process.env.PORT ?? 3000),
    origin: originOf(req),
    relayHint: 'Run `node scripts/wol-relay.mjs` on a device that is always on.',
  });
});
