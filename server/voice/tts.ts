/**
 * Neural text-to-speech provider layer (server-only).
 *
 * Two real providers are supported, both reached directly over HTTPS:
 *  - OpenAI speech (`/audio/speech`) — expressive preview model with an
 *    `instructions` field used here for delivery style.
 *  - ElevenLabs (`/v1/text-to-speech/{voiceId}`) — the cinematic option; voice
 *    ids come from the account's own voice library (`/v1/voices`).
 *
 * Keys are resolved from the encrypted credential store (or the environment)
 * and never leave this process. The browser only ever receives audio bytes.
 * Browser speech synthesis remains the fallback when no key is configured.
 */
import { z } from 'zod';
import { credentialInfo, getPrefs, resolveApiKey } from '../settings.js';
import { redact } from '../config.js';
import type {
  CollectPrefs,
  LocalVoiceEngine,
  NeuralVoice,
  NeuralVoiceProvider,
  VoiceProviderState,
  VoiceStatus,
  VoiceStyle,
} from '../../shared/types.js';

export const OPENAI_TTS_BASE = process.env.OPENAI_TTS_BASE || 'https://api.openai.com/v1';
export const ELEVENLABS_BASE = process.env.ELEVENLABS_BASE || 'https://api.elevenlabs.io';
export const OPENAI_TTS_MODEL = process.env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts';
export const ELEVENLABS_TTS_MODEL = process.env.ELEVENLABS_TTS_MODEL || 'eleven_multilingual_v2';

/** ElevenLabs premade "Daniel" — deep, British, male. Overridable by env. */
export const ELEVENLABS_DEFAULT_VOICE = process.env.ELEVENLABS_VOICE_ID || 'onwK4e9ZLuTAKqWW03F9';
export const OPENAI_DEFAULT_VOICE = process.env.OPENAI_VOICE || 'onyx';

/**
 * The primary engine: Kokoro 82M, quantised, running on the machine's CPU in
 * the renderer. No key, no subscription, offline after the one-time download.
 * The catalogue lives here so both the API and the settings panel agree.
 */
export const LOCAL_VOICE_ENGINE: LocalVoiceEngine = {
  id: 'kokoro',
  name: 'Kokoro (on-device neural)',
  model: 'onnx-community/Kokoro-82M-v1.0-ONNX',
  downloadBytes: 92 * 1024 * 1024,
  requiresDownload: true,
  supportsOffline: true,
  runsOn: 'cpu',
  license: 'Apache-2.0 (model and engine)',
  detail:
    'Runs in the app with WebAssembly. Downloads once (~92 MB), then speaks offline with no API key and no account.',
  voices: [
    { id: 'bm_george', name: 'George', accent: 'British English', gender: 'male', description: 'Deep, calm British male — the default assistant voice.' },
    { id: 'bm_fable', name: 'Fable', accent: 'British English', gender: 'male', description: 'British male, lighter and more conversational.' },
    { id: 'bm_lewis', name: 'Lewis', accent: 'British English', gender: 'male', description: 'British male, darker and slower.' },
    { id: 'bf_emma', name: 'Emma', accent: 'British English', gender: 'female', description: 'British female, clear and composed.' },
    { id: 'bf_isabella', name: 'Isabella', accent: 'British English', gender: 'female', description: 'British female, softer and warmer.' },
  ],
};

/** Provider limits; the client chunks well below this. */
export const MAX_TTS_CHARS = 2000;
const TIMEOUT_MS = 30_000;

export const VOICE_STYLES = ['calm', 'info', 'success', 'warning', 'urgent'] as const;

/** Validated shape of `POST /api/voice/speech`. */
export const speakBodySchema = z.object({
  text: z
    .string()
    .min(1, 'There is nothing to speak.')
    .max(MAX_TTS_CHARS, `Speech chunks are limited to ${MAX_TTS_CHARS} characters.`),
  style: z.enum(VOICE_STYLES).optional(),
  provider: z.enum(['openai', 'elevenlabs']).optional(),
  voiceId: z.string().max(160).nullable().optional(),
  speed: z.number().min(0.5).max(2).optional(),
});

