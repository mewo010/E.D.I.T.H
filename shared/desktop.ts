/**
 * Desktop automation policy — platform-neutral, dependency-free helpers.
 *
 * Everything here is pure so that the Windows path rules can be unit tested on
 * any operating system. The server adds filesystem checks (existence, symlinks)
 * on top, and the native Tauri layer repeats the dangerous argument checks.
 */
import type { DesktopCategory, DesktopOpMeta, DesktopPermissionLevel, DesktopRisk } from './types';

export const DESKTOP_PERMISSION_LEVELS: DesktopPermissionLevel[] = ['allow', 'ask', 'deny'];

/**
 * One entry per permission-controlled operation. `defaultPermission` is the
 * posture for a fresh install: reads are allowed, anything that changes the
 * machine asks first, and nothing is silently denied except secrets-adjacent
 * reads that the user must explicitly opt into.
 */
export const DESKTOP_OPS: DesktopOpMeta[] = [
  { op: 'app.list', label: 'List installed applications', category: 'apps', risk: 'read', defaultPermission: 'allow' },
  { op: 'app.launch', label: 'Launch an application', category: 'apps', risk: 'write', defaultPermission: 'ask' },
  { op: 'app.close', label: 'Close an application', category: 'apps', risk: 'destructive', defaultPermission: 'ask' },
  { op: 'window.list', label: 'List open windows', category: 'windows', risk: 'read', defaultPermission: 'allow' },
  { op: 'window.control', label: 'Focus, move or resize a window', category: 'windows', risk: 'write', defaultPermission: 'allow' },
  { op: 'file.list', label: 'List files and folders', category: 'files', risk: 'read', defaultPermission: 'allow' },
  { op: 'file.search', label: 'Search for files', category: 'files', risk: 'read', defaultPermission: 'allow' },
  { op: 'file.info', label: 'Show file information', category: 'files', risk: 'read', defaultPermission: 'allow' },
  { op: 'file.open', label: 'Open a file or folder', category: 'files', risk: 'write', defaultPermission: 'allow' },
  { op: 'file.mkdir', label: 'Create a folder', category: 'files', risk: 'write', defaultPermission: 'allow' },
  { op: 'file.write', label: 'Create or overwrite a text file', category: 'files', risk: 'write', defaultPermission: 'ask' },
  { op: 'file.move', label: 'Move a file', category: 'files', risk: 'write', defaultPermission: 'ask' },
  { op: 'file.rename', label: 'Rename a file', category: 'files', risk: 'write', defaultPermission: 'ask' },
  { op: 'file.delete', label: 'Delete a file', category: 'files', risk: 'destructive', defaultPermission: 'ask' },
  { op: 'clipboard.read', label: 'Read clipboard text', category: 'clipboard', risk: 'read', defaultPermission: 'ask' },
  { op: 'clipboard.write', label: 'Write to the clipboard', category: 'clipboard', risk: 'write', defaultPermission: 'allow' },
  { op: 'clipboard.capture', label: 'Save clipboard text to history', category: 'clipboard', risk: 'read', defaultPermission: 'ask' },
  { op: 'screenshot.capture', label: 'Capture the screen', category: 'screen', risk: 'read', defaultPermission: 'ask' },
  { op: 'system.info', label: 'Read system status', category: 'system', risk: 'read', defaultPermission: 'allow' },
  { op: 'system.volume', label: 'Adjust system volume', category: 'system', risk: 'write', defaultPermission: 'allow' },
  { op: 'workspace.open', label: 'Open the development workspace', category: 'workspace', risk: 'write', defaultPermission: 'ask' },
];

export function findDesktopOp(op: string): DesktopOpMeta | undefined {
  return DESKTOP_OPS.find((entry) => entry.op === op);
}

export function defaultPermissions(): Record<string, DesktopPermissionLevel> {
  const out: Record<string, DesktopPermissionLevel> = {};
  for (const entry of DESKTOP_OPS) out[entry.op] = entry.defaultPermission;
  return out;
}

/** Merge saved overrides over the defaults, ignoring unknown keys. */
export function effectivePermissions(
  saved: Record<string, DesktopPermissionLevel> | null | undefined,
): Record<string, DesktopPermissionLevel> {
  const out = defaultPermissions();
  if (!saved) return out;
  for (const entry of DESKTOP_OPS) {
    const value = saved[entry.op];
    if (value && DESKTOP_PERMISSION_LEVELS.includes(value)) out[entry.op] = value;
  }
  return out;
}

