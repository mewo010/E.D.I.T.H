/**
 * The permission-controlled PC-control operation registry.
 *
 * Every operation — whether requested by the model, the voice loop or a panel
 * button — passes through `executeDesktopOp`: master switch, emergency stop,
 * per-op permission, zod validation, approved-path checks, then execution and
 * an activity-log entry. Native operations are forwarded to the Tauri layer
 * over the authenticated broker; file operations run in this process because
 * the server is local to the same machine.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod';
import { getPrefs } from '../settings.js';
import { activity } from '../security.js';
import { callHost, hostInfo, isHostConnected } from './broker.js';
import { DesktopError, approvedRoots, desktopDataDir, safeChild, safePath, screenshotDir } from './policy.js';
import { DESKTOP_OPS, decidePermission, effectivePermissions, findDesktopOp } from '../../shared/desktop.js';
import type {
  DesktopApp,
  DesktopClipboardEntry,
  DesktopExecResult,
  DesktopProcessInfo,
  DesktopScreenshot,
  DesktopStatus,
  DesktopSystemMetrics,
  DesktopWindow,
} from '../../shared/types.js';

export interface DesktopContext {
  userId: string;
  source: 'chat' | 'panel' | 'voice' | 'mobile';
  /** True when a human approved this exact call. */
  confirmed?: boolean;
}

type Handler = (args: Record<string, unknown>, ctx: DesktopContext) => Promise<{ summary: string; data: unknown }>;

const appCache = new Map<string, { at: number; apps: DesktopApp[] }>();
const clipboardHistory = new Map<string, DesktopClipboardEntry[]>();
const APP_CACHE_MS = 60_000;

export function desktopStatus(userId: string): DesktopStatus {
  const prefs = getPrefs(userId).desktop;
  const permissions = effectivePermissions(prefs.permissions);
  return {
    enabled: prefs.enabled,
    emergencyStopped: prefs.emergencyStopped,
    nativePlatform: process.platform === 'win32',
    host: hostInfo(userId),
    permissions,
    ops: [...DESKTOP_OPS],
    roots: approvedRoots(userId),
    workspace: prefs.workspace,
    clipboardHistoryEnabled: prefs.clipboardHistoryEnabled,
  };
}

function assertAvailable(ctx: DesktopContext): void {
  const prefs = getPrefs(ctx.userId).desktop;
  if (prefs.emergencyStopped) {
    throw new DesktopError('Emergency stop is engaged. Clear it in the PC control panel before running anything.', 'emergency_stop', 423);
  }
  if (!prefs.enabled) {
    throw new DesktopError('PC control is disabled. Enable it in Settings → Desktop first.', 'desktop_disabled', 403);
  }
}

