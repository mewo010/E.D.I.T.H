/**
 * Tauri IPC helpers.
 *
 * The renderer runs inside the desktop shell (packaged) or a plain browser
 * (development preview). Native PC control only exists in the shell; every
 * caller checks `isTauriHost()` first so the browser shows an honest
 * "desktop app required" state instead of pretending.
 */
interface TauriInternals {
  invoke: (command: string, args?: Record<string, unknown>, options?: Record<string, unknown>) => Promise<unknown>;
}

function internals(): TauriInternals | null {
  const candidate = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  return candidate && typeof candidate.invoke === 'function' ? candidate : null;
}

export function isTauriHost(): boolean {
  return typeof window !== 'undefined' && internals() !== null;
}

/** Invoke a native command. Prefers the official client, falls back to the injected bridge. */
export async function invokeNative<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    const module = await import('@tauri-apps/api/core');
    return (await module.invoke<T>(command, args)) as T;
  } catch (error) {
    const bridge = internals();
    if (!bridge) {
      throw new Error(
        'Native desktop control needs the E.D.I.T.H. desktop application. This page is running in a browser.',
      );
    }
    try {
      return (await bridge.invoke(command, args)) as T;
    } catch {
      throw error;
    }
  }
}

export interface NativeDesktopInfo {
  platform: string;
  version: string;
  emergencyStopped: boolean;
  capabilities: string[];
}

export interface NativeStartupState {
  supported: boolean;
  enabled: boolean;
  command: string;
}

/** Read the real Windows Run-key state (never guessed in the browser). */
export async function nativeStartupStatus(): Promise<NativeStartupState> {
  if (!isTauriHost()) {
    return { supported: false, enabled: false, command: '' };
  }
  return invokeNative<NativeStartupState>('startup_status');
}

/**
 * Enable or disable launching E.D.I.T.H. at Windows sign-in. This writes a
 * visible HKCU Run entry; it installs no service and hides nothing.
 */
export async function nativeStartupSet(enabled: boolean): Promise<NativeStartupState> {
  if (!isTauriHost()) {
    throw new Error('Starting with Windows requires the E.D.I.T.H. desktop application.');
  }
  return invokeNative<NativeStartupState>('startup_set', { enabled });
}
