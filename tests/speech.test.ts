import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

import {
  browserStyleModulation,
  browserVoiceParams,
  clampSpeechPitch,
  clampSpeechRate,
  expandClockTime,
  expandIsoDate,
  localSpeechSpeed,
  normalizeForSpeech,
  pickBrowserVoice,
  splitForSpeech,
} from '../shared/speech.js';

// The provider module imports the encrypted settings store, which opens SQLite.
process.env.DATABASE_PATH = path.join(os.tmpdir(), `edith-voice-${process.pid}.db`);

const { buildProviderRequest, openAiSupportsSpeed, openAiVoices, resolveNeuralProvider, styleProfile, voiceStatus } = await import(
  '../server/voice/tts.js'
);
const { getPrefs, savePrefs } = await import('../server/settings.js');

test('speech normalisation strips Markdown and code blocks', () => {
  const input = [
    '## Status',
    'The **server** is `online` and the build passed.',
    '',
    '```ts',
    'const x = 1;',
    '```',
    'See [the docs](https://example.com/docs) for details.',
  ].join('\n');
  const spoken = normalizeForSpeech(input);
  assert.doesNotMatch(spoken, /[#*`]|```/);
  assert.match(spoken, /Code block omitted/);
  assert.match(spoken, /the docs/);
  assert.doesNotMatch(spoken, /https:\/\//);
});

test('speech normalisation expands dates, times, units and abbreviations', () => {
  assert.equal(expandIsoDate('2026-11-26'), '26 November 2026');
  assert.equal(expandIsoDate('2026-13-40'), '2026-13-40');
  assert.equal(expandClockTime('14:05'), '2:05 pm');
  assert.equal(expandClockTime('09:30'), '9:30 am');
  assert.equal(expandClockTime('00:15'), '12:15 am');

  const spoken = normalizeForSpeech(
    'Disk usage is 82% — e.g. builds, caches, etc. On 2026-11-26 at 14:05 it used 12 GB, about £45 and $60.',
  );
  assert.match(spoken, /82 percent/);
  assert.match(spoken, /for example/);
  assert.match(spoken, /et cetera/);
  assert.match(spoken, /26 November 2026/);
  assert.match(spoken, /2:05 pm/);
  assert.match(spoken, /12 gigabytes/);
  assert.match(spoken, /45 pounds/);
  assert.match(spoken, /60 dollars/);
});

test('speech normalisation reads file extensions and version strings', () => {
  const spoken = normalizeForSpeech('Open server/routes/chat.ts and check v2.1.4.');
  assert.match(spoken, /dot TS/);
  assert.match(spoken, /version 2\.1\.4/);
});

test('chunking splits long text and preserves every word', () => {
  const text = [
    'Systems are operational and all services are responding normally.',
    'Processor utilisation is fourteen percent with twelve gigabytes of memory in use.',
    'The build finished in nine seconds and the installer was written to the release folder.',
  ].join(' ');
  const chunks = splitForSpeech(text, 90);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 90));
  assert.equal(chunks.join(' ').replace(/\s+/g, ' '), text);
});

test('chunking keeps abbreviations with their sentence', () => {
  const chunks = splitForSpeech('Dr. Banner is in the lab. Mr. Stark is away.', 20);
  assert.ok(chunks.some((chunk) => chunk.includes('Dr. Banner')));
  assert.ok(chunks.some((chunk) => chunk.includes('Mr. Stark')));
});

test('empty input produces no speech', () => {
  assert.equal(normalizeForSpeech('   \n  '), '');
  assert.deepEqual(splitForSpeech('   '), []);
});

test('delivery styles modulate the browser fallback differently', () => {
  const calm = browserStyleModulation('calm');
  const urgent = browserStyleModulation('urgent');
  const warning = browserStyleModulation('warning');
  assert.ok(urgent.rate > calm.rate);
  assert.ok(warning.rate < calm.rate);
  assert.equal(browserStyleModulation('info').rate, 1);
});

test('browser voice selection prefers British English, then the saved voice', () => {
  const voices = [
    { name: 'Generic US', voiceURI: 'us', lang: 'en-US', localService: true },
    { name: 'Daniel', voiceURI: 'gb', lang: 'en-GB', localService: true },
  ];
  assert.equal(pickBrowserVoice(voices, null, 'en-US')?.name, 'Daniel');
  assert.equal(pickBrowserVoice(voices, 'us', 'en-US')?.name, 'Generic US');
  assert.equal(pickBrowserVoice(voices, null, 'fr-FR')?.name, undefined);
});

test('neural provider requests carry the style and voice settings', () => {
  const openai = buildProviderRequest({
    text: 'Good morning.',
    style: 'calm',
    provider: 'openai',
    voiceId: 'onyx',
    speed: 1.1,
  });
  assert.match(openai.url, /\/audio\/speech$/);
  const openAiBody = openai.body as { voice: string; speed: number; instructions?: string; input: string };
  assert.equal(openAiBody.voice, 'onyx');
  assert.equal(openAiBody.speed, 1.1);
  assert.equal(openAiBody.input, 'Good morning.');
  assert.match(String(openAiBody.instructions), /British/);

  const eleven = buildProviderRequest({
    text: 'Warning: disk almost full.',
    style: 'warning',
    provider: 'elevenlabs',
    voiceId: 'voice-123',
    speed: 1,
  });
  assert.match(eleven.url, /\/v1\/text-to-speech\/voice-123\?/);
  const elevenBody = eleven.body as {
    model_id: string;
    voice_settings: { stability: number; style: number; similarity_boost: number };
  };
  assert.ok(elevenBody.model_id.length > 0);
  assert.ok(elevenBody.voice_settings.stability > 0.6);
  assert.equal(typeof elevenBody.voice_settings.style, 'number');
});

test('unknown delivery styles fall back to calm instead of throwing', () => {
  assert.equal(styleProfile('nonsense').label, styleProfile('calm').label);
  assert.equal(styleProfile(undefined).label, styleProfile('calm').label);
});

test('voice status reports no neural provider until a key exists', () => {
  const status = voiceStatus();
  assert.equal(status.styles.length, 5);
  assert.equal(status.providers.length, 2);
  assert.ok(status.providers.every((p) => p.voices.length >= 0));
  assert.equal(status.activeEngine, 'browser');
  assert.equal(status.activeProvider, null);

  const prefs = getPrefs();
  assert.equal(resolveNeuralProvider(prefs), null);
  assert.ok(openAiVoices().some((v) => v.id === 'onyx'));
});

test('engine preference is persisted with the new voice fields', () => {
  savePrefs({
    voice: { engine: 'browser', provider: 'openai', style: 'warning', volume: 0.6, streamChunks: false },
  });
  const prefs = getPrefs();
  assert.equal(prefs.voice.engine, 'browser');
  assert.equal(prefs.voice.provider, 'openai');
  assert.equal(prefs.voice.style, 'warning');
  assert.equal(prefs.voice.volume, 0.6);
  assert.equal(prefs.voice.streamChunks, false);
  // A browser-only engine must never resolve to a neural provider.
  assert.equal(resolveNeuralProvider(prefs), null);
  savePrefs({ voice: { engine: 'auto', style: 'calm', volume: 1, streamChunks: true } });
});

test('speaking rate has one clamp and never multiplies twice', () => {
  // The operator's slider is the only speed control.
  assert.equal(clampSpeechRate(1), 1);
  assert.equal(clampSpeechRate(0.5), 0.6);
  assert.equal(clampSpeechRate(2), 1.5);
  assert.equal(clampSpeechRate(Number.NaN), 1);
  assert.equal(clampSpeechRate(undefined), 1);
  // A percentage saved by an older build must not become 100× speech.
  assert.equal(clampSpeechRate(100), 1);
  assert.equal(clampSpeechRate(120), 1.2);

  // Local speed: the operator's rate nudged a few percent by the style only.
  assert.equal(localSpeechSpeed(1, 'info'), 1);
  assert.ok(Math.abs(localSpeechSpeed(1, 'calm') - 0.97) < 0.001);
  assert.ok(Math.abs(localSpeechSpeed(1.25, 'calm') - 1.213) < 0.01);
  assert.equal(localSpeechSpeed(2, 'urgent'), 1.5);
  // Style speed alone can never produce a chipmunk rate.
  for (const style of ['calm', 'info', 'success', 'warning', 'urgent'] as const) {
    const speed = localSpeechSpeed(1.5, style);
    assert.ok(speed >= 0.6 && speed <= 1.5, `${style} produced ${speed}`);
  }
});

test('system voice pitch comes from the operator, never from the style', () => {
  for (const style of ['calm', 'info', 'success', 'warning', 'urgent'] as const) {
    assert.equal(browserStyleModulation(style).pitch, 1, `${style} must not shift timbre`);
    assert.equal(browserVoiceParams({ rate: 1, pitch: 0.85, volume: 1 }, style).pitch, 0.85);
  }
  assert.equal(clampSpeechPitch(0.2), 0.4);
  assert.equal(clampSpeechPitch(2), 1.6);
  assert.equal(clampSpeechPitch(Number.NaN), 1);
  assert.equal(browserVoiceParams({ rate: 1, pitch: 1, volume: 1 }, 'calm').rate, 0.97);
});

test('a provider that ignores speed is reported as not having applied it', () => {
  // Default gpt-4o-mini-tts ignores `speed`; the client must apply it itself.
  const request = buildProviderRequest({
    text: 'Status nominal.',
    style: 'calm',
    provider: 'openai',
    voiceId: 'onyx',
    speed: 1,
  });
  assert.ok(request.body);
  assert.equal(openAiSupportsSpeed('tts-1'), true);
  assert.equal(openAiSupportsSpeed('tts-1-hd'), true);
  assert.equal(openAiSupportsSpeed('gpt-4o-mini-tts'), false);
});
