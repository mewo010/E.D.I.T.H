/**
 * User preferences and encrypted credential storage.
 * Preferences live in the settings table as JSON sections; API keys live in
 * the credentials table as AES-256-GCM ciphertext.
 */
import crypto from 'node:crypto';
import { db, LOCAL_USER_ID, nowIso } from './db.js';
import { seal, unseal, DEFAULT_MODEL, normalizeModel } from './config.js';
import type {
  AiPrefs,
  AiStatus,
  CollectPrefs,
  DesktopPrefs,
  GeneralPrefs,
  MemoryPrefs,
  MobilePrefs,
  VoicePrefs,
} from '../shared/types.js';

export const DEFAULT_PREFS: CollectPrefs = {
  general: {
    assistantName: 'E.D.I.T.H.',
    userName: 'Operator',
    theme: 'dark',
    reducedMotion: false,
    startupPage: 'dashboard',
    language: 'en',
    onboarded: false,
  },
  ai: {
    model: DEFAULT_MODEL,
    temperature: 0.7,
    maxOutputTokens: 4096,
    topP: 0.95,
    systemPersona:
      'Calm, precise, analytical, quietly confident. Speaks like a trusted tactical AI: direct, never theatrical, never sycophantic.',
    enableTools: true,
  },
  voice: {
    autoSpeak: false,
    rate: 1,
    pitch: 1,
    volume: 1,
    voiceURI: null,
    language: 'en-GB',
    engine: 'auto',
    provider: 'elevenlabs',
    neuralVoiceId: null,
    localVoice: 'bm_george',
    localModel: 'onnx-community/Kokoro-82M-v1.0-ONNX',
    localInstalled: false,
    pauseMs: 140,
    style: 'calm',
    streamChunks: true,
    wakeEnabled: false,
    wakePhrase: 'hey edith',
    wakeSensitivity: 0.5,
    pushToTalkShortcut: 'Control+Shift+Space',
    handsFree: false,
    autoSubmitTranscript: true,
    interruptOnSpeech: true,
    microphoneEnabled: true,
    microphoneDeviceId: null,
  },
  memory: {
    autoRetrieve: true,
    includeInPrompt: true,
    maxInjected: 12,
  },
  desktop: {
    // PC control is off until the operator enables it.
    enabled: false,
    emergencyStopped: false,
    permissions: {},
    extraRoots: [],
    workspace: { apps: [], folders: [], urls: [] },
    clipboardHistoryEnabled: false,
  },
  mobile: {
    enabled: true,
    wolMac: null,
    wolBroadcast: null,
    wolPort: 9,
    wolTimeoutMs: 90_000,
    wolRelayUrl: null,
    pcHealthUrl: null,
    quickActions: [],
    notifyOnStartup: true,
    startupEnabled: false,
  },
};

const SECTIONS = ['general', 'ai', 'voice', 'memory', 'desktop', 'mobile'] as const;
type Section = (typeof SECTIONS)[number];

const ENV_KEYS: Record<string, string | undefined> = {
  groq_api_key: process.env.GROQ_API_KEY,
  tavily_api_key: process.env.TAVILY_API_KEY,
  brave_search_api_key: process.env.BRAVE_SEARCH_API_KEY,
  openai_tts_api_key: process.env.OPENAI_API_KEY,
  elevenlabs_api_key: process.env.ELEVENLABS_API_KEY,
  picovoice_api_key: process.env.PICOVOICE_ACCESS_KEY,
};

export function getPrefs(userId = LOCAL_USER_ID): CollectPrefs {
  const rows = db
    .prepare<[string], { key: string; value: string }>('SELECT key, value FROM settings WHERE user_id = ?')
    .all(userId);
  const out: CollectPrefs = JSON.parse(JSON.stringify(DEFAULT_PREFS)) as CollectPrefs;
  for (const row of rows) {
    if (!(SECTIONS as readonly string[]).includes(row.key)) continue;
    try {
      const parsed = JSON.parse(row.value) as Record<string, unknown>;
      Object.assign(out[row.key as Section], parsed);
    } catch {
      /* ignore corrupt setting, keep defaults */
    }
  }
  // Settings saved by an older Gemini build point at a provider this version no
  // longer calls. Move them to the Groq default so an upgrade does not start
  // failing with "model not found".
  if (/^gemini/i.test(out.ai.model)) out.ai.model = DEFAULT_MODEL;
  out.ai.model = normalizeModel(out.ai.model);
  return out;
}

export interface PrefsPatch {
  general?: Partial<GeneralPrefs>;
  ai?: Partial<AiPrefs>;
  voice?: Partial<VoicePrefs>;
  memory?: Partial<MemoryPrefs>;
  desktop?: Partial<DesktopPrefs>;
  mobile?: Partial<MobilePrefs>;
}

