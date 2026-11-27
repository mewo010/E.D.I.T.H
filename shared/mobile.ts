/**
 * Mobile companion contracts, shared by the server and the PWA.
 *
 * A phone never holds an API key. It holds one opaque device token issued by
 * the desktop after an explicit approval, and that token is revocable.
 */

export type MobilePlatform = 'android' | 'ios' | 'web';
export type DeviceScope = 'control' | 'chat';

export interface MobileDevice {
  id: string;
  name: string;
  platform: MobilePlatform;
  model: string;
  scope: DeviceScope;
  createdAt: string;
  lastSeenAt: string | null;
  expiresAt: string;
  revokedAt: string | null;
  connection: ConnectionKind;
}

export type PairingStatus = 'pending' | 'scanned' | 'approved' | 'consumed' | 'denied' | 'expired';

export interface PairingRecord {
  id: string;
  status: PairingStatus;
  code: string;
  createdAt: string;
  expiresAt: string;
  scannedAt: string | null;
  approvedAt: string | null;
  consumedAt: string | null;
  deviceName: string | null;
  devicePlatform: MobilePlatform | null;
  hostName: string;
}

export interface PairingOffer {
  id: string;
  code: string;
  /** Compact payload encoded into the QR image. Contains the one-time secret. */
  qr: string;
  expiresAt: string;
  origin: string;
}

export interface PairingState {
  id: string;
  status: PairingStatus;
  expiresAt: string;
  deviceName: string | null;
  devicePlatform: MobilePlatform | null;
  hostName: string;
  /** Seconds until the offer expires; zero once it has. */
  remainingSeconds: number;
}

export type ConnectionKind = 'loopback' | 'local' | 'remote' | 'offline';

export interface MobilePcStatus {
  /** The server answered, so the PC is awake. */
  online: boolean;
  hostConnected: boolean;
  platform: string;
  cpuPercent: number | null;
  memoryPercent: number | null;
  batteryPercent: number | null;
  uptimeSeconds: number;
  apps: string[];
  checkedAt: string;
}

export interface MobileStatus {
  device: MobileDevice;
  pc: MobilePcStatus;
  connection: ConnectionKind;
  origin: string;
  pairingRequired: boolean;
  devices: number;
  unreadNotifications: number;
  desktopEnabled: boolean;
  emergencyStopped: boolean;
  wake: WakePrerequisites;
  activity: { id: string; kind: string; message: string; createdAt: string }[];
}

export interface WakePrerequisites {
  macConfigured: boolean;
  relayConfigured: boolean;
  healthUrlConfigured: boolean;
  broadcast: string | null;
  port: number;
  timeoutMs: number;
  /** Honest, human-readable state of what is still missing. */
  detail: string;
}

export type WakePhase = 'pending' | 'online' | 'sent' | 'timeout' | 'failed';

export interface WakeResult {
  phase: WakePhase;
  sent: boolean;
  via: 'relay' | 'server' | 'none';
  mac: string | null;
  startedAt: string;
  timeoutMs: number;
  detail: string;
}

export type NotificationKind =
  | 'pairing'
  | 'pc_startup'
  | 'pc_offline'
  | 'pc_online'
  | 'task'
  | 'reminder'
  | 'approval'
  | 'alert';

export interface MobileNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  createdAt: string;
  readAt: string | null;
}

/**
 * Quick actions keep their real operation name so the phone only ever sends
 * ids that the server registry already understands.
 */
export interface QuickAction {
  id: string;
  label: string;
  description: string;
  kind: 'wake' | 'desktop' | 'status' | 'screenshot' | 'stop';
  op?: string;
  args?: Record<string, unknown>;
  dangerous?: boolean;
}

