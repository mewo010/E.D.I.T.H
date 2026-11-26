/**
 * PC-control tools exposed to the model.
 *
 * Each tool is a thin, validating wrapper around `executeDesktopOp`. The model
 * never receives a shell, a free-form command, or an arbitrary path: arguments
 * are zod-validated, permissions are enforced per operation, and confirmation
 * gating follows the saved permission policy.
 */
import { z } from 'zod';
import type { ToolContext, ToolDefinition, ToolResult } from '../ai/tools.js';
import { getPrefs } from '../settings.js';
import { isHostConnected } from './broker.js';
import { executeDesktopOp } from './ops.js';
import { decidePermission, effectivePermissions } from '../../shared/desktop.js';

function controlEnabled(ctx: ToolContext): boolean {
  const prefs = getPrefs(ctx.userId).desktop;
  return prefs.enabled && !prefs.emergencyStopped;
}

function hostReady(ctx: ToolContext): boolean {
  return controlEnabled(ctx) && isHostConnected(ctx.userId);
}

function needsApproval(op: string, ctx: ToolContext): boolean {
  const prefs = getPrefs(ctx.userId).desktop;
  return decidePermission(op, {
    enabled: prefs.enabled,
    emergencyStopped: prefs.emergencyStopped,
    permissions: effectivePermissions(prefs.permissions),
  }).requiresConfirmation;
}

async function run(
  ctx: ToolContext,
  op: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const result = await executeDesktopOp({ userId: ctx.userId, source: 'chat', confirmed: true }, op, args);
  return { ok: result.ok, summary: result.summary, data: result.data };
}

const appActionOp = (args: Record<string, unknown>): string =>
  args.action === 'open' ? 'app.launch' : args.action === 'close' ? 'app.close' : 'app.list';

const windowActionOp = (args: Record<string, unknown>): string =>
  args.action === 'list' ? 'window.list' : 'window.control';

const fileActionOp = (args: Record<string, unknown>): string => {
  switch (args.action) {
    case 'search':
      return 'file.search';
    case 'info':
      return 'file.info';
    case 'open':
      return 'file.open';
    case 'mkdir':
      return 'file.mkdir';
    case 'write':
      return 'file.write';
    case 'move':
      return 'file.move';
    case 'rename':
      return 'file.rename';
    case 'delete':
      return 'file.delete';
    default:
      return 'file.list';
  }
};

const clipboardOp = (args: Record<string, unknown>): string =>
  args.action === 'write' ? 'clipboard.write' : args.action === 'capture' ? 'clipboard.capture' : 'clipboard.read';

const systemOp = (args: Record<string, unknown>): string =>
  args.action === 'volume' ? 'system.volume' : 'system.info';