export function savePrefs(patch: PrefsPatch, userId = LOCAL_USER_ID): CollectPrefs {
  const current = getPrefs(userId);
  const now = nowIso();
  const stmt = db.prepare(
    `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );
  for (const section of SECTIONS) {
    const incoming = patch[section];
    if (!incoming) continue;
    const merged = { ...current[section], ...incoming } as
      | GeneralPrefs
      | AiPrefs
      | VoicePrefs
      | MemoryPrefs
      | DesktopPrefs
      | MobilePrefs;
    current[section] = merged as never;
    stmt.run(userId, section, JSON.stringify(merged), now);
  }
  return current;
}

export function getSetting(key: string, userId = LOCAL_USER_ID): string | null {
  const row = db
    .prepare<[string, string], { value: string }>('SELECT value FROM settings WHERE user_id = ? AND key = ?')
    .get(userId, key);
  return row?.value ?? null;
}

export function setSetting(key: string, value: string, userId = LOCAL_USER_ID): void {
  db.prepare(
    `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(userId, key, value, nowIso());
}

// ── Credentials ───────────────────────────────────────────────────────────

export function setCredential(name: string, value: string, userId = LOCAL_USER_ID): void {
  const sealed = seal(value);
  const hint = value.length > 6 ? `••••${value.slice(-4)}` : '••••';
  db.prepare(
    `INSERT INTO credentials (id, user_id, name, iv, tag, data, hint, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, name) DO UPDATE SET
       iv = excluded.iv, tag = excluded.tag, data = excluded.data,
       hint = excluded.hint, updated_at = excluded.updated_at`,
  ).run(crypto.randomUUID(), userId, name, sealed.iv, sealed.tag, sealed.data, hint, nowIso());
}

export function deleteCredential(name: string, userId = LOCAL_USER_ID): void {
  db.prepare('DELETE FROM credentials WHERE user_id = ? AND name = ?').run(userId, name);
}

export function getCredential(name: string, userId = LOCAL_USER_ID): string | null {
  const row = db
    .prepare<[string, string], { iv: string; tag: string; data: string }>(
      'SELECT iv, tag, data FROM credentials WHERE user_id = ? AND name = ?',
    )
    .get(userId, name);
  if (!row) return null;
  try {
    return unseal({ iv: row.iv, tag: row.tag, data: row.data });
  } catch {
    return null;
  }
}

export interface CredentialInfo {
  configured: boolean;
  source: 'settings' | 'environment' | 'none';
  hint: string;
}

export function credentialInfo(name: string, userId = LOCAL_USER_ID): CredentialInfo {
  const row = db
    .prepare<[string, string], { hint: string }>('SELECT hint FROM credentials WHERE user_id = ? AND name = ?')
    .get(userId, name);
  if (row) return { configured: true, source: 'settings', hint: row.hint };
  if (ENV_KEYS[name]) return { configured: true, source: 'environment', hint: 'from .env' };
  return { configured: false, source: 'none', hint: '' };
}

export function resolveApiKey(name: string, userId = LOCAL_USER_ID): string | null {
  const stored = getCredential(name, userId);
  if (stored) return stored.trim();
  const env = ENV_KEYS[name];
  return env ? env.trim() : null;
}

/** Keys that may never be written into memory or logs. */
const SECRET_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z_-]{20,}/,
  /gsk_[A-Za-z0-9]{20,}/,
  /sk-[A-Za-z0-9_-]{20,}/,
  /sk_[A-Za-z0-9_-]{20,}/,
  /tvly-[A-Za-z0-9_-]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(password|api[_ -]?key|access[_ -]?token|secret)\b\s*[:=]/i,
];

export function looksLikeSecret(text: string): boolean {
  return SECRET_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Errors recorded by the retired Gemini client are not about the current
 * provider, so they are cleared once instead of being shown as a live fault.
 */
function currentAiError(userId: string): string | null {
  const stored = getSetting('ai.lastError', userId);
  if (stored && /gemini/i.test(stored)) {
    setSetting('ai.lastError', '', userId);
    return null;
  }
  return stored;
}

export function getAiStatus(userId = LOCAL_USER_ID): AiStatus {
  const info = credentialInfo('groq_api_key', userId);
  const prefs = getPrefs(userId);
  return {
    configured: info.configured,
    model: prefs.ai.model || DEFAULT_MODEL,
    provider: 'groq',
    lastSuccessAt: getSetting('ai.lastSuccessAt', userId),
    lastError: currentAiError(userId),
    keySource: info.source,
    usingEnvKey: info.source === 'environment',
  };
}

export function recordAiSuccess(userId = LOCAL_USER_ID): void {
  setSetting('ai.lastSuccessAt', nowIso(), userId);
  setSetting('ai.lastError', '', userId);
}

export function recordAiError(message: string, userId = LOCAL_USER_ID): void {
  setSetting('ai.lastError', message.slice(0, 500), userId);
}