export const QUICK_ACTIONS: QuickAction[] = [
  {
    id: 'wake',
    label: 'Wake up my PC',
    description: 'Send a Wake-on-LAN packet, then watch for the desktop to answer.',
    kind: 'wake',
  },
  {
    id: 'workspace',
    label: 'Development workspace',
    description: 'Open the configured apps, folders and documents in order.',
    kind: 'desktop',
    op: 'workspace.open',
  },
  {
    id: 'vscode',
    label: 'Open VS Code',
    description: 'Launch Visual Studio Code on the desktop.',
    kind: 'desktop',
    op: 'app.launch',
    args: { name: 'Visual Studio Code' },
  },
  {
    id: 'chrome',
    label: 'Open Chrome',
    description: 'Launch Google Chrome on the desktop.',
    kind: 'desktop',
    op: 'app.launch',
    args: { name: 'Google Chrome' },
  },
  {
    id: 'resources',
    label: 'Check CPU and RAM',
    description: 'Read live processor load, memory use and uptime.',
    kind: 'status',
  },
  {
    id: 'screenshot',
    label: 'Take a screenshot',
    description: 'Capture the desktop and view it here.',
    kind: 'desktop',
    op: 'screenshot.capture',
  },
  {
    id: 'mute',
    label: 'Mute PC audio',
    description: 'Set the desktop volume to zero.',
    kind: 'desktop',
    op: 'system.volume',
    args: { action: 'mute' },
  },
  {
    id: 'apps',
    label: 'Show running applications',
    description: 'List visible windows and their processes.',
    kind: 'desktop',
    op: 'window.list',
  },
  {
    id: 'online',
    label: 'Check PC status',
    description: 'Ask the desktop for its connection and resource state.',
    kind: 'status',
  },
  {
    id: 'stop',
    label: 'Stop all PC control',
    description: 'Engage the emergency stop. Everything stays blocked until you clear it.',
    kind: 'stop',
    dangerous: true,
  },
];

export const DEFAULT_QUICK_ACTIONS = QUICK_ACTIONS.map((action) => action.id);

export function quickActionById(id: string): QuickAction | undefined {
  return QUICK_ACTIONS.find((action) => action.id === id);
}

/** Tailscale uses its own IPv4 range (100.64.0.0/10) and IPv6 prefix. */
export function isTailscaleAddress(address: string): boolean {
  const value = address.replace(/^::ffff:/, '');
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(value)) return true;
  return /^fd7a:115c:a1e0:/i.test(value);
}

/** RFC1918 / link-local addresses belong to the home network. */
export function isPrivateAddress(address: string): boolean {
  const value = address.replace(/^::ffff:/, '');
  if (value === '::1' || value === '127.0.0.1') return true;
  if (/^10\./.test(value)) return true;
  if (/^192\.168\./.test(value)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(value)) return true;
  if (/^169\.254\./.test(value)) return true;
  if (/^fe80:/i.test(value) || /^f[cd][0-9a-f]{2}:/i.test(value)) return true;
  return false;
}

/**
 * Classify a phone's transport. `remote` includes Tailscale: it is private,
 * but it is not the home network, and the UI says so instead of guessing.
 */
export function classifyConnection(address: string | undefined | null): ConnectionKind {
  if (!address) return 'offline';
  const value = address.replace(/^::ffff:/, '');
  if (value === '::1' || value === '127.0.0.1' || value.startsWith('127.')) return 'loopback';
  if (isTailscaleAddress(value)) return 'remote';
  if (isPrivateAddress(value)) return 'local';
  return 'remote';
}

export function connectionLabel(kind: ConnectionKind): string {
  switch (kind) {
    case 'loopback':
      return 'This PC';
    case 'local':
      return 'Home Wi-Fi';
    case 'remote':
      return 'Private VPN';
    default:
      return 'Offline';
  }
}

/** Mask a MAC for display: keep the vendor prefix, hide the rest. */
export function maskMac(mac: string | null): string | null {
  if (!mac) return null;
  const clean = mac.replace(/[^0-9a-f]/gi, '').toUpperCase();
  if (clean.length !== 12) return null;
  return `${clean.slice(0, 2)}:${clean.slice(2, 4)}:••:••:••:${clean.slice(10, 12)}`;
}