export interface PermissionDecision {
  allowed: boolean;
  requiresConfirmation: boolean;
  reason: string;
}

export function decidePermission(
  op: string,
  opts: { enabled: boolean; emergencyStopped: boolean; permissions: Record<string, DesktopPermissionLevel> },
): PermissionDecision {
  if (opts.emergencyStopped) {
    return { allowed: false, requiresConfirmation: false, reason: 'Emergency stop is engaged. Clear it before using PC control.' };
  }
  if (!opts.enabled) {
    return { allowed: false, requiresConfirmation: false, reason: 'PC control is disabled in Settings → Desktop.' };
  }
  const meta = findDesktopOp(op);
  if (!meta) {
    return { allowed: false, requiresConfirmation: false, reason: `Unknown desktop operation "${op}".` };
  }
  const level = opts.permissions[op] ?? meta.defaultPermission;
  if (level === 'deny') {
    return { allowed: false, requiresConfirmation: false, reason: `Permission denied for "${meta.label}".` };
  }
  return { allowed: true, requiresConfirmation: level === 'ask', reason: level === 'ask' ? 'Approval required.' : 'Allowed.' };
}

export function categoryLabel(category: DesktopCategory): string {
  switch (category) {
    case 'apps':
      return 'Applications';
    case 'windows':
      return 'Windows';
    case 'files':
      return 'Files & folders';
    case 'clipboard':
      return 'Clipboard';
    case 'screen':
      return 'Screen capture';
    case 'system':
      return 'System';
    case 'workspace':
      return 'Workspace';
    default:
      return category;
  }
}

export function riskTone(risk: DesktopRisk): 'muted' | 'warn' | 'neg' {
  if (risk === 'destructive') return 'neg';
  if (risk === 'write') return 'warn';
  return 'muted';
}

// ── Windows path policy ───────────────────────────────────────────────────

/** Directories E.D.I.T.H. must never read, create or modify. */
export const BLOCKED_DIRECTORY_PREFIXES = [
  'c:\\windows',
  'c:\\program files',
  'c:\\program files (x86)',
  'c:\\programdata\\microsoft',
  'c:\\$recycle.bin',
  'c:\\system volume information',
  'c:\\recovery',
  'c:\\boot',
];

/** File/directory names that hold credentials or browser secrets. */
export const BLOCKED_NAME_SEGMENTS = [
  '.ssh',
  '.aws',
  '.gnupg',
  '.azure',
  'id_rsa',
  'id_ed25519',
  'ntuser.dat',
  'login data',
  'cookies',
  'web data',
  'local state',
];

const WINDOWS_RESERVED_NAMES = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);

const INVALID_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/;

/** Canonical form used for comparisons: lower case, single backslashes, no trailing slash. */
export function normalizeWinPath(input: string): string {
  let value = input.trim().replace(/\//g, '\\').replace(/\\{2,}/g, '\\');
  value = value.replace(/\\+$/, '');
  if (/^[a-z]:$/i.test(value)) value += '\\';
  // Keep a drive root as `c:\` after trailing-slash removal.
  if (/^[a-z]:$/i.test(value.replace(/\\$/, ''))) value = `${value.replace(/\\$/, '')}\\`;
  return value.toLowerCase();
}

export function isAbsoluteWinPath(input: string): boolean {
  return /^[a-z]:[\\/]/i.test(input.trim()) || /^\\\\[?.]\\/i.test(input.trim());
}

/** `~`, `~/x` and `%USERPROFILE%` expansion so natural-language paths work. */
export function expandPath(input: string, env: { home: string; vars: Record<string, string | undefined> }): string {
  let value = input.trim();
  if (value === '~') return env.home;
  if (/^~[\\/]/.test(value)) value = `${env.home}${value.slice(1)}`;
  value = value.replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (whole, name: string) => env.vars[name.toUpperCase()] ?? whole);
  value = value.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (whole, name: string) => {
    const key = name.toLowerCase() === 'home' ? 'USERPROFILE' : name.toUpperCase();
    return env.vars[key] ?? whole;
  });
  return value;
}

