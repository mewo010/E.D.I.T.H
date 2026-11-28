/** Status, settings, credentials, sessions, tools and web search. */
import { Router } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import * as repo from '../repo.js';
import { db, LOCAL_USER_ID } from '../db.js';
import type { PrefsPatch } from '../settings.js';
import {
  credentialInfo,
  deleteCredential,
  getAiStatus,
  getPrefs,
  recordAiError,
  recordAiSuccess,
  resolveApiKey,
  savePrefs,
  setCredential,
} from '../settings.js';
import { listGroqModels, testGroqConnection } from '../ai/groq.js';
import { activeSearchProvider, webSearch } from '../ai/websearch.js';
import { testVoiceProvider, voiceStatus } from '../voice/tts.js';
import { wakeStatus } from '../voice/wake.js';
import { desktopStatus } from '../desktop/ops.js';
import { executeTool, toolCatalogue } from '../ai/tools.js';
import { activity, listSessions } from '../security.js';
import { APP_VERSION, DEFAULT_MODEL, GROQ_MODELS, IS_PROD } from '../config.js';
import type { IntegrationState, SystemStatus } from '../../shared/types.js';

export const systemRouter = Router();

const PROVIDERS = {
  groq: 'groq_api_key',
  tavily: 'tavily_api_key',
  brave: 'brave_search_api_key',
  openai_tts: 'openai_tts_api_key',
  elevenlabs: 'elevenlabs_api_key',
  picovoice: 'picovoice_api_key',
} as const;
type Provider = keyof typeof PROVIDERS;

function integrationRow(provider: string) {
  return db
    .prepare<[string, string], { status: string; detail: string; last_checked_at: string | null }>(
      'SELECT status, detail, last_checked_at FROM integration_connections WHERE user_id = ? AND provider = ?',
    )
    .get(LOCAL_USER_ID, provider);
}

export function recordIntegration(
  provider: string,
  status: IntegrationState['status'],
  detail: string,
): void {
  const existing = integrationRow(provider);
  const now = new Date().toISOString();
  if (existing) {
    db.prepare(
      'UPDATE integration_connections SET status = ?, detail = ?, last_checked_at = ?, connected_at = COALESCE(connected_at, ?) WHERE user_id = ? AND provider = ?',
    ).run(status, detail.slice(0, 300), now, status === 'connected' ? now : null, LOCAL_USER_ID, provider);
  } else {
    db.prepare(
      'INSERT INTO integration_connections (id, user_id, provider, status, detail, connected_at, last_checked_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      crypto.randomUUID(),
      LOCAL_USER_ID,
      provider,
      status,
      detail.slice(0, 300),
      status === 'connected' ? now : null,
      now,
    );
  }
}

function integrations(): IntegrationState[] {
  const searchProvider = activeSearchProvider();
  const build = (
    provider: Provider,
    name: string,
    description: string,
    extraCheck?: { ok: boolean; detail: string },
  ): IntegrationState => {
    const info = credentialInfo(PROVIDERS[provider]);
    const row = integrationRow(provider);
    const configured = info.configured;
    let status: IntegrationState['status'] = configured ? 'connected' : 'not_configured';
    let detail = configured
      ? `${description} • key ${info.source === 'environment' ? 'from environment' : 'stored encrypted'} (${info.hint})`
      : `Not configured. ${description}`;
    if (provider === 'tavily' && configured && searchProvider !== 'tavily') {
      detail = 'Configured, but Brave is the active provider.';
    }
    if (extraCheck) {
      status = extraCheck.ok ? 'connected' : 'error';
      detail = extraCheck.detail;
    } else if (row?.status === 'error' && configured) {
      status = 'error';
      detail = row.detail || detail;
    }
    return {
      provider,
      name,
      configured,
      status,
      detail,
      lastCheckedAt: row?.last_checked_at ?? getAiStatus().lastSuccessAt,
    };
  };
  return [
    build('groq', 'Groq', 'Primary intelligence engine.'),
    build('tavily', 'Tavily Search', 'Live web research provider.'),
    build('brave', 'Brave Search', 'Live web research provider (fallback).'),
    build('elevenlabs', 'ElevenLabs', 'Cinematic neural voice provider.'),
    build('openai_tts', 'OpenAI Speech', 'Expressive neural voice provider.'),
    build('picovoice', 'Picovoice', 'Local wake-word detection (Porcupine, on-device).'),
  ];
}

systemRouter.get('/status', (req, res) => {
  const userId = req.userId as string;
  const status: SystemStatus = {
    server: {
      ok: true,
      uptimeSeconds: Math.round(process.uptime()),
      version: APP_VERSION,
      database: 'sqlite (local)',
    },
    ai: getAiStatus(userId),
    desktop: desktopStatus(userId),
    counts: repo.globalCounts(userId),
    tools: toolCatalogue({ userId }),
    integrations: integrations(),
    activity: repo.recentActivity(userId, 10),
    serverTime: new Date().toISOString(),
  };
  res.json(status);
});