export const DESKTOP_TOOLS: ToolDefinition[] = [
  {
    id: 'desktop_apps',
    name: 'desktop_apps',
    description:
      'Control installed Windows applications. action "list" enumerates Start-menu applications, "open" launches one by name (or an absolute executable/shortcut path), "close" asks a running application to close, "running" lists visible application windows. Use this for "open Chrome", "launch Visual Studio Code" or "what is running?".',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'open', 'close', 'running'], description: 'Operation to perform.' },
        name: { type: 'string', description: 'Application name, e.g. "Visual Studio Code" or "chrome".' },
        target: { type: 'string', description: 'Optional absolute shortcut or .exe path when the name is ambiguous.' },
      },
      required: ['action'],
    },
    schema: z.object({
      action: z.enum(['list', 'open', 'close', 'running']),
      name: z.string().min(1).max(120).optional(),
      target: z.string().min(3).max(400).optional(),
    }),
    requiresConfirmation: (ctx, args) => needsApproval(appActionOp(args), ctx),
    available: hostReady,
    async execute(args, ctx) {
      const a = args as { action: string; name?: string; target?: string };
      if (a.action === 'running') return run(ctx, 'window.list', {});
      return run(ctx, appActionOp(a), { name: a.name, target: a.target });
    },
  },
  {
    id: 'desktop_windows',
    name: 'desktop_windows',
    description:
      'Inspect and arrange visible Windows. action "list" enumerates windows; "focus" brings one to the foreground; "minimize", "maximize" and "restore" change its state; "move" repositions or resizes it (x, y, width, height). Identify a window with a distinctive part of its title.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'focus', 'minimize', 'maximize', 'restore', 'move'] },
        title: { type: 'string', description: 'Part of the window title, e.g. "Visual Studio Code".' },
        x: { type: 'number', description: 'Screen x for "move".' },
        y: { type: 'number', description: 'Screen y for "move".' },
        width: { type: 'number', description: 'Window width in pixels.' },
        height: { type: 'number', description: 'Window height in pixels.' },
      },
      required: ['action'],
    },
    schema: z.object({
      action: z.enum(['list', 'focus', 'minimize', 'maximize', 'restore', 'move']),
      title: z.string().min(1).max(200).optional(),
      x: z.number().int().optional(),
      y: z.number().int().optional(),
      width: z.number().int().optional(),
      height: z.number().int().optional(),
    }),
    requiresConfirmation: (ctx, args) => needsApproval(windowActionOp(args), ctx),
    available: hostReady,
    async execute(args, ctx) {
      const a = args as { action: string; title?: string };
      if (a.action === 'list') return run(ctx, 'window.list', {});
      return run(ctx, 'window.control', args as Record<string, unknown>);
    },
  },
  {
    id: 'desktop_files',
    name: 'desktop_files',
    description:
      'Work with files inside the operator\'s approved folders (Desktop, Documents, Downloads, Pictures, Projects and any added folders). Actions: "list" a folder, "search" by name, "info", "open" with the default application, "mkdir", "write" a text file, "move", "rename", "delete". System folders and credential stores are always blocked. Never invent file contents or results.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'search', 'info', 'open', 'mkdir', 'write', 'move', 'rename', 'delete'],
        },
        path: { type: 'string', description: 'Absolute path, or a folder for "list"/"search".' },
        parent: { type: 'string', description: 'Folder for creating a file or folder.' },
        name: { type: 'string', description: 'Name for "mkdir", "write" or the new name for "rename".' },
        query: { type: 'string', description: 'Search text for "search".' },
        content: { type: 'string', description: 'Text content for "write".' },
        destination: { type: 'string', description: 'Destination path for "move".' },
        overwrite: { type: 'boolean', description: 'Only set when the operator explicitly asked to overwrite.' },
        limit: { type: 'number', description: 'Maximum results (1–100).' },
      },
      required: ['action'],
    },
    schema: z.object({
      action: z.enum(['list', 'search', 'info', 'open', 'mkdir', 'write', 'move', 'rename', 'delete']),
      path: z.string().min(1).max(400).optional(),
      parent: z.string().min(1).max(400).optional(),
      name: z.string().min(1).max(120).optional(),
      query: z.string().min(1).max(120).optional(),
      content: z.string().max(200_000).optional(),
      destination: z.string().min(1).max(400).optional(),
      overwrite: z.boolean().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    requiresConfirmation: (ctx, args) => needsApproval(fileActionOp(args), ctx),
    available: controlEnabled,
    async execute(args, ctx) {
      const a = args as { action: string };
      return run(ctx, fileActionOp(a), args as Record<string, unknown>);
    },
  },
  {
    id: 'desktop_clipboard',
    name: 'desktop_clipboard',
    description:
      'Read, write or save clipboard text. Reading the clipboard and saving it to history require approval; nothing is collected in the background. Use "write" to copy something for the operator.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['read', 'write', 'capture'] },
        text: { type: 'string', description: 'Text to place on the clipboard for "write".' },
      },
      required: ['action'],
    },
    schema: z.object({ action: z.enum(['read', 'write', 'capture']), text: z.string().max(200_000).optional() }),
    requiresConfirmation: (ctx, args) => needsApproval(clipboardOp(args), ctx),
    available: hostReady,
    async execute(args, ctx) {
      return run(ctx, clipboardOp(args as Record<string, unknown>), args as Record<string, unknown>);
    },
  },
  {
    id: 'desktop_screenshot',
    name: 'desktop_screenshot',
    description:
      'Capture the screen and return an image the operator can preview. Requires the screenshot permission. There is no hidden capture: the interface shows a capture indicator and the operator approves it.',
    parameters: {
      type: 'object',
      properties: {
        monitor: { type: 'number', description: '0 for the whole virtual desktop (all monitors).' },
        save_path: { type: 'string', description: 'Optional approved folder to save the PNG into.' },
      },
    },
    schema: z.object({
      monitor: z.number().int().min(0).max(8).optional(),
      save_path: z.string().min(1).max(400).optional(),
    }),
    requiresConfirmation: (ctx) => needsApproval('screenshot.capture', ctx),
    available: hostReady,
    async execute(args, ctx) {
      const a = args as { monitor?: number; save_path?: string };
      return run(ctx, 'screenshot.capture', { monitor: a.monitor, savePath: a.save_path });
    },
  },
  {
    id: 'desktop_system',
    name: 'desktop_system',
    description:
      'Read real machine status (CPU load, RAM, uptime, battery, network, top processes) or change the system volume ("up", "down", "mute"). Report the numbers the tool returns; never estimate them.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'volume'] },
        volume_action: { type: 'string', enum: ['up', 'down', 'mute'], description: 'Required for action "volume".' },
        steps: { type: 'number', description: 'Volume steps (1–10), default 2.' },
      },
      required: ['action'],
    },
    schema: z.object({
      action: z.enum(['status', 'volume']),
      volume_action: z.enum(['up', 'down', 'mute']).optional(),
      steps: z.number().int().min(1).max(10).optional(),
    }),
    requiresConfirmation: (ctx, args) => needsApproval(systemOp(args), ctx),
    available: controlEnabled,
    async execute(args, ctx) {
      const a = args as { action: string; volume_action?: string; steps?: number };
      if (a.action === 'volume') {
        if (!a.volume_action) return { ok: false, summary: 'Specify up, down or mute for volume.', data: { error: 'missing_volume_action' } };
        return run(ctx, 'system.volume', { action: a.volume_action, steps: a.steps });
      }
      return run(ctx, 'system.info', {});
    },
  },
  {
    id: 'desktop_workspace',
    name: 'desktop_workspace',
    description:
      'Open the operator\'s saved development workspace: every configured application, folder and documentation link, in order. Use this for "prepare my development environment" or "open my workspace". Report exactly which steps succeeded and which failed.',
    parameters: { type: 'object', properties: {} },
    schema: z.object({}),
    requiresConfirmation: (ctx) => needsApproval('workspace.open', ctx),
    available: hostReady,
    async execute(_args, ctx) {
      return run(ctx, 'workspace.open', {});
    },
  },
];
