/**
 * Native desktop host broker.
 *
 * The React window that runs inside Tauri keeps one SSE connection to
 * `/api/desktop/channel`. Server tools (and the panels) push `{id, op, args}`
 * down that stream; the window executes the operation through the Tauri IPC
 * command `desktop_execute` and posts the result back on
 * `/api/desktop/channel/result`.
 *
 * Nothing is exposed to the network: the channel is same-origin, session
 * authenticated, and only exists while an authorised desktop window is open.
 * Requests time out so an unresponsive host can never hang a chat turn.
 */
import type { Response } from 'express';
import type { DesktopHostInfo } from '../../shared/types.js';

interface HostClient {
  id: string;
  userId: string;
  res: Response;
  info: Omit<DesktopHostInfo, 'connected' | 'lastSeenAt'>;
  connectedAt: number;
  lastSeenAt: number;
  heartbeat: NodeJS.Timeout;
}

interface PendingCall {
  userId: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  op: string;
}

const hosts = new Map<string, HostClient>();
const pending = new Map<string, PendingCall>();

const DEFAULT_TIMEOUT_MS = 15_000;

export class HostUnavailableError extends Error {
  code = 'desktop_host_unavailable';
  constructor(message = 'The E.D.I.T.H. desktop window is not connected. Open the desktop app to use PC control.') {
    super(message);
    this.name = 'HostUnavailableError';
  }
}

function write(res: Response, payload: Record<string, unknown>): void {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

export function attachChannel(
  userId: string,
  info: Omit<DesktopHostInfo, 'connected' | 'lastSeenAt'>,
  res: Response,
): { close: () => void } {
  const existing = hosts.get(userId);
  if (existing) {
    clearInterval(existing.heartbeat);
    try {
      existing.res.end();
    } catch {
      /* already closed */
    }
    failPending(userId, new HostUnavailableError('A new desktop window replaced the previous connection.'));
  }

  const host: HostClient = {
    id: crypto.randomUUID(),
    userId,
    res,
    info,
    connectedAt: Date.now(),
    lastSeenAt: Date.now(),
    heartbeat: setInterval(() => {
      host.lastSeenAt = Date.now();
      try {
        write(res, { type: 'ping', at: new Date().toISOString() });
      } catch {
        /* the close handler cleans up */
      }
    }, 15_000),
  };
  host.heartbeat.unref?.();
  hosts.set(userId, host);

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  write(res, { type: 'hello', at: new Date().toISOString() });

  const close = () => {
    clearInterval(host.heartbeat);
    if (hosts.get(userId) === host) hosts.delete(userId);
    failPending(userId, new HostUnavailableError('The desktop window disconnected.'));
    try {
      res.end();
    } catch {
      /* already closed */
    }
  };
  return { close };
}

function failPending(userId: string, error: Error): void {
  for (const [id, call] of pending) {
    if (call.userId !== userId) continue;
    clearTimeout(call.timer);
    pending.delete(id);
    call.reject(error);
  }
}

export function hostInfo(userId: string): DesktopHostInfo {
  const host = hosts.get(userId);
  if (!host) {
    return { connected: false, platform: process.platform, version: '', capabilities: [], lastSeenAt: null };
  }
  return {
    connected: true,
    platform: host.info.platform || process.platform,
    version: host.info.version || '',
    capabilities: host.info.capabilities ?? [],
    lastSeenAt: new Date(host.lastSeenAt).toISOString(),
  };
}

export function isHostConnected(userId: string): boolean {
  return hosts.has(userId);
}

/** Ask the desktop window to perform one native operation. */
export async function callHost(userId: string, op: string, args: Record<string, unknown> = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<unknown> {
  const host = hosts.get(userId);
  if (!host) throw new HostUnavailableError();

  const id = crypto.randomUUID();
  const promise = new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`The desktop layer did not answer "${op}" within ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
    timer.unref?.();
    pending.set(id, { userId, resolve, reject, timer, op });
  });

  try {
    write(host.res, { type: 'op', id, op, args });
  } catch {
    pending.delete(id);
    throw new HostUnavailableError();
  }
  host.lastSeenAt = Date.now();
  return promise;
}

export function settleResult(
  userId: string,
  id: string,
  outcome: { ok: boolean; result?: unknown; error?: string },
): boolean {
  const call = pending.get(id);
  if (!call || call.userId !== userId) return false;
  clearTimeout(call.timer);
  pending.delete(id);
  const host = hosts.get(userId);
  if (host) host.lastSeenAt = Date.now();
  if (outcome.ok) call.resolve(outcome.result ?? null);
  else call.reject(new Error(outcome.error || `The desktop layer failed "${call.op}".`));
  return true;
}

/** Test helper: drop every connection and pending call. */
export function resetBroker(): void {
  for (const host of hosts.values()) {
    clearInterval(host.heartbeat);
    try {
      host.res.end();
    } catch {
      /* ignore */
    }
  }
  hosts.clear();
  for (const call of pending.values()) clearTimeout(call.timer);
  pending.clear();
}