// ── Settings ─────────────────────────────────────────────────────────────

const generalSchema = z.object({
  assistantName: z.string().min(1).max(40),
  userName: z.string().max(60),
  theme: z.enum(['dark', 'midnight']),
  reducedMotion: z.boolean(),
  startupPage: z.enum(['dashboard', 'chat']),
  language: z.string().max(10),
  onboarded: z.boolean(),
});
const aiSchema = z.object({
  model: z.string().min(1).max(120),
  temperature: z.number().min(0).max(2),
  maxOutputTokens: z.number().int().min(128).max(8192),
  topP: z.number().min(0).max(1),
  systemPersona: z.string().min(1).max(1200),
  enableTools: z.boolean(),
});
const voiceSchema = z.object({
  autoSpeak: z.boolean(),
  rate: z.number().min(0.5).max(2),
  pitch: z.number().min(0).max(2),
  volume: z.number().min(0).max(1),
  voiceURI: z.string().max(300).nullable(),
  language: z.string().max(20),
  // 'local' and the fields below were missing here, so choosing the on-device
  // neural voice was rejected (400) and its voice/pause settings were dropped.
  engine: z.enum(['auto', 'local', 'neural', 'browser']),
  provider: z.enum(['openai', 'elevenlabs']),
  neuralVoiceId: z.string().max(160).nullable(),
  localVoice: z.string().min(1).max(40),
  localModel: z.string().max(160),
  localInstalled: z.boolean(),
  pauseMs: z.number().int().min(0).max(1000),
  style: z.enum(['calm', 'info', 'success', 'warning', 'urgent']),
  streamChunks: z.boolean(),
  wakeEnabled: z.boolean(),
  wakePhrase: z.string().min(2).max(60),
  wakeSensitivity: z.number().min(0).max(1),
  pushToTalkShortcut: z.string().min(3).max(60),
  handsFree: z.boolean(),
  autoSubmitTranscript: z.boolean(),
  interruptOnSpeech: z.boolean(),
  microphoneEnabled: z.boolean(),
  microphoneDeviceId: z.string().max(200).nullable(),
});
const desktopSchema = z.object({
  enabled: z.boolean(),
  emergencyStopped: z.boolean(),
  permissions: z.record(z.enum(['allow', 'ask', 'deny'])),
  extraRoots: z.array(z.string().max(400)).max(20),
  workspace: z.object({
    apps: z.array(z.string().max(120)).max(12),
    folders: z.array(z.string().max(400)).max(12),
    urls: z.array(z.string().max(400)).max(12),
  }),
  clipboardHistoryEnabled: z.boolean(),
});
const memorySchema = z.object({
  autoRetrieve: z.boolean(),
  includeInPrompt: z.boolean(),
  maxInjected: z.number().int().min(0).max(40),
});

systemRouter.get('/settings', (req, res) => {
  const userId = req.userId as string;
  res.json({
    prefs: getPrefs(userId),
    ai: getAiStatus(userId),
    credentials: {
      groq: credentialInfo(PROVIDERS.groq, userId),
      tavily: credentialInfo(PROVIDERS.tavily, userId),
      brave: credentialInfo(PROVIDERS.brave, userId),
      openai_tts: credentialInfo(PROVIDERS.openai_tts, userId),
      elevenlabs: credentialInfo(PROVIDERS.elevenlabs, userId),
    },
    voice: voiceStatus(userId),
    voiceActivation: wakeStatus(getPrefs(userId).voice, userId),
    searchProvider: activeSearchProvider(),
    models: [...GROQ_MODELS],
    defaultModel: DEFAULT_MODEL,
    environment: { production: IS_PROD, version: APP_VERSION },
  });
});