export function pathSegments(input: string): string[] {
  return input
    .trim()
    .replace(/\//g, '\\')
    .split('\\')
    .filter(Boolean);
}

export function isInsideRoot(candidate: string, root: string, platform: 'win32' | 'posix' = 'win32'): boolean {
  if (platform === 'posix') {
    const target = normalizePosixPath(candidate);
    const base = normalizePosixPath(root);
    if (!target || !base) return false;
    if (target === base) return true;
    return target.startsWith(base === '/' ? '/' : `${base}/`);
  }
  const target = normalizeWinPath(candidate);
  const base = normalizeWinPath(root);
  if (!target || !base) return false;
  if (target === base) return true;
  return target.startsWith(base.endsWith('\\') ? base : `${base}\\`);
}

export function isAbsolutePosixPath(input: string): boolean {
  return input.startsWith('/');
}

/** POSIX canonical form: single slashes, no trailing slash, case preserved. */
export function normalizePosixPath(input: string): string {
  let value = input.trim().replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  if (!value) value = '/';
  return value;
}

const BLOCKED_POSIX_PREFIXES = [
  '/etc',
  '/proc',
  '/sys',
  '/dev',
  '/boot',
  '/root',
  '/usr',
  '/bin',
  '/sbin',
  '/var',
  '/private/etc',
  '/system',
  '/library',
];

export type PathCheck = { ok: true; path: string } | { ok: false; reason: string };

/**
 * Validate a path for an operation. `roots` are the only readable/writable
 * trees. Windows rules are the production path; POSIX rules exist so the same
 * policy can be exercised by the test-suite on the development machine.
 */
export function checkPath(
  raw: string,
  opts: {
    roots: string[];
    home: string;
    vars?: Record<string, string | undefined>;
    platform?: 'win32' | 'posix';
  },
): PathCheck {
  const platform = opts.platform ?? 'win32';
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, reason: 'A path is required.' };
  if (raw.length > 400) return { ok: false, reason: 'That path is too long.' };
  if (/[\u0000-\u001f]/.test(raw)) return { ok: false, reason: 'The path contains control characters.' };

  const expanded = expandPath(raw, { home: opts.home, vars: opts.vars ?? {} });

  if (platform === 'posix') {
    if (!isAbsolutePosixPath(expanded.trim())) {
      return { ok: false, reason: 'Use an absolute path, for example /home/you/Projects.' };
    }
    const segments = expanded.trim().split('/').filter(Boolean);
    if (segments.some((segment) => segment === '..' || segment === '.')) {
      return { ok: false, reason: 'Parent-directory segments are not allowed.' };
    }
    const normalized = normalizePosixPath(expanded);
    for (const blocked of BLOCKED_POSIX_PREFIXES) {
      if (normalized === blocked || normalized.startsWith(`${blocked}/`)) {
        return { ok: false, reason: 'That location is a protected system directory.' };
      }
    }
    if (segments.some((segment) => BLOCKED_NAME_SEGMENTS.includes(segment.toLowerCase()))) {
      return { ok: false, reason: 'That location holds credentials and is blocked.' };
    }
    if (opts.roots.length && !opts.roots.some((root) => isInsideRoot(normalized, root, 'posix'))) {
      return { ok: false, reason: 'That path is outside the approved folders. Add it in Settings → Desktop first.' };
    }
    return { ok: true, path: normalized };
  }

  if (/^\\\\/.test(expanded.trim()) && !/^\\\\[?.]\\/.test(expanded.trim())) {
    return { ok: false, reason: 'Network shares are not approved locations.' };
  }
  if (/^\\\\[?.]\\/.test(expanded.trim())) {
    return { ok: false, reason: 'Device paths are not permitted.' };
  }
  if (!isAbsoluteWinPath(expanded)) {
    return { ok: false, reason: 'Use an absolute path, for example C:\\Users\\you\\Desktop\\Projects.' };
  }

  const segments = pathSegments(expanded);
  if (segments.some((segment) => segment === '..' || segment === '.')) {
    return { ok: false, reason: 'Parent-directory segments are not allowed.' };
  }
  const normalized = normalizeWinPath(expanded);
  for (const blocked of BLOCKED_DIRECTORY_PREFIXES) {
    if (normalized === blocked || normalized.startsWith(`${blocked}\\`)) {
      return { ok: false, reason: 'That location is a protected system directory.' };
    }
  }
  const lowered = segments.map((segment) => segment.toLowerCase());
  if (lowered.some((segment) => BLOCKED_NAME_SEGMENTS.includes(segment))) {
    return { ok: false, reason: 'That location holds credentials or private browser data and is blocked.' };
  }
  if (opts.roots.length && !opts.roots.some((root) => isInsideRoot(expanded, root, 'win32'))) {
    return { ok: false, reason: 'That path is outside the approved folders. Add it in Settings → Desktop first.' };
  }
  return { ok: true, path: expanded.trim() };
}