export class VoiceError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'VoiceError';
    this.status = status;
    this.code = code;
  }
}

export interface SpeakRequest {
  text: string;
  style: VoiceStyle;
  provider: NeuralVoiceProvider;
  voiceId: string | null;
  /** Requested speaking rate, 0.5–2. */
  speed: number;
}

export interface SpeakResult {
  audio: Buffer;
  mime: string;
  provider: NeuralVoiceProvider;
  voiceId: string;
  model: string;
  /** True when the provider applied `speed` itself (no client-side rate needed). */
  speedApplied: boolean;
}

export interface StyleProfile {
  label: string;
  /** Steering text sent to OpenAI's instruction-following speech model. */
  openaiInstructions: string;
  eleven: { stability: number; similarity_boost: number; style: number; use_speaker_boost: boolean };
  /** Multipliers for the browser fallback voice. */
  browser: { rate: number; pitch: number; volume: number };
}

/**
 * One recognisable voice across five delivery styles. Values follow
 * ElevenLabs' own guidance: lower stability = more expressive, `style`
 * exaggerates delivery, `similarity_boost` keeps the timbre consistent.
 */
export const STYLE_PROFILES: Record<VoiceStyle, StyleProfile> = {
  calm: {
    label: 'Calm — conversation',
    openaiInstructions:
      'Speak as a calm, sophisticated male British assistant: low, warm and measured, with natural pauses and a quiet breathing rhythm. Confident and intelligent, never theatrical.',
    eleven: { stability: 0.62, similarity_boost: 0.82, style: 0.22, use_speaker_boost: true },
    browser: { rate: 0.97, pitch: 0.98, volume: 1 },
  },
  info: {
    label: 'Information — neutral',
    openaiInstructions:
      'Speak as a precise, professional male British assistant: clear articulation, neutral warmth, even pacing, no dramatic emphasis.',
    eleven: { stability: 0.55, similarity_boost: 0.8, style: 0.18, use_speaker_boost: true },
    browser: { rate: 1, pitch: 1, volume: 1 },
  },
  success: {
    label: 'Success — confident',
    openaiInstructions:
      'Speak as a composed male British assistant delivering good news: quietly pleased, brisk but warm, with a slight upward lift at the end.',
    eleven: { stability: 0.5, similarity_boost: 0.82, style: 0.36, use_speaker_boost: true },
    browser: { rate: 1.02, pitch: 1.03, volume: 1 },
  },
  warning: {
    label: 'Warning — serious',
    openaiInstructions:
      'Speak as a serious male British assistant raising a warning: slower, deliberate, firm and clear. No alarm in the tone, no panic.',
    eleven: { stability: 0.68, similarity_boost: 0.85, style: 0.3, use_speaker_boost: true },
    browser: { rate: 0.94, pitch: 0.96, volume: 1 },
  },
  urgent: {
    label: 'Urgent — concise',
    openaiInstructions:
      'Speak as a male British assistant with an urgent message: concise, clipped, slightly faster and attention-grabbing, but controlled.',
    eleven: { stability: 0.45, similarity_boost: 0.85, style: 0.55, use_speaker_boost: true },
    browser: { rate: 1.08, pitch: 1, volume: 1 },
  },
};

export function styleProfile(style: VoiceStyle | string | undefined): StyleProfile {
  return STYLE_PROFILES[(style as VoiceStyle) ?? 'calm'] ?? STYLE_PROFILES.calm;
}

function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1;
  return Math.min(2, Math.max(0.5, speed));
}

