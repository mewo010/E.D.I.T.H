/**
 * PC-control API: status, panels, permissions, the native host channel and the
 * emergency stop. Every mutating route requires the same-origin session that
 * the rest of the API uses; the native channel is only useful inside Tauri.
 */
import { Router } from 'express';
import { z } from 'zod';
import fs from 'node:fs';
import type { Request, Response } from 'express';
import { db } from '../db.js';
import { getPrefs, savePrefs } from '../settings.js';
import { activity } from '../security.js';
import { attachChannel, settleResult } from '../desktop/broker.js';
import {
  clipboardEntries,
  clearClipboardHistory,
  desktopStatus,
  executeDesktopOp,
  listInstalledApps,
  listWindows,
  screenshotPath,
  systemMetrics,
} from '../desktop/ops.js';
import { addApprovedRoot, DesktopError, removeApprovedRoot, approvedRoots } from '../desktop/policy.js';
import { DESKTOP_PERMISSION_LEVELS, effectivePermissions } from '../../shared/desktop.js';
import type { DesktopPermissionLevel } from '../../shared/types.js';

export const desktopRouter = Router();

function userId(req: Request): string {
  return req.userId as string;
}

function fail(res: Response, error: unknown): void {
  if (error instanceof DesktopError) {
    res.status(error.httpStatus).json({ error: error.message, code: error.code });
    return;
  }
  res.status(500).json({ error: (error as Error).message });
}

desktopRouter.get('/desktop/status', (req, res) => {
  res.json(desktopStatus(userId(req)));
});

desktopRouter.get('/desktop/apps', async (req, res) => {
  try {
    const status = desktopStatus(userId(req));
    if (!status.host.connected) {
      res.json({ apps: [], hostConnected: false });
      return;
    }
    res.json({ apps: await listInstalledApps(userId(req)), hostConnected: true });
  } catch (error) {
    fail(res, error);
  }
});

desktopRouter.get('/desktop/windows', async (req, res) => {
  const status = desktopStatus(userId(req));
  if (!status.host.connected) {
    res.json({ windows: [], hostConnected: false });
    return;
  }
  try {
    res.json({ windows: await listWindows(userId(req)), hostConnected: true });
  } catch (error) {
    fail(res, error);
  }
});

desktopRouter.get('/desktop/system', async (req, res) => {
  try {
    res.json(await systemMetrics(userId(req)));
  } catch (error) {
    fail(res, error);
  }
});

const executeSchema = z.object({
  op: z.string().min(2).max(60),
  args: z.record(z.unknown()).optional(),
  /** The interface confirmed this call with the operator. */
  confirm: z.boolean().optional(),
});

desktopRouter.post('/desktop/execute', async (req, res) => {
  const parsed = executeSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid operation request.' });
    return;
  }
  const ctx = userId(req);
  const prefs = getPrefs(ctx).desktop;
  const permissions = effectivePermissions(prefs.permissions);
  try {
    // Panels act on a deliberate click; consequential operations must still
    // carry `confirm: true` from the interface's confirmation dialog.
    const result = await executeDesktopOp(
      { userId: ctx, source: req.deviceId ? 'mobile' : 'panel', confirmed: parsed.data.confirm === true },
      parsed.data.op,
      parsed.data.args ?? {},
    );
    if (!result.ok && result.data && (result.data as { error?: string }).error === 'confirmation_required') {
      res.status(428).json({ ...result, requiresConfirmation: true, permissions });
      return;
    }
    res.status(result.ok ? 200 : 400).json(result);
  } catch (error) {
    fail(res, error);
  }
});

desktopRouter.put('/desktop/settings', (req, res) => {
  const schema = z.object({
    enabled: z.boolean().optional(),
    emergencyStopped: z.boolean().optional(),
    permissions: z.record(z.enum(['allow', 'ask', 'deny'])).optional(),
    extraRoots: z.array(z.string().max(400)).max(20).optional(),
    clipboardHistoryEnabled: z.boolean().optional(),
    workspace: z
      .object({
        apps: z.array(z.string().max(120)).max(12).optional(),
        folders: z.array(z.string().max(400)).max(12).optional(),
        urls: z.array(z.string().max(400)).max(12).optional(),
      })
      .optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid desktop settings.' });
    return;
  }
  const ctx = userId(req);
  const current = getPrefs(ctx).desktop;
  const patch = parsed.data;
  savePrefs(
    {
      desktop: {
        ...patch,
        ...(patch.permissions
          ? {
              permissions: Object.fromEntries(
                Object.entries(patch.permissions).filter(([, level]) =>
                  DESKTOP_PERMISSION_LEVELS.includes(level as DesktopPermissionLevel),
                ),
              ),
            }
          : {}),
        workspace: patch.workspace ? { ...current.workspace, ...patch.workspace } : current.workspace,
      },
    },
    ctx,
  );
  if (typeof patch.enabled === 'boolean') {
    activity('desktop', patch.enabled ? 'PC control enabled' : 'PC control disabled');
  }
  res.json(desktopStatus(ctx));
});

desktopRouter.post('/desktop/roots', (req, res) => {
  const schema = z.object({ path: z.string().min(2).max(400) });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a folder path.' });
    return;
  }
  try {
    const roots = addApprovedRoot(parsed.data.path, userId(req));
    activity('desktop', `Approved folder ${parsed.data.path}`);
    res.json({ roots });
  } catch (error) {
    fail(res, error);
  }
});

