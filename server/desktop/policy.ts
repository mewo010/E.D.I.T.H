/**
 * Approved locations and filesystem safety for PC control.
 *
 * The policy is deny-by-default: only the operator's own folders are approved,
 * system directories and credential stores are always blocked, and every path
 * is re-checked against the real filesystem (including symlink targets) before
 * an operation runs.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR } from '../config.js';
import { getPrefs, savePrefs } from '../settings.js';
import type { DesktopRoot } from '../../shared/types.js';
import { checkPath, checkFileName } from '../../shared/desktop.js';

export class DesktopError extends Error {
  code: string;
  httpStatus: number;
  constructor(message: string, code = 'desktop_error', httpStatus = 400) {
    super(message);
    this.name = 'DesktopError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function desktopDataDir(): string {
  const dir = path.join(DATA_DIR, 'desktop');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function screenshotDir(): string {
  const dir = path.join(desktopDataDir(), 'screenshots');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function keywordDir(): string {
  const dir = path.join(desktopDataDir(), 'keywords');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export interface FsEnv {
  home: string;
  vars: Record<string, string | undefined>;
  platform: 'win32' | 'posix';
}

export function fsEnv(): FsEnv {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) env[key.toUpperCase()] = value;
  if (!env.USERPROFILE) env.USERPROFILE = os.homedir();
  if (!env.HOME) env.HOME = os.homedir();
  return {
    home: os.homedir(),
    vars: env,
    platform: process.platform === 'win32' ? 'win32' : 'posix',
  };
}

const ROOT_DEFINITIONS: { id: string; label: string; folder: string }[] = [
  { id: 'desktop', label: 'Desktop', folder: 'Desktop' },
  { id: 'documents', label: 'Documents', folder: 'Documents' },
  { id: 'downloads', label: 'Downloads', folder: 'Downloads' },
  { id: 'pictures', label: 'Pictures', folder: 'Pictures' },
  { id: 'projects', label: 'Projects', folder: 'Projects' },
];

/** Default approved folders plus any the operator added. */
export function approvedRoots(userId?: string): DesktopRoot[] {
  const home = os.homedir();
  const extra = userId ? getPrefs(userId).desktop.extraRoots : [];
  const roots: DesktopRoot[] = ROOT_DEFINITIONS.map((entry) => {
    const full = path.join(home, entry.folder);
    return { id: entry.id, label: entry.label, path: full, exists: fs.existsSync(full) };
  });
  roots.push({ id: 'home', label: 'Home folder', path: home, exists: fs.existsSync(home) });
  for (const [index, raw] of extra.entries()) {
    const resolved = path.resolve(raw);
    roots.push({
      id: `custom-${index}`,
      label: path.basename(resolved) || resolved,
      path: resolved,
      exists: fs.existsSync(resolved),
    });
  }
  return roots;
}

/** Roots that may be used for reads and writes (extra roots are validated too). */
export function rootPaths(userId?: string): string[] {
  return approvedRoots(userId)
    .filter((root) => root.exists)
    .map((root) => root.path);
}

/** Resolve a symlink to its real path when it exists. */
function realPathIfExists(target: string): string {
  try {
    return fs.realpathSync.native(target);
  } catch {
    return target;
  }
}

function insideAny(candidate: string, roots: string[], platform: FsEnv['platform']): boolean {
  return roots.some((root) => {
    const check = checkPath(candidate, { roots: [root], home: os.homedir(), vars: fsEnv().vars, platform });
    return check.ok;
  });
}

/**
 * Validate a path and (optionally) require it to exist. Both the request path
 * and its real filesystem target must sit inside an approved root, which stops
 * symlinks from escaping the sandbox.
 */
export function safePath(
  raw: string,
  opts: { userId?: string; mustExist?: boolean; mustBeDirectory?: boolean; allowMissingParents?: boolean } = {},
): string {
  const env = fsEnv();
  const roots = rootPaths(opts.userId);
  if (!roots.length) {
    throw new DesktopError('No approved folders exist on this machine yet. Create one in Settings → Desktop.', 'no_roots');
  }
  const checked = checkPath(raw, { roots, home: env.home, vars: env.vars, platform: env.platform });
  if (!checked.ok) throw new DesktopError(checked.reason, 'path_rejected', 403);

  const resolved = path.resolve(checked.path);
  const real = realPathIfExists(resolved);
  if (real !== resolved && !insideAny(real, roots, env.platform)) {
    throw new DesktopError('That path resolves outside the approved folders.', 'path_escape', 403);
  }

  const exists = fs.existsSync(resolved);
  if (opts.mustExist && !exists) {
    throw new DesktopError(`"${path.basename(resolved) || resolved}" does not exist.`, 'not_found', 404);
  }
  if (!exists && !opts.allowMissingParents) {
    // Creating a file/folder: the parent must exist and be approved.
    const parent = path.dirname(resolved);
    if (!insideAny(realPathIfExists(parent), roots, env.platform)) {
      throw new DesktopError('The parent folder is outside the approved folders.', 'path_escape', 403);
    }
    if (!fs.existsSync(parent)) {
      throw new DesktopError(`The folder "${path.basename(parent)}" does not exist.`, 'parent_missing', 404);
    }
  }
  if (opts.mustBeDirectory && exists && !fs.statSync(resolved).isDirectory()) {
    throw new DesktopError('That path is a file, not a folder.', 'not_a_directory');
  }
  return resolved;
}

/** Validate a child name and return the joined, approved path. */
export function safeChild(parent: string, name: string, opts: { userId?: string } = {}): string {
  const checked = checkFileName(name);
  if (!checked.ok) throw new DesktopError(checked.reason, 'name_rejected', 403);
  const directory = safePath(parent, { userId: opts.userId, mustExist: true, mustBeDirectory: true });
  const joined = path.join(directory, checked.name);
  return safePath(joined, { userId: opts.userId, allowMissingParents: true });
}

export function addApprovedRoot(raw: string, userId?: string): DesktopRoot[] {
  const env = fsEnv();
  const checked = checkPath(raw, { roots: [], home: env.home, vars: env.vars, platform: env.platform });
  if (!checked.ok) throw new DesktopError(checked.reason, 'path_rejected', 403);
  const resolved = path.resolve(checked.path);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new DesktopError('Add an existing folder.', 'not_found', 404);
  }
  const prefs = getPrefs(userId);
  const next = [...new Set([...prefs.desktop.extraRoots, resolved])];
  savePrefs({ desktop: { extraRoots: next } }, userId);
  return approvedRoots(userId);
}

export function removeApprovedRoot(rootPath: string, userId?: string): DesktopRoot[] {
  const prefs = getPrefs(userId);
  const next = prefs.desktop.extraRoots.filter((entry) => path.resolve(entry) !== path.resolve(rootPath));
  savePrefs({ desktop: { extraRoots: next } }, userId);
  return approvedRoots(userId);
}

/** Format a path for display without leaking more than the operator already sees. */
export function displayPath(target: string): string {
  return target;
}