function openAiVoiceList(): Omit<NeuralVoice, 'provider'>[] {
  return [
    { id: 'onyx', name: 'Onyx', description: 'Deep, measured male timbre — the closest default to a JARVIS-style register.' },
    { id: 'ash', name: 'Ash', description: 'Warm, low male voice with a conversational cadence.' },
    { id: 'ballad', name: 'Ballad', description: 'Rich, expressive male voice suited to narration.' },
    { id: 'echo', name: 'Echo', description: 'Clear, neutral male voice; steady and businesslike.' },
    { id: 'fable', name: 'Fable', description: 'Light British-leaning narrator voice, brighter in tone.' },
    { id: 'sage', name: 'Sage', description: 'Composed, analytical voice with restrained expression.' },
    { id: 'verse', name: 'Verse', description: 'Smooth, articulate male voice with gentle warmth.' },
    { id: 'coral', name: 'Coral', description: 'Bright, friendly female voice.' },
    { id: 'nova', name: 'Nova', description: 'Clear, energetic female voice.' },
    { id: 'shimmer', name: 'Shimmer', description: 'Soft, calm female voice.' },
    { id: 'alloy', name: 'Alloy', description: 'Balanced, neutral voice.' },
  ];
}

/** Catalogue of OpenAI speech voices (no network call required). */
export function openAiVoices(): NeuralVoice[] {
  return openAiVoiceList().map((voice) => ({ ...voice, provider: 'openai' as const }));
}

/**
 * Only the classic speech models honour `speed` in the request body. The
 * instruction-following `gpt-4o-*` models ignore it, so the client must apply
 * the rate itself (pitch-preserved) instead of assuming it was applied.
 */
export function openAiSupportsSpeed(model: string): boolean {
  return /^tts-1/.test(model);
}

function openAiBody(text: string, voiceId: string, style: VoiceStyle, speed: number) {
  const profile = styleProfile(style);
  return {
    model: OPENAI_TTS_MODEL,
    voice: voiceId,
    input: text,
    response_format: 'mp3',
    speed,
    // `instructions` is only honoured by the instruction-following speech
    // model; sending it to tts-1 is ignored, so it is conditional.
    ...(OPENAI_TTS_MODEL.startsWith('gpt-') ? { instructions: profile.openaiInstructions } : {}),
  };
}

function elevenBody(text: string, style: VoiceStyle) {
  const profile = styleProfile(style);
  return {
    text,
    model_id: ELEVENLABS_TTS_MODEL,
    voice_settings: { ...profile.eleven },
  };
}