const OPS: Record<string, { schema: z.ZodTypeAny; handler: Handler }> = {
  'app.list': {
    schema: z.object({}),
    handler: async (_args, ctx) => {
      const apps = await listInstalledApps(ctx.userId, true);
      return {
        summary: `${apps.length} installed application${apps.length === 1 ? '' : 's'} found in the Start menu.`,
        data: { apps },
      };
    },
  },
  'app.launch': {
    schema: z.object({ name: z.string().min(1).max(120).optional(), target: z.string().min(3).max(400).optional() }),
    handler: async (args, ctx) => {
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      const target = typeof args.target === 'string' ? args.target.trim() : '';
      if (!name && !target) throw new DesktopError('Say which application to open.', 'missing_name');
      const apps = await listInstalledApps(ctx.userId, !target);
      const chosen = target ? { name: name || path.basename(target), target, source: 'custom' as const } : matchApp(apps, name);
      if (!chosen) {
        throw new DesktopError(
          `No installed application matches "${name}". Try one of: ${apps.slice(0, 6).map((a) => a.name).join(', ')}.`,
          'app_not_found',
          404,
        );
      }
      const result = (await callHost(ctx.userId, 'app.launch', { target: chosen.target, name: chosen.name })) as {
        launched?: boolean;
        pid?: number;
      };
      return {
        summary: `Opened ${chosen.name}.`,
        data: { app: chosen, launched: result?.launched !== false, pid: result?.pid ?? null },
      };
    },
  },
  'app.close': {
    schema: z.object({ name: z.string().min(1).max(120) }),
    handler: async (args, ctx) => {
      const name = String(args.name).trim();
      const windows = await listWindows(ctx.userId);
      const match = windows.find((w) => w.title.toLowerCase().includes(name.toLowerCase())) ??
        windows.find((w) => w.process.toLowerCase().includes(name.toLowerCase()));
      if (!match) throw new DesktopError(`I cannot see a running window for "${name}".`, 'not_found', 404);
      await callHost(ctx.userId, 'app.close', { pid: match.pid, title: match.title });
      return {
        summary: `Asked ${match.process || match.title} to close (a save prompt may appear).`,
        data: { pid: match.pid, title: match.title, process: match.process },
      };
    },
  },
  'window.list': {
    schema: z.object({}),
    handler: async (_args, ctx) => {
      const windows = await listWindows(ctx.userId);
      return {
        summary: `${windows.length} visible window${windows.length === 1 ? '' : 's'}.`,
        data: { windows },
      };
    },
  },
  'window.control': {
    schema: z.object({
      title: z.string().min(1).max(200),
      action: z.enum(['focus', 'minimize', 'maximize', 'restore', 'move']),
      x: z.number().int().min(-10000).max(10000).optional(),
      y: z.number().int().min(-10000).max(10000).optional(),
      width: z.number().int().min(200).max(10000).optional(),
      height: z.number().int().min(120).max(10000).optional(),
    }),
    handler: async (args, ctx) => {
      const query = String(args.title).toLowerCase();
      const windows = await listWindows(ctx.userId);
      const match =
        windows.find((w) => w.title.toLowerCase() === query) ??
        windows.find((w) => w.title.toLowerCase().includes(query)) ??
        windows.find((w) => w.process.toLowerCase().includes(query));
      if (!match) throw new DesktopError(`No visible window matches "${args.title}".`, 'not_found', 404);
      const rect =
        args.action === 'move'
          ? {
              x: typeof args.x === 'number' ? args.x : match.rect.x,
              y: typeof args.y === 'number' ? args.y : match.rect.y,
              width: typeof args.width === 'number' ? args.width : match.rect.width,
              height: typeof args.height === 'number' ? args.height : match.rect.height,
            }
          : undefined;
      await callHost(ctx.userId, 'window.action', { id: match.id, action: args.action, rect });
      return {
        summary: `${String(args.action)[0].toUpperCase()}${String(args.action).slice(1)}d "${match.title}".`,
        data: { window: match, action: args.action, rect: rect ?? match.rect },
      };
    },
  },
  'file.list': {
    schema: z.object({ path: z.string().min(1).max(400).optional(), limit: z.number().int().min(1).max(500).optional() }),
    handler: async (args, ctx) => {
      const dir = safePath(typeof args.path === 'string' ? args.path : os.homedir(), {
        userId: ctx.userId,
        mustExist: true,
        mustBeDirectory: true,
      });
      const entries = await listDirectory(dir, typeof args.limit === 'number' ? args.limit : 200);
      return { summary: `${entries.length} item${entries.length === 1 ? '' : 's'} in ${dir}.`, data: { path: dir, entries } };
    },
  },
  'file.search': {
    schema: z.object({
      query: z.string().min(1).max(120),
      path: z.string().min(1).max(400).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    handler: async (args, ctx) => {
      const start = safePath(typeof args.path === 'string' ? args.path : os.homedir(), {
        userId: ctx.userId,
        mustExist: true,
        mustBeDirectory: true,
      });
      const results = await searchFiles(start, String(args.query), typeof args.limit === 'number' ? args.limit : 40);
      return {
        summary: results.length ? `${results.length} match(es) for "${args.query}" in ${start}.` : `No files matched "${args.query}".`,
        data: { path: start, query: args.query, results },
      };
    },
  },
  'file.info': {
    schema: z.object({ path: z.string().min(1).max(400) }),
    handler: async (args, ctx) => {
      const target = safePath(String(args.path), { userId: ctx.userId, mustExist: true });
      const info = await fileInfo(target);
      return { summary: `${info.name} — ${info.type}${info.type === 'file' ? `, ${formatBytes(info.size)}` : ''}.`, data: info };
    },
  },
  'file.open': {
    schema: z.object({ path: z.string().min(1).max(400) }),
    handler: async (args, ctx) => {
      const target = safePath(String(args.path), { userId: ctx.userId, mustExist: true });
      await callHost(ctx.userId, 'shell.open', { path: target });
      return { summary: `Opened ${path.basename(target)} with its default application.`, data: { path: target } };
    },
  },
  'file.mkdir': {
    schema: z.object({
      path: z.string().min(1).max(400).optional(),
      parent: z.string().min(1).max(400).optional(),
      name: z.string().min(1).max(120).optional(),
    }),
    handler: async (args, ctx) => {
      const target = resolveTarget(args, ctx);
      const checked = safePath(target, { userId: ctx.userId, allowMissingParents: true });
      if (fs.existsSync(checked)) throw new DesktopError(`"${path.basename(checked)}" already exists.`, 'exists', 409);
      await fsp.mkdir(checked, { recursive: false });
      return { summary: `Created folder "${path.basename(checked)}".`, data: { path: checked } };
    },
  },
  'file.write': {
    schema: z.object({
      path: z.string().min(1).max(400).optional(),
      parent: z.string().min(1).max(400).optional(),
      name: z.string().min(1).max(120).optional(),
      content: z.string().max(200_000),
      overwrite: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const target = resolveTarget(args, ctx);
      const checked = safePath(target, { userId: ctx.userId, allowMissingParents: true });
      const ext = path.extname(checked).toLowerCase();
      if (ext && !TEXT_EXTENSIONS.has(ext)) {
        throw new DesktopError(`E.D.I.T.H. only writes text files (${[...TEXT_EXTENSIONS].join(', ')}).`, 'extension_blocked', 403);
      }
      const exists = fs.existsSync(checked);
      if (exists && !args.overwrite) {
        throw new DesktopError(`"${path.basename(checked)}" already exists. Ask me to overwrite it explicitly.`, 'exists', 409);
      }
      if (exists && !fs.statSync(checked).isFile()) {
        throw new DesktopError('That path is not a file.', 'not_a_file');
      }
      await fsp.writeFile(checked, String(args.content ?? ''), 'utf8');
      activity('desktop', `${exists ? 'Overwrote' : 'Created'} text file ${checked}`);
      return {
        summary: `${exists ? 'Overwrote' : 'Created'} "${path.basename(checked)}" (${formatBytes(Buffer.byteLength(String(args.content ?? '')))}).`,
        data: { path: checked, overwritten: exists },
      };
    },
  },
  'file.move': {
    schema: z.object({
      path: z.string().min(1).max(400),
      destination: z.string().min(1).max(400),
      overwrite: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const source = safePath(String(args.path), { userId: ctx.userId, mustExist: true });
      const candidate = safePath(String(args.destination), { userId: ctx.userId, allowMissingParents: true });
      const destination =
        fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()
          ? path.join(candidate, path.basename(source))
          : candidate;
      const checkedDestination = safePath(destination, { userId: ctx.userId, allowMissingParents: true });
      if (checkedDestination === source) throw new DesktopError('Source and destination are the same.', 'same_path');
      if (fs.existsSync(checkedDestination) && !args.overwrite) {
        throw new DesktopError(`"${path.basename(checkedDestination)}" already exists at the destination.`, 'exists', 409);
      }
      try {
        await fsp.rename(source, checkedDestination);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
        await fsp.copyFile(source, checkedDestination);
        await fsp.unlink(source);
      }
      return {
        summary: `Moved "${path.basename(source)}" to ${path.dirname(checkedDestination)}.`,
        data: { from: source, to: checkedDestination },
      };
    },
  },
  'file.rename': {
    schema: z.object({ path: z.string().min(1).max(400), name: z.string().min(1).max(120) }),
    handler: async (args, ctx) => {
      const source = safePath(String(args.path), { userId: ctx.userId, mustExist: true });
      const parent = path.dirname(source);
      const destination = safeChild(parent, String(args.name), { userId: ctx.userId });
      if (fs.existsSync(destination)) throw new DesktopError(`"${path.basename(destination)}" already exists.`, 'exists', 409);
      const ext = path.extname(destination).toLowerCase();
      const sourceExt = path.extname(source).toLowerCase();
      if (sourceExt && !ext) throw new DesktopError('Keep a file extension when renaming.', 'extension_required');
      if (ext && !TEXT_EXTENSIONS.has(ext) && ext !== sourceExt) {
        throw new DesktopError('That extension is not allowed for renamed text files.', 'extension_blocked', 403);
      }
      await fsp.rename(source, destination);
      return { summary: `Renamed "${path.basename(source)}" to "${path.basename(destination)}".`, data: { from: source, to: destination } };
    },
  },
  'file.delete': {
    schema: z.object({ path: z.string().min(1).max(400), confirm: z.boolean().optional() }),
    handler: async (args, ctx) => {
      const target = safePath(String(args.path), { userId: ctx.userId, mustExist: true });
      const stat = await fsp.stat(target);
      if (stat.isDirectory()) {
        throw new DesktopError('Folders are never deleted automatically. Move the files you no longer need instead.', 'directory_delete_refused', 403);
      }
      if (!args.confirm) throw new DesktopError('Deleting a file needs explicit confirmation.', 'confirmation_required', 428);
      await fsp.unlink(target);
      activity('desktop', `Deleted file ${target}`);
      return { summary: `Deleted "${path.basename(target)}".`, data: { path: target } };
    },
  },
  'clipboard.read': {
    schema: z.object({}),
    handler: async (_args, ctx) => {
      const result = (await callHost(ctx.userId, 'clipboard.read')) as { text?: string };
      const text = typeof result?.text === 'string' ? result.text : '';
      return {
        summary: text ? `Clipboard holds ${text.length} character(s).` : 'The clipboard is empty or contains no text.',
        data: { text },
      };
    },
  },
  'clipboard.write': {
    schema: z.object({ text: z.string().max(200_000) }),
    handler: async (args, ctx) => {
      const text = String(args.text ?? '');
      if (!text.trim()) throw new DesktopError('There is no text to copy.', 'empty_text');
      await callHost(ctx.userId, 'clipboard.write', { text });
      recordClipboard(ctx.userId, text, 'assistant');
      return { summary: `Copied ${text.length} character(s) to the clipboard.`, data: { length: text.length } };
    },
  },
  'clipboard.capture': {
    schema: z.object({}),
    handler: async (_args, ctx) => {
      const result = (await callHost(ctx.userId, 'clipboard.read')) as { text?: string };
      const text = typeof result?.text === 'string' ? result.text : '';
      if (!text.trim()) throw new DesktopError('The clipboard has no text to save.', 'empty_clipboard');
      const entry = recordClipboard(ctx.userId, text, 'user');
      return { summary: `Saved ${text.length} character(s) to clipboard history.`, data: entry };
    },
  },
  'screenshot.capture': {
    schema: z.object({ monitor: z.number().int().min(0).max(8).optional(), savePath: z.string().min(1).max(400).optional() }),
    handler: async (args, ctx) => {
      const id = crypto.randomUUID();
      const target = path.join(screenshotDir(), `${id}.png`);
      const result = (await callHost(ctx.userId, 'screenshot.capture', {
        path: target,
        monitor: typeof args.monitor === 'number' ? args.monitor : 0,
      })) as { width?: number; height?: number; path?: string };
      if (!fs.existsSync(target)) {
        throw new DesktopError('The desktop layer reported a capture but wrote no image.', 'capture_failed', 502);
      }
      let savedPath: string | undefined;
      if (typeof args.savePath === 'string' && args.savePath.trim()) {
        const requested = safePath(args.savePath, { userId: ctx.userId });
        const destination =
          fs.existsSync(requested) && fs.statSync(requested).isDirectory()
            ? path.join(requested, `screenshot-${new Date().toISOString().replace(/[:.]/g, '-')}.png`)
            : requested;
        const checked = safePath(destination, { userId: ctx.userId, allowMissingParents: true });
        await fsp.copyFile(target, checked);
        savedPath = checked;
      }
      const shot: DesktopScreenshot = {
        id,
        url: `/api/desktop/screenshots/${id}`,
        width: result?.width ?? 0,
        height: result?.height ?? 0,
        createdAt: new Date().toISOString(),
        ...(savedPath ? { savedPath } : {}),
      };
      activity('desktop', `Captured the screen (${shot.width}×${shot.height})${savedPath ? ` and saved it to ${savedPath}` : ''}`);
      return {
        summary: `Captured the screen (${shot.width}×${shot.height})${savedPath ? ` and saved it to ${savedPath}` : ''}.`,
        data: shot,
      };
    },
  },
  'system.info': {
    schema: z.object({}),
    handler: async (_args, ctx) => {
      const metrics = await systemMetrics(ctx.userId);
      return {
        summary: `CPU ${metrics.cpu.usagePercent}% · RAM ${metrics.memory.usagePercent}% (${metrics.memory.usedMb} of ${metrics.memory.totalMb} MB) · up ${formatUptime(metrics.uptimeSeconds)}${metrics.battery?.present ? ` · battery ${metrics.battery.percent}%` : ''}.`,
        data: metrics,
      };
    },
  },
  'system.volume': {
    schema: z.object({ action: z.enum(['up', 'down', 'mute']), steps: z.number().int().min(1).max(10).optional() }),
    handler: async (args, ctx) => {
      const action = String(args.action);
      const steps = typeof args.steps === 'number' ? args.steps : 2;
      await callHost(ctx.userId, 'system.volume', { action, steps });
      const summary =
        action === 'mute' ? 'Toggled system mute.' : `Turned the volume ${action === 'up' ? 'up' : 'down'} ${steps} step(s).`;
      return { summary, data: { action, steps } };
    },
  },
  'workspace.open': {
    schema: z.object({}),
    handler: async (_args, ctx) => {
      const workspace = getPrefs(ctx.userId).desktop.workspace;
      const steps: { target: string; kind: string; ok: boolean; message: string }[] = [];
      for (const appName of workspace.apps) {
        try {
          const apps = await listInstalledApps(ctx.userId, true);
          const chosen = matchApp(apps, appName);
          if (!chosen) throw new DesktopError(`No installed application matches "${appName}".`, 'app_not_found');
          await callHost(ctx.userId, 'app.launch', { target: chosen.target, name: chosen.name });
          steps.push({ target: chosen.name, kind: 'app', ok: true, message: 'opened' });
        } catch (error) {
          steps.push({ target: appName, kind: 'app', ok: false, message: (error as Error).message });
        }
      }
      for (const folder of workspace.folders) {
        try {
          const checked = safePath(folder, { userId: ctx.userId, mustExist: true });
          await callHost(ctx.userId, 'shell.open', { path: checked });
          steps.push({ target: checked, kind: 'folder', ok: true, message: 'opened' });
        } catch (error) {
          steps.push({ target: folder, kind: 'folder', ok: false, message: (error as Error).message });
        }
      }
      for (const url of workspace.urls) {
        try {
          const parsed = new URL(url);
          if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            throw new DesktopError('Only http(s) links can be opened.', 'url_blocked');
          }
          await callHost(ctx.userId, 'shell.open', { path: parsed.toString() });
          steps.push({ target: parsed.toString(), kind: 'url', ok: true, message: 'opened' });
        } catch (error) {
          steps.push({ target: url, kind: 'url', ok: false, message: (error as Error).message });
        }
      }
      if (!steps.length) {
        throw new DesktopError(
          'No workspace is configured yet. Add applications, folders and links under Settings → Desktop → Workspace.',
          'workspace_empty',
        );
      }
      const okCount = steps.filter((step) => step.ok).length;
      const failures = steps.filter((step) => !step.ok);
      return {
        summary: `Workspace: ${okCount}/${steps.length} step(s) succeeded${failures.length ? `; failed: ${failures.map((f) => `${f.target} (${f.message})`).join(', ')}` : ''}.`,
        data: { steps },
      };
    },
  },
};

const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.markdown', '.json', '.csv', '.log', '.yml', '.yaml', '.ini', '.cfg', '.toml',
  '.xml', '.sql', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.html', '.css', '.scss', '.sh',
]);

function resolveTarget(args: Record<string, unknown>, ctx: DesktopContext): string {
  const direct = typeof args.path === 'string' ? args.path.trim() : '';
  const parent = typeof args.parent === 'string' ? args.parent.trim() : '';
  const name = typeof args.name === 'string' ? args.name.trim() : '';
  if (direct) return direct;
  if (parent && name) return safeChild(parent, name, { userId: ctx.userId });
  throw new DesktopError('Give me a full path, or a folder plus a name.', 'path_required');
}

/** Validate + execute one operation, with permission enforcement. */
export async function executeDesktopOp(
  ctx: DesktopContext,
  op: string,
  rawArgs: Record<string, unknown> = {},
): Promise<DesktopExecResult> {
  const meta = findDesktopOp(op);
  if (!meta) return { ok: false, op, summary: `Unknown desktop operation "${op}".`, data: { error: 'unknown_op' } };

  const prefs = getPrefs(ctx.userId).desktop;
  const permissions = effectivePermissions(prefs.permissions);
  const decision = decidePermission(op, { enabled: prefs.enabled, emergencyStopped: prefs.emergencyStopped, permissions });
  if (!decision.allowed) {
    activity('desktop', `Blocked ${op}: ${decision.reason}`);
    return { ok: false, op, summary: decision.reason, data: { error: 'permission_denied' } };
  }
  if (decision.requiresConfirmation && !ctx.confirmed) {
    return {
      ok: false,
      op,
      summary: `"${meta.label}" needs explicit approval.`,
      data: { error: 'confirmation_required' },
    };
  }

  const entry = OPS[op];
  if (!entry) return { ok: false, op, summary: `"${op}" is not implemented.`, data: { error: 'not_implemented' } };

  const parsed = entry.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'args'}: ${issue.message}`).join('; ');
    return { ok: false, op, summary: `Invalid arguments — ${issues}`, data: { error: 'validation_failed', issues } };
  }

  try {
    assertAvailable(ctx);
    const result = await entry.handler(parsed.data as Record<string, unknown>, ctx);
    activity('desktop', `${meta.label}: ${result.summary}`.slice(0, 300), { op, source: ctx.source });
    return { ok: true, op, summary: result.summary, data: result.data };
  } catch (error) {
    const message =
      error instanceof DesktopError
        ? error.message
        : error instanceof Error
          ? error.message
          : 'The operation failed.';
    activity('desktop', `${meta.label} failed: ${message}`.slice(0, 300), { op, source: ctx.source });
    return { ok: false, op, summary: message, data: { error: error instanceof DesktopError ? error.code : 'desktop_error' } };
  }
}

// ── Native helpers ────────────────────────────────────────────────────────

export async function listInstalledApps(userId: string, useCache = true): Promise<DesktopApp[]> {
  const cached = appCache.get(userId);
  if (useCache && cached && Date.now() - cached.at < APP_CACHE_MS) return cached.apps;
  if (!isHostConnected(userId)) return [];
  const result = (await callHost(userId, 'apps.list')) as { apps?: DesktopApp[] };
  const apps = Array.isArray(result?.apps) ? result.apps : [];
  appCache.set(userId, { at: Date.now(), apps });
  return apps;
}

export async function listWindows(userId: string): Promise<DesktopWindow[]> {
  if (!isHostConnected(userId)) {
    throw new DesktopError('The desktop window is not connected. Open the E.D.I.T.H. desktop app for window control.', 'host_unavailable', 503);
  }
  const result = (await callHost(userId, 'windows.list')) as { windows?: DesktopWindow[] };
  return Array.isArray(result?.windows) ? result.windows : [];
}

function appScore(app: DesktopApp, query: string): number {
  const name = app.name.toLowerCase();
  const q = query.toLowerCase().trim();
  if (!q) return 0;
  if (name === q) return 100;
  if (name.replace(/\s+/g, '') === q.replace(/\s+/g, '')) return 90;
  if (name.startsWith(q)) return 80;
  if (new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(name)) return 70;
  if (name.includes(q)) return 50;
  if (q.includes(name)) return 40;
  return 0;
}

export function matchApp(apps: DesktopApp[], query: string): DesktopApp | null {
  let best: { score: number; app: DesktopApp } | null = null;
  for (const app of apps) {
    const score = appScore(app, query);
    if (score > 0 && (!best || score > best.score)) best = { score, app };
  }
  return best?.app ?? null;
}

// ── Filesystem helpers ────────────────────────────────────────────────────

interface DirectoryEntry {
  name: string;
  path: string;
  type: 'file' | 'directory';
  size: number;
  modifiedAt: string;
}

const SKIP_DIRECTORIES = new Set(['node_modules', '.git', 'appdata', '$recycle.bin', 'system volume information']);

async function listDirectory(dir: string, limit: number): Promise<DirectoryEntry[]> {
  const dirents = await fsp.readdir(dir, { withFileTypes: true });
  const out: DirectoryEntry[] = [];
  for (const dirent of dirents) {
    if (out.length >= limit) break;
    const full = path.join(dir, dirent.name);
    try {
      const stat = await fsp.stat(full);
      out.push({
        name: dirent.name,
        path: full,
        type: stat.isDirectory() ? 'directory' : 'file',
        size: stat.size,
        modifiedAt: stat.mtime.toISOString(),
      });
    } catch {
      /* unreadable entry (permissions) — skip it */
    }
  }
  return out.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'directory' ? -1 : 1));
}

async function searchFiles(start: string, query: string, limit: number): Promise<DirectoryEntry[]> {
  const needle = query.toLowerCase();
  const results: DirectoryEntry[] = [];
  const queue: { dir: string; depth: number }[] = [{ dir: start, depth: 0 }];
  let visited = 0;
  while (queue.length && results.length < limit && visited < 2500) {
    const { dir, depth } = queue.shift() as { dir: string; depth: number };
    let dirents;
    try {
      dirents = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const dirent of dirents) {
      visited += 1;
      if (visited > 2500) break;
      const full = path.join(dir, dirent.name);
      if (dirent.isSymbolicLink()) continue;
      const nameMatches = dirent.name.toLowerCase().includes(needle);
      if (dirent.isDirectory()) {
        if (nameMatches && results.length < limit) {
          results.push({ name: dirent.name, path: full, type: 'directory', size: 0, modifiedAt: new Date().toISOString() });
        }
        if (depth < 4 && !SKIP_DIRECTORIES.has(dirent.name.toLowerCase())) queue.push({ dir: full, depth: depth + 1 });
      } else if (nameMatches && results.length < limit) {
        try {
          const stat = await fsp.stat(full);
          results.push({ name: dirent.name, path: full, type: 'file', size: stat.size, modifiedAt: stat.mtime.toISOString() });
        } catch {
          /* skip */
        }
      }
    }
  }
  return results;
}

async function fileInfo(target: string) {
  const stat = await fsp.stat(target);
  return {
    name: path.basename(target),
    path: target,
    type: stat.isDirectory() ? ('directory' as const) : ('file' as const),
    size: stat.size,
    createdAt: stat.birthtime.toISOString(),
    modifiedAt: stat.mtime.toISOString(),
    extension: stat.isFile() ? path.extname(target) : '',
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatUptime(seconds: number): string {
  const totalMinutes = Math.floor(seconds / 60);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

// ── System metrics ────────────────────────────────────────────────────────

let lastCpuSample: { idle: number; total: number } | null = null;

function cpuTimes(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    for (const value of Object.values(cpu.times)) total += value;
    idle += cpu.times.idle;
  }
  return { idle, total };
}

export function cpuUsagePercent(): number {
  const sample = cpuTimes();
  if (!lastCpuSample) {
    lastCpuSample = sample;
    return 0;
  }
  const idleDelta = sample.idle - lastCpuSample.idle;
  const totalDelta = sample.total - lastCpuSample.total;
  lastCpuSample = sample;
  if (totalDelta <= 0) return 0;
  const usage = (1 - idleDelta / totalDelta) * 100;
  return Math.max(0, Math.min(100, Math.round(usage)));
}

export async function systemMetrics(userId: string): Promise<DesktopSystemMetrics> {
  const totalMb = Math.round(os.totalmem() / (1024 * 1024));
  const freeMb = Math.round(os.freemem() / (1024 * 1024));
  const usedMb = Math.max(0, totalMb - freeMb);
  const interfaces = os.networkInterfaces();
  const addresses: { name: string; address: string; family: string }[] = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.internal) continue;
      addresses.push({ name, address: entry.address, family: entry.family });
    }
  }
  const cpus = os.cpus();

  let battery: DesktopSystemMetrics['battery'] = null;
  let processes: DesktopProcessInfo[] = [];
  let processCount = 0;
  if (isHostConnected(userId)) {
    try {
      const result = (await callHost(userId, 'system.power', {}, 4000)) as {
        present?: boolean;
        percent?: number;
        charging?: boolean;
        acConnected?: boolean;
      };
      if (result?.present) {
        battery = {
          present: true,
          percent: typeof result.percent === 'number' ? result.percent : 0,
          charging: !!result.charging,
          acConnected: !!result.acConnected,
        };
      } else {
        battery = { present: false, percent: 0, charging: false, acConnected: true };
      }
    } catch {
      battery = null;
    }
    try {
      const result = (await callHost(userId, 'system.processes', {}, 5000)) as {
        count?: number;
        processes?: DesktopProcessInfo[];
      };
      processes = Array.isArray(result?.processes) ? result.processes : [];
      processCount = typeof result?.count === 'number' ? result.count : processes.length;
    } catch {
      /* the panel simply shows no process list */
    }
  }

  return {
    os: {
      platform: `${os.type()} ${process.platform === 'win32' ? 'Windows' : process.platform}`.trim(),
      release: os.release(),
      version: os.version?.() ?? '',
      arch: os.arch(),
      hostname: os.hostname(),
    },
    cpu: {
      usagePercent: cpuUsagePercent(),
      cores: cpus.length,
      model: cpus[0]?.model?.trim() ?? 'unknown',
      loadAverage: os.loadavg().map((value) => Math.round(value * 100) / 100),
    },
    memory: {
      totalMb,
      usedMb,
      freeMb,
      usagePercent: totalMb ? Math.round((usedMb / totalMb) * 100) : 0,
    },
    uptimeSeconds: Math.round(os.uptime()),
    battery,
    network: { connected: addresses.length > 0, addresses },
    processes: { count: processCount || processes.length, top: processes.slice(0, 8) },
    capturedAt: new Date().toISOString(),
  };
}

// ── Clipboard history (explicit, opt-in only) ─────────────────────────────

export function clipboardEntries(userId: string): DesktopClipboardEntry[] {
  return clipboardHistory.get(userId) ?? [];
}

function recordClipboard(userId: string, text: string, source: DesktopClipboardEntry['source']): DesktopClipboardEntry {
  const entry: DesktopClipboardEntry = {
    id: crypto.randomUUID(),
    text: text.slice(0, 4000),
    createdAt: new Date().toISOString(),
    source,
  };
  if (!getPrefs(userId).desktop.clipboardHistoryEnabled) return entry;
  const list = clipboardHistory.get(userId) ?? [];
  clipboardHistory.set(userId, [entry, ...list].slice(0, 20));
  return entry;
}

export function clearClipboardHistory(userId: string): number {
  const count = clipboardEntries(userId).length;
  clipboardHistory.delete(userId);
  return count;
}

// ── Screenshots ───────────────────────────────────────────────────────────

export function screenshotPath(id: string): string | null {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const target = path.join(screenshotDir(), `${id}.png`);
  if (!fs.existsSync(target)) return null;
  return target;
}

export function screenshotExists(id: string): boolean {
  return screenshotPath(id) !== null;
}

export { desktopDataDir };
