/**
 * Wake-word configuration.
 *
 * Detection itself runs locally in the desktop webview (Picovoice Porcupine,
 * WebAssembly). The server only stores the access key and an optional custom
 * keyword model, and reports whether the engine can start. No microphone audio
 * is ever sent here.
 */
import fs from 'node:fs';
import path from 'node:path';
import { credentialInfo, getCredential, resolveApiKey } from '../settings.js';
import { keywordDir } from '../desktop/policy.js';
import { BUILT_IN_WAKE_KEYWORDS, normalizeWakePhrase, wakeKeywordKind } from '../../shared/desktop.js';
import type { VoiceActivationStatus, VoicePrefs } from '../../shared/types.js';

const MAX_KEYWORD_BYTES = 512 * 1024;

export function keywordFile(userId: string): string {
  const safe = userId.replace(/[^a-z0-9_-]/gi, '');
  return path.join(keywordDir(), `${safe}-wake.ppn`);
}

export function wakeStatus(voice: VoicePrefs, userId: string): VoiceActivationStatus {
  const info = credentialInfo('picovoice_api_key', userId);
  const kind = wakeKeywordKind(voice.wakePhrase);
  const hasFile = fs.existsSync(keywordFile(userId));
  let reason: string | null = null;
  if (!info.configured) {
    reason = 'Add a Picovoice access key in Settings → Voice → Voice activation to run detection locally.';
  } else if (kind === 'custom' && !hasFile) {
    reason = `"${normalizeWakePhrase(voice.wakePhrase)}" needs a custom keyword model. Upload "Hey E.D.I.T.H." .ppn from the Picovoice console, or choose a built-in keyword (${BUILT_IN_WAKE_KEYWORDS.slice(0, 4).join(', ')}).`;
  }
  return {
    wakeConfigured: info.configured,
    keywordKind: kind,
    keywordFile: hasFile,
    reason,
    provider: 'porcupine',
  };
}

/** The access key is a client-side key by design; it is only released to an authorised session. */
export function wakeAccessKey(userId: string): string | null {
  return resolveApiKey('picovoice_api_key', userId);
}

export function saveKeywordModel(userId: string, base64: string): { bytes: number; label: string } {
  if (credentialInfo('picovoice_api_key', userId).configured === false) {
    throw new Error('Save a Picovoice access key before uploading a keyword model.');
  }
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(clean)) throw new Error('The keyword file is not valid base64.');
  const buffer = Buffer.from(clean, 'base64');
  if (!buffer.length) throw new Error('The keyword file is empty.');
  if (buffer.length > MAX_KEYWORD_BYTES) throw new Error('Keyword models are limited to 512 KB.');
  // Porcupine models are binary, but the header is a fixed magic word.
  if (!buffer.includes(Buffer.from('PV_KWS'))) {
    throw new Error('That does not look like a Porcupine keyword (.ppn) file.');
  }
  fs.mkdirSync(keywordDir(), { recursive: true });
  fs.writeFileSync(keywordFile(userId), buffer, { mode: 0o600 });
  return { bytes: buffer.length, label: 'custom keyword' };
}

export function removeKeywordModel(userId: string): boolean {
  const target = keywordFile(userId);
  if (!fs.existsSync(target)) return false;
  fs.unlinkSync(target);
  return true;
}

export function keywordFileExists(userId: string): boolean {
  return fs.existsSync(keywordFile(userId));
}

export function readKeywordModel(userId: string): Buffer | null {
  try {
    return fs.readFileSync(keywordFile(userId));
  } catch {
    return null;
  }
}

export function wakeCredentialPresent(userId: string): boolean {
  return getCredential('picovoice_api_key', userId) !== null;
}