/** Exported for tests: the exact request this layer would send. */
export function buildProviderRequest(
  req: SpeakRequest,
): { url: string; headers: Record<string, string>; body: unknown } {
  const text = req.text;
  const voiceId =
    (req.voiceId && req.voiceId.trim()) ||
    (req.provider === 'openai' ? OPENAI_DEFAULT_VOICE : ELEVENLABS_DEFAULT_VOICE);
  if (req.provider === 'openai') {
    return {
      url: `${OPENAI_TTS_BASE}/audio/speech`,
      headers: { 'Content-Type': 'application/json' },
      body: openAiBody(text, voiceId, req.style, clampSpeed(req.speed)),
    };
  }
  return {
    url: `${ELEVENLABS_BASE}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
    headers: { 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: elevenBody(text, req.style),
  };
}

function apiKeyName(provider: NeuralVoiceProvider): string {
  return provider === 'openai' ? 'openai_tts_api_key' : 'elevenlabs_api_key';
}

function providerLabel(provider: NeuralVoiceProvider): string {
  return provider === 'openai' ? 'OpenAI speech' : 'ElevenLabs';
}

function friendlyVoiceError(provider: NeuralVoiceProvider, status: number, raw: string): VoiceError {
  let detail = '';
  try {
    const parsed = JSON.parse(raw) as { detail?: unknown; error?: { message?: string } | string };
    if (typeof parsed.detail === 'string') detail = parsed.detail;
    else if (parsed.detail && typeof parsed.detail === 'object') detail = JSON.stringify(parsed.detail);
    else if (typeof parsed.error === 'string') detail = parsed.error;
    else detail = parsed.error?.message ?? '';
  } catch {
    detail = raw.slice(0, 240);
  }
  const safe = redact(detail).replace(/\s+/g, ' ').trim();
  switch (status) {
    case 401:
    case 403:
      return new VoiceError(`${providerLabel(provider)} rejected the API key. Check Settings → Voice.`, status, 'voice_auth');
    case 404:
      return new VoiceError(
        `${providerLabel(provider)} does not recognise that voice. Pick another voice in Settings → Voice.`,
        status,
        'voice_not_found',
      );
    case 422:
    case 400:
      return new VoiceError(
        `${providerLabel(provider)} rejected the request${safe ? `: ${safe}` : '.'}`,
        400,
        'voice_invalid_request',
      );
    case 429:
      return new VoiceError(`${providerLabel(provider)} rate limit reached. Wait a moment and retry.`, 429, 'voice_rate_limited');
    default:
      return new VoiceError(
        `${providerLabel(provider)} speech failed (${status})${safe ? `: ${safe}` : ''}.`,
        status >= 500 ? 502 : status,
        'voice_upstream_error',
      );
  }
}

/** Synthesise one chunk of speech. Throws VoiceError with a user-safe message. */
export async function synthesizeSpeech(req: SpeakRequest, userId?: string): Promise<SpeakResult> {
  const text = req.text.trim();
  if (!text) throw new VoiceError('There is nothing to speak.', 400, 'voice_empty');
  if (text.length > MAX_TTS_CHARS) {
    throw new VoiceError(
      `Speech requests are limited to ${MAX_TTS_CHARS} characters per chunk; split longer replies.`,
      400,
      'voice_too_long',
    );
  }

  const key = resolveApiKey(apiKeyName(req.provider), userId);
  if (!key) {
    throw new VoiceError(
      `${providerLabel(req.provider)} is not configured. Add its API key in Settings → Voice, or switch the engine to the system voice.`,
      400,
      'voice_not_configured',
    );
  }

  const voiceId =
    (req.voiceId && req.voiceId.trim()) ||
    (req.provider === 'openai' ? OPENAI_DEFAULT_VOICE : ELEVENLABS_DEFAULT_VOICE);
  const request = buildProviderRequest({ ...req, voiceId });

  let response: Response;
  try {
    response = await fetch(request.url, {
      method: 'POST',
      headers: {
        ...request.headers,
        Authorization: `Bearer ${key}`,
        ...(req.provider === 'elevenlabs' ? { 'xi-api-key': key } : {}),
      },
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const message = (error as Error).name === 'TimeoutError' ? 'timed out' : redact((error as Error).message);
    throw new VoiceError(`Could not reach ${providerLabel(req.provider)}: ${message}.`, 502, 'voice_network');
  }

  if (!response.ok) {
    throw friendlyVoiceError(req.provider, response.status, await response.text().catch(() => ''));
  }

  const audio = Buffer.from(await response.arrayBuffer());
  if (!audio.length) {
    throw new VoiceError(`${providerLabel(req.provider)} returned no audio.`, 502, 'voice_empty_audio');
  }

  return {
    audio,
    mime: req.provider === 'openai' ? 'audio/mpeg' : 'audio/mpeg',
    provider: req.provider,
    voiceId,
    model: req.provider === 'openai' ? OPENAI_TTS_MODEL : ELEVENLABS_TTS_MODEL,
    speedApplied: req.provider === 'openai' && openAiSupportsSpeed(OPENAI_TTS_MODEL),
  };
}

/** Live voice list for a provider. ElevenLabs requires an authenticated account. */
export async function listProviderVoices(
  provider: NeuralVoiceProvider,
  apiKey?: string,
  userId?: string,
): Promise<NeuralVoice[]> {
  if (provider === 'openai') return openAiVoices();
  const key = apiKey ?? resolveApiKey(apiKeyName(provider), userId);
  if (!key) {
    throw new VoiceError('ElevenLabs is not configured. Add its API key in Settings → Voice.', 400, 'voice_not_configured');
  }
  let response: Response;
  try {
    response = await fetch(`${ELEVENLABS_BASE}/v1/voices`, {
      headers: { 'xi-api-key': key },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw new VoiceError(`Could not reach ElevenLabs: ${redact((error as Error).message)}.`, 502, 'voice_network');
  }
  if (!response.ok) {
    throw friendlyVoiceError(provider, response.status, await response.text().catch(() => ''));
  }
  const payload = (await response.json()) as {
    voices?: {
      voice_id?: string;
      name?: string;
      labels?: Record<string, string | undefined>;
    }[];
  };
  return (payload.voices ?? [])
    .filter((v): v is { voice_id: string; name?: string; labels?: Record<string, string | undefined> } =>
      Boolean(v.voice_id),
    )
    .map((v) => {
      const labels = v.labels ?? {};
      const parts = [labels.accent, labels.gender, labels.description, labels.age].filter(
        (p): p is string => Boolean(p),
      );
      return {
        id: v.voice_id,
        name: v.name || 'Unnamed voice',
        provider: 'elevenlabs' as const,
        description: parts.length ? parts.join(' · ') : 'Voice from your ElevenLabs library.',
      };
    });
}

/** Cheap authenticated check used when a key is saved. */
export async function testVoiceProvider(
  provider: NeuralVoiceProvider,
  apiKey: string,
): Promise<{ ok: boolean; message: string; latencyMs: number; voices?: NeuralVoice[] }> {
  const started = Date.now();
  try {
    if (provider === 'openai') {
      const response = await fetch(`${OPENAI_TTS_BASE}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        const error = friendlyVoiceError(provider, response.status, await response.text().catch(() => ''));
        return { ok: false, message: error.message, latencyMs: Date.now() - started };
      }
      return {
        ok: true,
        message: `OpenAI key accepted. Default voice: ${OPENAI_DEFAULT_VOICE} (${OPENAI_TTS_MODEL}).`,
        latencyMs: Date.now() - started,
        voices: openAiVoices(),
      };
    }
    const voices = await listProviderVoices(provider, apiKey);
    return {
      ok: true,
      message: `ElevenLabs connected — ${voices.length} voice(s) in this account.`,
      latencyMs: Date.now() - started,
      voices,
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof VoiceError ? error.message : `Connection failed: ${redact((error as Error).message)}`,
      latencyMs: Date.now() - started,
    };
  }
}

