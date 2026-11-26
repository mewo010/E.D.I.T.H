/**
 * Desktop host channel.
 *
 * Inside Tauri this keeps one SSE connection to the server. Native operations
 * requested by the server (a model tool call, the voice loop or a panel) arrive
 * as events, run through the validated Tauri command, and the result is posted
 * back. Outside Tauri nothing connects, and PC control reports itself
 * unavailable rather than silently failing.
 */
import { invokeNative, isTauriHost, type NativeDesktopInfo } from './tauri';

let running = false;
let source: EventSource | null = null;
let timer: number | null = null;
let attempt = 0;

async function describeHost(): Promise<NativeDesktopInfo & { capabilities: string[] }> {
  try {
    const info = await invokeNative<NativeDesktopInfo>('desktop_info');
    return { ...info, capabilities: info.capabilities ?? [] };
  } catch {
    return { platform: 'windows', version: '', emergencyStopped: false, capabilities: [] };
  }
}

async function postResult(id: string, outcome: { ok: boolean; result?: unknown; error?: string }) {
  try {
    await fetch('/api/desktop/channel/result', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...outcome }),
    });
  } catch {
    /* the request times out server-side; nothing else to do here */
  }
}

async function connect() {
  if (!running) return;
  const info = await describeHost();
  if (!running) return;
  const params = new URLSearchParams({
    platform: info.platform || 'windows',
    version: info.version || '',
    capabilities: info.capabilities.join(','),
  });
  source = new EventSource(`/api/desktop/channel?${params.toString()}`);

  source.onmessage = (event) => {
    let payload: { type?: string; id?: string; op?: string; args?: Record<string, unknown> };
    try {
      payload = JSON.parse(event.data) as typeof payload;
    } catch {
      return;
    }
    if (payload.type === 'hello') {
      attempt = 0;
      return;
    }
    if (payload.type !== 'op' || !payload.id || !payload.op) return;
    invokeNative<unknown>('desktop_execute', { op: payload.op, args: payload.args ?? {} })
      .then((result) => postResult(payload.id as string, { ok: true, result }))
      .catch((error: unknown) =>
        postResult(payload.id as string, { ok: false, error: (error as Error).message || 'Native operation failed.' }),
      );
  };

  source.onerror = () => {
    source?.close();
    source = null;
    if (!running) return;
    attempt += 1;
    const delay = Math.min(15_000, 1000 * 2 ** Math.min(attempt, 4));
    timer = window.setTimeout(() => void connect(), delay);
  };
}

/** Start the bridge once. Returns a stop function for tests/unmount. */
export function startDesktopBridge(): () => void {
  if (running || !isTauriHost()) return () => undefined;
  running = true;
  attempt = 0;
  void connect();
  return () => {
    running = false;
    source?.close();
    source = null;
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
  };
}
