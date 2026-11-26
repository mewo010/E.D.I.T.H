/**
 * Runtime configuration + credential encryption for E.D.I.T.H.
 *
 * Secrets are encrypted at rest with AES-256-GCM. The master key comes from
 * EDITH_SECRET, or is generated once into data/master.key (mode 0600).
 * Plaintext keys never touch the database, the client bundle, or the logs.
 *
 * The same module runs from source (`tsx server/index.ts`) and from the
 * packaged Tauri sidecar. In the packaged case the executable lives in the
 * installation directory, so runtime data must come from EDITH_DATA_DIR
 * (set by the desktop shell to the per-user app-data folder).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

/** `__dirname` exists in the packaged CommonJS bundle; import.meta in dev ESM. */
const MODULE_DIR =
  typeof __dirname === 'string' ? __dirname : path.dirname(fileURLToPath(import.meta.url));

/** True when running from a `pkg` executable (the bundled Tauri sidecar). */
export const IS_PACKAGED = Boolean((process as NodeJS.Process & { pkg?: string }).pkg);

/** Installation/checkout root. Packaged: the folder holding the executable. */
export const ROOT = IS_PACKAGED ? path.dirname(process.execPath) : path.resolve(MODULE_DIR, '..');

// Load .env without adding a dependency. Node >=20.12 exposes process.loadEnvFile.
// A packaged install has no .env; the desktop shell passes configuration via env.
try {
  const envPath = path.join(ROOT, '.env');
  if (fs.existsSync(envPath)) (process as NodeJS.Process & { loadEnvFile: (p: string) => void }).loadEnvFile(envPath);
} catch {
  /* .env is optional */
}

export const IS_PROD = process.env.NODE_ENV === 'production';
export const PORT = Number(process.env.PORT || 3000);
// Bind to loopback when packaged: the API must never be reachable from the LAN.
export const HOST = process.env.HOST || (IS_PACKAGED ? '127.0.0.1' : '0.0.0.0');
export const APP_VERSION = '1.0.0';

function defaultDataDir(): string {
  if (!IS_PACKAGED) return path.join(ROOT, 'data');
  const base = process.env.APPDATA || process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'E.D.I.T.H.');
}

export const DATA_DIR = path.resolve(
  process.env.EDITH_DATA_DIR || process.env.DATA_DIR || defaultDataDir(),
);
export const DB_PATH = path.resolve(ROOT, process.env.DATABASE_PATH || path.join(DATA_DIR, 'edith.db'));

/** Built React client. The desktop bundle ships it as a Tauri resource. */
export const STATIC_DIR = process.env.EDITH_STATIC_DIR
  ? path.resolve(process.env.EDITH_STATIC_DIR)
  : path.join(ROOT, 'dist');

fs.mkdirSync(DATA_DIR, { recursive: true });

function loadMasterKey(): Buffer {
  const fromEnv = (process.env.EDITH_SECRET || '').trim();
  if (fromEnv) {
    // Accept 64-char hex or any passphrase (derived with scrypt).
    if (/^[0-9a-f]{64}$/i.test(fromEnv)) return Buffer.from(fromEnv, 'hex');
    return crypto.scryptSync(fromEnv, 'edith.local.master', 32);
  }
  const keyFile = path.join(DATA_DIR, 'master.key');
  if (fs.existsSync(keyFile)) {
    const raw = fs.readFileSync(keyFile, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyFile, key.toString('hex'), { mode: 0o600 });
  return key;
}

const MASTER_KEY = loadMasterKey();

export interface SealedSecret {
  iv: string;
  tag: string;
  data: string;
}

export function seal(plaintext: string): SealedSecret {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', MASTER_KEY, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: enc.toString('base64'),
  };
}

export function unseal(secret: SealedSecret): string {
  const decipher = crypto.createDecipheriv('aes-256-gcm', MASTER_KEY, Buffer.from(secret.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(secret.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(secret.data, 'base64')), decipher.final()]).toString('utf8');
}

/** Never log secrets: redact anything key-shaped. */
export function redact(text: string): string {
  return text
    .replace(/(AIza[0-9A-Za-z_-]{10,})/g, 'AIza•••redacted')
    .replace(/(gsk_[A-Za-z0-9]{10,})/g, 'gsk_•••redacted')
    .replace(/(sk-[A-Za-z0-9_-]{10,})/g, 'sk-•••redacted')
    .replace(/(sk_[A-Za-z0-9_-]{10,})/g, 'sk_•••redacted')
    .replace(/(tvly-[A-Za-z0-9_-]{6,})/g, 'tvly-•••redacted')
    .replace(/(key=)[^&\s]+/gi, '$1•••redacted');
}

// ── Groq model configuration ──────────────────────────────────────────────
// Single source of truth. The Settings UI reads this list from /api/settings,
// GROQ_MODEL overrides the default without a rebuild, and the REST client uses
// whatever the user saved. Every Groq chat model supports tool calling; the
// refresh button in Settings lists the models a key can actually access.
//
// See https://console.groq.com/docs/models. `openai/gpt-oss-120b` is the
// default: 131k context, 65k completion budget, fast and strong at tool use.
export const DEFAULT_MODEL = normalizeModel(process.env.GROQ_MODEL || 'openai/gpt-oss-120b');

export const GROQ_MODELS = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'moonshotai/kimi-k2-instruct',
] as const;

/** Two-segment model ids such as `openai/gpt-oss-120b` are valid here. */
export function normalizeModel(model: string | null | undefined): string {
  const cleaned = String(model ?? '').trim();
  return cleaned || 'openai/gpt-oss-120b';
}

export const GROQ_BASE = process.env.GROQ_BASE || 'https://api.groq.com/openai/v1';

/** Errors that are worth another attempt; everything else is permanent. */
export const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