/**
 * Resolve which provider should speak for these preferences: the preferred
 * provider when configured, the other one if it is, otherwise none.
 */
export function resolveNeuralProvider(prefs: CollectPrefs, userId?: string): NeuralVoiceProvider | null {
  // Local and system engines never touch a paid provider, even when a legacy
  // key happens to be stored.
  if (prefs.voice.engine === 'browser' || prefs.voice.engine === 'local') return null;
  if (prefs.voice.engine === 'auto') return null;
  const preferred = prefs.voice.provider;
  const other: NeuralVoiceProvider = preferred === 'openai' ? 'elevenlabs' : 'openai';
  if (credentialInfo(apiKeyName(preferred), userId).configured) return preferred;
  if (credentialInfo(apiKeyName(other), userId).configured) return other;
  return null;
}

export function voiceStatus(userId?: string): VoiceStatus {
  const prefs = getPrefs(userId);
  const build = (provider: NeuralVoiceProvider): VoiceProviderState => {
    const info = credentialInfo(apiKeyName(provider), userId);
    return {
      provider,
      name: providerLabel(provider),
      configured: info.configured,
      detail: info.configured
        ? `Key ${info.source === 'environment' ? 'from the environment' : 'stored encrypted'} (${info.hint}).`
        : provider === 'openai'
          ? 'Add an OpenAI API key to use expressive neural speech. Groq does not provide text-to-speech.'
          : 'Add an ElevenLabs API key, then pick a voice from your library — the cinematic option.',
      voices: provider === 'openai' ? openAiVoices() : [],
    };
  };
  const activeProvider = resolveNeuralProvider(prefs, userId);
  return {
    activeEngine: activeProvider ? 'neural' : 'browser',
    activeProvider,
    providers: [build('elevenlabs'), build('openai')],
    local: LOCAL_VOICE_ENGINE,
    styles: ['calm', 'info', 'success', 'warning', 'urgent'],
  };
}

/** True when at least one neural provider has a key. */
export function neuralVoicesAvailable(userId?: string): boolean {
  return resolveNeuralProvider(getPrefs(userId), userId) !== null;
}
