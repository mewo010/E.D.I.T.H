/**
 * Voice routes: provider status, voice catalogue and speech synthesis.
 *
 * The client posts one chunk of text and receives MP3 bytes. Replies are split
 * client-side so playback can start before the whole answer exists, which is
 * what makes interruption and low latency possible with any provider.
 */
import { Router } from 'express';
import { z } from 'zod';
import { activity } from '../security.js';
import {
  VoiceError,
  listProviderVoices,
  resolveNeuralProvider,
  speakBodySchema,
  synthesizeSpeech,
  voiceStatus,
} from '../voice/tts.js';
import { getPrefs } from '../settings.js';
import {
  keywordFileExists,
  readKeywordModel,
  removeKeywordModel,
  saveKeywordModel,
  wakeAccessKey,
  wakeStatus,
} from '../voice/wake.js';

export const voiceRouter = Router();

const providerSchema = z.enum(['openai', 'elevenlabs']);

voiceRouter.get('/voice/status', (req, res) => {
  res.json(voiceStatus(req.userId as string));
});

voiceRouter.get('/voice/voices', async (req, res) => {
  const parsed = providerSchema.safeParse(req.query.provider);
  if (!parsed.success) {
    res.status(400).json({ error: 'provider must be "openai" or "elevenlabs".' });
    return;
  }
  try {
    const voices = await listProviderVoices(parsed.data, undefined, req.userId as string);
    res.json({ provider: parsed.data, voices });
  } catch (error) {
    const known = error instanceof VoiceError;
    res.status(known ? error.status : 500).json({
      error: known ? error.message : 'Could not load voices.',
      code: known ? error.code : 'voice_error',
    });
  }
});

/**
 * Wake-word engine configuration. Detection runs locally in the desktop
 * webview (Porcupine WASM); this returns the public client access key and the
 * optional custom keyword model so the browser can start it. No audio is ever
 * uploaded for wake detection.
 */
voiceRouter.get('/voice/wake', (req, res) => {
  const userId = req.userId as string;
  const prefs = getPrefs(userId);
  const status = wakeStatus(prefs.voice, userId);
  const model = status.keywordFile ? readKeywordModel(userId) : null;
  res.json({
    ...status,
    accessKey: status.wakeConfigured ? wakeAccessKey(userId) : null,
    keywordBase64: model ? model.toString('base64') : null,
    phrase: prefs.voice.wakePhrase,
    sensitivity: prefs.voice.wakeSensitivity,
    enabled: prefs.voice.wakeEnabled,
  });
});

voiceRouter.post('/voice/wake/keyword', (req, res) => {
  const schema = z.object({ file: z.string().min(4).max(800_000) });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Upload a Porcupine .ppn keyword model.' });
    return;
  }
  try {
    const saved = saveKeywordModel(req.userId as string, parsed.data.file);
    activity('voice', 'Stored a custom wake-word model');
    res.json({ ok: true, ...saved });
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  }
});

voiceRouter.delete('/voice/wake/keyword', (req, res) => {
  removeKeywordModel(req.userId as string);
  res.json({ ok: true, removed: true });
});

voiceRouter.get('/voice/wake/state', (req, res) => {
  const userId = req.userId as string;
  res.json({ ...wakeStatus(getPrefs(userId).voice, userId), keywordFile: keywordFileExists(userId) });
});

voiceRouter.post('/voice/speech', async (req, res) => {
  const parsed = speakBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid speech request.',
      code: 'voice_invalid_request',
    });
    return;
  }

  const userId = req.userId as string;
  const prefs = getPrefs(userId);
  const provider = parsed.data.provider ?? resolveNeuralProvider(prefs, userId);
  if (!provider) {
    res.status(400).json({
      error: 'No neural voice provider is configured. Add an OpenAI or ElevenLabs key in Settings → Voice.',
      code: 'voice_not_configured',
    });
    return;
  }

  try {
    const result = await synthesizeSpeech(
      {
        text: parsed.data.text,
        style: parsed.data.style ?? prefs.voice.style,
        provider,
        voiceId: parsed.data.voiceId ?? prefs.voice.neuralVoiceId,
        speed: parsed.data.speed ?? prefs.voice.rate,
      },
      userId,
    );
    activity('voice', `Spoken ${parsed.data.text.length} characters via ${result.provider}`);
    res.setHeader('Content-Type', result.mime);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Voice-Provider', result.provider);
    res.setHeader('X-Voice-Id', result.voiceId);
    res.setHeader('X-Voice-Model', result.model);
    res.setHeader('X-Voice-Speed-Applied', result.speedApplied ? '1' : '0');
    res.setHeader('Content-Length', String(result.audio.length));
    res.end(result.audio);
  } catch (error) {
    const known = error instanceof VoiceError;
    if (!known) console.warn('[voice] synthesis failed:', (error as Error).message);
    res.status(known ? error.status : 500).json({
      error: known ? error.message : 'Speech synthesis failed.',
      code: known ? error.code : 'voice_error',
    });
  }
});