desktopRouter.delete('/desktop/roots', (req, res) => {
  const target = typeof req.query.path === 'string' ? req.query.path : '';
  if (!target) {
    res.status(400).json({ error: 'Provide the folder to remove.' });
    return;
  }
  res.json({ roots: removeApprovedRoot(target, userId(req)) });
});

desktopRouter.post('/desktop/emergency-stop', async (req, res) => {
  const ctx = userId(req);
  savePrefs({ desktop: { emergencyStopped: true } }, ctx);
  activity('security', 'Emergency stop engaged — all PC control blocked');
  try {
    const { callHost } = await import('../desktop/broker.js');
    await callHost(ctx, 'system.emergency-stop', {}, 3000);
  } catch {
    /* the flag already blocks everything, even if the host is gone */
  }
  res.json(desktopStatus(ctx));
});

desktopRouter.post('/desktop/emergency-stop/clear', (req, res) => {
  const ctx = userId(req);
  savePrefs({ desktop: { emergencyStopped: false } }, ctx);
  activity('security', 'Emergency stop cleared');
  res.json(desktopStatus(ctx));
});

desktopRouter.get('/desktop/clipboard/history', (req, res) => {
  res.json({
    entries: clipboardEntries(userId(req)),
    enabled: getPrefs(userId(req)).desktop.clipboardHistoryEnabled,
  });
});

desktopRouter.delete('/desktop/clipboard/history', (req, res) => {
  res.json({ cleared: clearClipboardHistory(userId(req)) });
});

desktopRouter.get('/desktop/screenshots/:id', (req, res) => {
  const target = screenshotPath(req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Screenshot not found.' });
    return;
  }
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.type('png');
  fs.createReadStream(target).pipe(res);
});

desktopRouter.get('/desktop/activity', (req, res) => {
  const rows = db
    .prepare<[string, number], { id: string; kind: string; message: string; created_at: string }>(
      `SELECT id, kind, message, created_at FROM activity_logs
       WHERE user_id = ? AND (kind = 'desktop' OR message LIKE 'desktop\_%' ESCAPE '\\' OR message LIKE '%desktop%')
       ORDER BY created_at DESC LIMIT ?`,
    )
    .all(userId(req), 60);
  res.json({
    activity: rows.map((row) => ({ id: row.id, kind: row.kind, message: row.message, createdAt: row.created_at })),
  });
});

// ── Native host channel ───────────────────────────────────────────────────

desktopRouter.get('/desktop/channel', (req, res) => {
  const platform = typeof req.query.platform === 'string' ? req.query.platform.slice(0, 40) : process.platform;
  const version = typeof req.query.version === 'string' ? req.query.version.slice(0, 40) : '';
  const capabilities =
    typeof req.query.capabilities === 'string'
      ? req.query.capabilities.split(',').map((entry) => entry.trim().slice(0, 40)).filter(Boolean).slice(0, 40)
      : [];
  const channel = attachChannel(userId(req), { platform, version, capabilities }, res);
  req.on('close', channel.close);
  res.on('close', channel.close);
});

desktopRouter.post('/desktop/channel/result', (req, res) => {
  const schema = z.object({
    id: z.string().min(8).max(80),
    ok: z.boolean(),
    result: z.unknown().optional(),
    error: z.string().max(2000).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid channel result.' });
    return;
  }
  const accepted = settleResult(userId(req), parsed.data.id, parsed.data);
  res.status(accepted ? 200 : 404).json({ accepted });
});

desktopRouter.get('/desktop/roots', (req, res) => {
  res.json({ roots: approvedRoots(userId(req)) });
});
