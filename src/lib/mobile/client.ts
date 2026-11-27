/**
 * Phone-side API client.
 *
 * The phone stores one opaque, revocable device token (issued once after the
 * desktop approved the pairing). No API key, session cookie or provider secret
 * is ever kept here. Every request carries the token in an Authorization
 * header, and the server re-checks permission on its side.
 */
import type {
  MobileDevice,
  MobileNotification,
  MobileStatus,
  QuickAction,
  WakeResult,
} from '@shared/mobile';

const STORAGE_KEY = 'edith.device.v1';

export interface StoredSession {
  token: string;
  device: MobileDevice;
  origin: string;
  pairedAt: string;
}

export class MobileAuthError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = 'MobileAuthError';
    this.code = code;
  }
}

export function loadSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed?.token || !parsed.device?.id) return null;
    // A token is bound to the origin that issued it; never send it elsewhere.
    if (parsed.origin !== window.location.origin) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSession(session: StoredSession): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export function clearSession(): void {
  localStorage.removeItem(STORAGE_KEY);
}

async function request<T>(path: string, init: RequestInit = {}, token?: string | null): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const payload = (data ?? {}) as { error?: string; code?: string };
    if (res.status === 401 || res.status === 403) {
      throw new MobileAuthError(payload.error ?? 'This device is not authorised.', payload.code ?? 'device_unauthorised');
    }
    throw new Error(payload.error ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export interface PairHandshake {
  pairId?: string;
  secret?: string;
  code?: string;
  deviceName: string;
  platform: 'android' | 'ios' | 'web';
  model?: string;
}

export interface PairingStateView {
  id: string;
  status: 'pending' | 'scanned' | 'approved' | 'consumed' | 'denied' | 'expired';
  expiresAt: string;
  remainingSeconds: number;
  hostName: string;
  deviceName: string | null;
  devicePlatform: string | null;
}

/** Device label: something a human recognises in the desktop device list. */
export function deviceLabel(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/i.test(ua)) return 'iPhone';
  if (/Android/i.test(ua)) {
    const model = /Android [^;]+;\s*([^)]+)\)/.exec(ua)?.[1]?.trim();
    return model ? `Android · ${model.slice(0, 40)}` : 'Android phone';
  }
  return 'Mobile browser';
}

export function devicePlatform(): 'android' | 'ios' | 'web' {
  if (/Android/i.test(navigator.userAgent)) return 'android';
  if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) return 'ios';
  return 'web';
}

export const mobileApi = {
  info: () =>
    request<{ app: string; version: string; hostName: string; origin: string; serverTime: string }>('/mobile/info'),

  prepare: (handshake: PairHandshake) =>
    request<{ ok: boolean; status: string; id: string; hostName: string }>('/mobile/pairing/prepare', {
      method: 'POST',
      body: JSON.stringify(handshake),
    }),

  pairingState: (id: string, secret: string) =>
    request<PairingStateView>(`/mobile/pairing/${encodeURIComponent(id)}/state?secret=${encodeURIComponent(secret)}`),

  complete: (handshake: PairHandshake) =>
    request<{ ok: boolean; token: string; device: MobileDevice }>('/mobile/pairing/complete', {
      method: 'POST',
      body: JSON.stringify(handshake),
    }),

  status: (token: string) => request<MobileStatus>('/mobile/status', {}, token),

  notifications: (token: string) =>
    request<{ notifications: MobileNotification[]; unread: number }>('/mobile/notifications', {}, token),

  markRead: (token: string, ids?: string[]) =>
    request<{ ok: boolean; unread: number }>('/mobile/notifications/read', { method: 'POST', body: JSON.stringify({ ids }) }, token),

  settings: (token: string) =>
    request<{
      enabled: boolean;
      wolMac: string | null;
      wolBroadcast: string | null;
      wolPort: number;
      wolTimeoutMs: number;
      wolRelayUrl: string | null;
      pcHealthUrl: string | null;
      quickActions: string[];
      available: QuickAction[];
      relayTokenConfigured: boolean;
      wake: MobileStatus['wake'];
    }>('/mobile/settings', {}, token),

  saveSettings: (token: string, patch: Record<string, unknown>) =>
    request<{ enabled: boolean; wake: MobileStatus['wake']; quickActions: string[] }>(
      '/mobile/settings',
      { method: 'PUT', body: JSON.stringify(patch) },
      token,
    ),

  wake: (token: string, timeoutMs?: number) =>
    request<WakeResult>('/mobile/wake', { method: 'POST', body: JSON.stringify({ timeoutMs }) }, token),

  screenshot: (token: string) =>
    request<{ id: string; capturedAt: string; bytes: number; image: string }>('/mobile/screenshot', {}, token),

  revokeSelf: (token: string, deviceId: string) =>
    request<{ ok: boolean }>(`/mobile/devices/${deviceId}`, { method: 'DELETE' }, token),

  audit: (token: string) =>
    request<{ entries: { id: string; event: string; detail: string; ip: string | null; createdAt: string }[] }>(
      '/mobile/audit',
      {},
      token,
    ),

  /** Voice/settings payload, read with the device token. */
  appSettings: (token: string) =>
    request<import('../api').SettingsPayload>('/settings', {}, token),

  /* Existing APIs, reached with the device token instead of a cookie. */
  statusDesktop: (token: string) =>
    request<import('@shared/types').DesktopStatus>('/desktop/status', {}, token),
  execute: (token: string, op: string, args: Record<string, unknown> = {}, confirm = false) =>
    request<import('@shared/types').DesktopExecResult>('/desktop/execute', { method: 'POST', body: JSON.stringify({ op, args, confirm }) }, token),
  windows: (token: string) =>
    request<{ windows: import('@shared/types').DesktopWindow[]; hostConnected: boolean }>('/desktop/windows', {}, token),
  apps: (token: string) =>
    request<{ apps: import('@shared/types').DesktopApp[]; hostConnected: boolean }>('/desktop/apps', {}, token),
  system: (token: string) => request<import('@shared/types').DesktopSystemMetrics>('/desktop/system', {}, token),
  emergencyStop: (token: string) =>
    request<import('@shared/types').DesktopStatus>('/desktop/emergency-stop', { method: 'POST', body: '{}' }, token),
  clearEmergencyStop: (token: string) =>
    request<import('@shared/types').DesktopStatus>('/desktop/emergency-stop/clear', { method: 'POST', body: '{}' }, token),
  conversations: (token: string) =>
    request<{ conversations: import('@shared/types').Conversation[] }>('/conversations', {}, token),
  conversation: (token: string, id: string) =>
    request<{ conversation: import('@shared/types').Conversation; messages: import('@shared/types').Message[] }>(
      `/conversations/${id}/messages`,
      {},
      token,
    ),
  createConversation: (token: string) =>
    request<{ conversation: import('@shared/types').Conversation }>('/conversations', { method: 'POST', body: '{}' }, token),
};

export { request as mobileRequest };