systemRouter.put('/settings', (req, res) => {
  const schema = z.object({
    general: generalSchema.partial().optional(),
    ai: aiSchema.partial().optional(),
    voice: voiceSchema.partial().optional(),
    memory: memorySchema.partial().optional(),
    desktop: desktopSchema.partial().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid settings.', issues: parsed.error.issues });
    return;
  }
  const prefs = savePrefs(parsed.data as PrefsPatch, req.userId as string);
  res.json({ prefs });
});

systemRouter.post('/settings/credentials', async (req, res) => {
  const schema = z.object({
    provider: z.enum(['groq', 'tavily', 'brave', 'openai_tts', 'elevenlabs', 'picovoice']),
    key: z.string().min(8).max(500),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid API key (8–500 characters).' });
    return;
  }
  const key = parsed.data.key.trim();
  if (/\s/.test(key)) {
    res.status(400).json({ error: 'API keys cannot contain whitespace.' });
    return;
  }
  setCredential(PROVIDERS[parsed.data.provider], key, req.userId as string);
  activity('security', `Stored ${parsed.data.provider} credential (encrypted)`);

  if (parsed.data.provider === 'groq') {
    const prefs = getPrefs();
    const test = await testGroqConnection(key, prefs.ai.model);
    if (test.ok) {
      recordAiSuccess();
      recordIntegration('groq', 'connected', test.message);
    } else {
      recordAiError(test.message);
      recordIntegration('groq', 'error', test.message);
    }
    res.json({ ok: true, saved: true, test });
    return;
  }
  if (parsed.data.provider === 'openai_tts' || parsed.data.provider === 'elevenlabs') {
    const voiceProvider = parsed.data.provider === 'openai_tts' ? 'openai' : 'elevenlabs';
    const test = await testVoiceProvider(voiceProvider, key);
    recordIntegration(
      parsed.data.provider,
      test.ok ? 'connected' : 'error',
      test.message,
    );
    res.json({ ok: true, saved: true, test });
    return;
  }
  recordIntegration(parsed.data.provider, 'connected', 'Key stored. Live search available.');
  res.json({ ok: true, saved: true });
});

systemRouter.delete('/settings/credentials/:provider', (req, res) => {
  const provider = req.params.provider as Provider;
  if (!(provider in PROVIDERS)) {
    res.status(400).json({ error: 'Unknown provider.' });
    return;
  }
  deleteCredential(PROVIDERS[provider], req.userId as string);
  db.prepare('DELETE FROM integration_connections WHERE user_id = ? AND provider = ?').run(LOCAL_USER_ID, provider);
  activity('security', `Removed ${provider} credential`);
  res.json({ ok: true });
});

systemRouter.post('/settings/test-connection', async (req, res) => {
  const key = resolveApiKey('groq_api_key', req.userId as string);
  if (!key) {
    res.status(400).json({ error: 'No Groq API key configured.', code: 'ai_not_configured' });
    return;
  }
  const prefs = getPrefs(req.userId as string);
  const test = await testGroqConnection(key, prefs.ai.model);
  if (test.ok) {
    recordAiSuccess(req.userId as string);
    recordIntegration('groq', 'connected', test.message);
  } else {
    recordAiError(test.message, req.userId as string);
    recordIntegration('groq', 'error', test.message);
  }
  res.json({ ...test, model: prefs.ai.model, checkedAt: new Date().toISOString() });
});

systemRouter.get('/settings/models', async (req, res) => {
  const key = resolveApiKey('groq_api_key', req.userId as string);
  if (!key) {
    res.status(400).json({ error: 'No Groq API key configured.' });
    return;
  }
  try {
    const models = await listGroqModels(key);
    res.json({ models });
  } catch (error) {
    res.status(502).json({ error: (error as Error).message });
  }
});

// ── Sessions ─────────────────────────────────────────────────────────────

systemRouter.get('/sessions', (req, res) => {
  res.json({ sessions: listSessions(req.sessionId) });
});

systemRouter.delete('/sessions/:id', (req, res) => {
  if (req.params.id === req.sessionId) {
    res.status(400).json({ error: 'Cannot revoke the session you are currently using.' });
    return;
  }
  const result = db
    .prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?')
    .run(req.params.id, LOCAL_USER_ID);
  if (!result.changes) {
    res.status(404).json({ error: 'Session not found.' });
    return;
  }
  activity('security', 'Revoked a session');
  res.json({ ok: true });
});

// ── Tools / activity / web ───────────────────────────────────────────────

systemRouter.get('/tools', (req, res) => {
  res.json({ tools: toolCatalogue({ userId: req.userId as string }) });
});

systemRouter.post('/tools/run', async (req, res) => {
  const schema = z.object({ tool: z.enum(['calculator', 'current_datetime', 'app_status']), args: z.record(z.unknown()) });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Only calculator, current_datetime and app_status can be run directly.' });
    return;
  }
  const result = await executeTool(parsed.data.tool, parsed.data.args, { userId: req.userId as string });
  res.status(result.ok ? 200 : 400).json(result);
});

systemRouter.get('/activity', (req, res) => {
  res.json({ activity: repo.recentActivity(req.userId as string, 40) });
});

systemRouter.get('/web/search', async (req, res) => {
  const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (query.length < 2) {
    res.status(400).json({ error: 'Search query is too short.' });
    return;
  }
  if (!activeSearchProvider()) {
    res.status(503).json({
      error: 'Live web research is unavailable: no search provider is configured. Add a Tavily or Brave key in Settings → Integrations.',
      code: 'search_not_configured',
    });
    return;
  }
  try {
    const results = await webSearch(query.slice(0, 400), 6);
    activity('research', `Web search: ${query.slice(0, 80)}`);
    res.json({ results, provider: activeSearchProvider() });
  } catch (error) {
    res.status(502).json({ error: (error as Error).message });
  }
});
