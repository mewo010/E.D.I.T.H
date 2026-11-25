/**
 * Runtime configuration + credential encryption for E.D.I.T.H.
 *
 * Secrets are encrypted at rest with AES-256-GCM. The master key comes from
 * EDITH_SECRET, or is generated once into data/master.key (mode 0600).
 * Plaintext keys never touch the database, the client bundle, or the logs.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ROOT = path.resolve(import.meta.dirname, '..');

// Load .env without adding a dependency. Node >=20.12 exposes process.loadEnvFile.
try {
  const envPath = path.join(ROOT, '.env');
  if (fs.existsSync(envPath)) (process as NodeJS.Process & { loadEnvFile: (p: string) => void }).loadEnvFile(envPath);
} catch {
  /* .env is optional */
}

export const IS_PROD = process.env.NODE_ENV === 'production';
export const PORT = Number(process.env.PORT || 3000);
export const APP_VERSION = '1.0.0';
export const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || 'data');
export const DB_PATH = path.resolve(ROOT, process.env.DATABASE_PATH || path.join(DATA_DIR, 'edith.db'));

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
    .replace(/(sk-[A-Za-z0-9_-]{10,})/g, 'sk-•••redacted')
    .replace(/(tvly-[A-Za-z0-9_-]{6,})/g, 'tvly-•••redacted')
    .replace(/(key=)[^&\s]+/gi, '$1•••redacted');
}

export const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