/** Validate a single file or folder name (no separators, no reserved names). */
export function checkFileName(raw: string): { ok: true; name: string } | { ok: false; reason: string } {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) return { ok: false, reason: 'A name is required.' };
  if (name.length > 120) return { ok: false, reason: 'That name is too long.' };
  if (name === '.' || name === '..') return { ok: false, reason: 'That name is not allowed.' };
  if (INVALID_NAME_CHARS.test(name)) return { ok: false, reason: 'Names cannot contain \\ / : * ? " < > |.' };
  if (/[. ]$/.test(name)) return { ok: false, reason: 'Names cannot end with a dot or space.' };
  const stem = name.split('.')[0].toLowerCase();
  if (WINDOWS_RESERVED_NAMES.has(stem)) return { ok: false, reason: `"${stem}" is a reserved Windows name.` };
  if (BLOCKED_NAME_SEGMENTS.includes(name.toLowerCase())) {
    return { ok: false, reason: 'That name is reserved for private data.' };
  }
  return { ok: true, name };
}

/** Join a validated child name onto an approved directory (Windows separators). */
export function joinWinPath(parent: string, child: string): string {
  const base = parent.replace(/[\\/]+$/, '');
  return `${base}\\${child}`;
}

// ── Keyboard shortcuts (push-to-talk) ─────────────────────────────────────

export interface ParsedShortcut {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  key: string;
}

const MODIFIER_ALIASES: Record<string, 'ctrl' | 'alt' | 'shift' | 'meta'> = {
  ctrl: 'ctrl',
  control: 'ctrl',
  alt: 'alt',
  option: 'alt',
  shift: 'shift',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta',
  win: 'meta',
};

/** Parse "Control+Shift+Space" into a comparable shape. */
export function parseShortcut(input: string): ParsedShortcut | null {
  if (typeof input !== 'string' || !input.trim()) return null;
  const parts = input
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return null;
  const out: ParsedShortcut = { ctrl: false, alt: false, shift: false, meta: false, key: '' };
  for (const part of parts) {
    const modifier = MODIFIER_ALIASES[part.toLowerCase()];
    if (modifier) out[modifier] = true;
    else if (!out.key) out.key = part.toLowerCase();
    else return null;
  }
  if (!out.key) return null;
  return out;
}

export function matchesShortcut(
  event: { key: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean },
  shortcut: string,
): boolean {
  const parsed = parseShortcut(shortcut);
  if (!parsed) return false;
  const key = event.key.toLowerCase();
  const normalizedKey = key === ' ' ? 'space' : key;
  if (normalizedKey !== parsed.key) return false;
  return (
    event.ctrlKey === parsed.ctrl &&
    event.altKey === parsed.alt &&
    event.shiftKey === parsed.shift &&
    event.metaKey === parsed.meta
  );
}

// ── Wake phrase ───────────────────────────────────────────────────────────

/** Keywords Picovoice Porcupine ships with, usable without a custom model. */
export const BUILT_IN_WAKE_KEYWORDS = [
  'computer',
  'jarvis',
  'alexa',
  'hey google',
  'terminator',
  'blueberry',
  'bumblebee',
  'grasshopper',
  'picovoice',
  'porcupine',
];

export const DEFAULT_WAKE_PHRASE = 'hey edith';

export function normalizeWakePhrase(phrase: string): string {
  return phrase
    .toLowerCase()
    .replace(/[.,!?]/g, '')
    .replace(/\bedith\b/g, 'edith')
    .replace(/\s+/g, ' ')
    .trim();
}

export function wakeKeywordKind(phrase: string): 'builtin' | 'custom' {
  return BUILT_IN_WAKE_KEYWORDS.includes(normalizeWakePhrase(phrase)) ? 'builtin' : 'custom';
}

export function clampSensitivity(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0.5;
  return Math.min(1, Math.max(0, n));
}
