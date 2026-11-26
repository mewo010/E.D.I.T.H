import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'edith-voice-'));
process.env.DATABASE_PATH = path.join(sandbox, 'test.db');
process.env.EDITH_DATA_DIR = path.join(sandbox, 'data');

const { reduceActivation, shouldReleaseMicrophone, describeActivation, isActiveListening } = await import(
  '../shared/voice-state.js'
);
const { savePrefs } = await import('../server/settings.js');
const { saveKeywordModel, wakeStatus } = await import('../server/voice/wake.js');
const { default: settingsDefaults } = await import('../server/settings.js').then((module) => ({
  default: module.DEFAULT_PREFS,
}));

test('microphone off forces the disabled state regardless of events', () => {
  assert.equal(reduceActivation('idle', { type: 'wake' }, false), 'disabled');
  assert.equal(reduceActivation('listening', { type: 'transcript' }, false), 'disabled');
  assert.equal(reduceActivation('disabled', { type: 'enable' }, true), 'idle');
  assert.equal(reduceActivation('disabled', { type: 'enable' }, false), 'disabled');
});

test('the conversation lifecycle moves only in valid directions', () => {
  let state = reduceActivation('idle', { type: 'wake' }, true);
  assert.equal(state, 'wake');
  state = reduceActivation(state, { type: 'listen' }, true);
  assert.equal(state, 'listening');
  // A transcript cannot arrive before listening, and listening never jumps to speaking.
  assert.equal(reduceActivation(state, { type: 'reply' }, true), 'listening');
  state = reduceActivation(state, { type: 'transcript' }, true);
  assert.equal(state, 'processing');
  state = reduceActivation(state, { type: 'tool' }, true);
  assert.equal(state, 'executing');
  state = reduceActivation(state, { type: 'reply' }, true);
  assert.equal(state, 'speaking');
  state = reduceActivation(state, { type: 'speak-end' }, true);
  assert.equal(state, 'idle');
});

test('speech cannot be interrupted into listening while it is still playing', () => {
  assert.equal(reduceActivation('speaking', { type: 'listen' }, true), 'speaking');
  const interrupted = reduceActivation('speaking', { type: 'interrupt' }, true);
  assert.equal(interrupted, 'interrupted');
  // After an interruption the loop can start a new request or settle to idle.
  assert.equal(reduceActivation(interrupted, { type: 'listen' }, true), 'listening');
  assert.equal(reduceActivation(interrupted, { type: 'done' }, true), 'idle');
  assert.equal(reduceActivation('interrupted', { type: 'wake' }, true), 'wake');
});

test('errors surface and recover cleanly, and listening is released', () => {
  const failed = reduceActivation('processing', { type: 'error', message: 'boom' }, true);
  assert.equal(failed, 'error');
  assert.equal(shouldReleaseMicrophone(failed), true);
  const recovered = reduceActivation(failed, { type: 'recover' }, true);
  assert.equal(recovered, 'idle');
  assert.equal(shouldReleaseMicrophone(recovered), false);
  assert.equal(isActiveListening('listening'), true);
  assert.equal(isActiveListening('processing'), false);
});

test('status labels reflect the saved wake-word setting', () => {
  assert.equal(describeActivation('idle', { wakeEnabled: true }), 'wake word armed');
  assert.equal(describeActivation('idle', { wakeEnabled: false }), 'push to talk');
  assert.equal(describeActivation('disabled', { wakeEnabled: true }), 'mic muted');
});

test('wake status explains every missing prerequisite instead of pretending', () => {
  const prefs = settingsDefaults.voice;
  const withoutKey = wakeStatus(prefs, 'local-owner');
  assert.equal(withoutKey.provider, 'porcupine');
  assert.equal(withoutKey.wakeConfigured, false);
  assert.match(withoutKey.reason ?? '', /Picovoice access key/i);

  // A custom phrase needs a model even after a key exists.
  const customStatus = wakeStatus({ ...prefs, wakePhrase: 'hey edith' }, 'local-owner');
  assert.equal(customStatus.keywordKind, 'custom');
  assert.equal(customStatus.keywordFile, false);

  const builtIn = wakeStatus({ ...prefs, wakePhrase: 'computer' }, 'local-owner');
  assert.equal(builtIn.keywordKind, 'builtin');
});

test('custom keyword uploads are validated before being stored', () => {
  assert.throws(() => saveKeywordModel('local-owner', 'not base64 !!!'), /base64|Picovoice/i);
  assert.throws(() => saveKeywordModel('local-owner', Buffer.from('hello').toString('base64')), /Porcupine|keyword/i);
  // Nothing was written for the rejected uploads.
  const keywordDir = path.join(process.env.EDITH_DATA_DIR as string, 'desktop', 'keywords');
  assert.equal(fs.existsSync(keywordDir) ? fs.readdirSync(keywordDir).length : 0, 0);
});

test('voice activation defaults are private and off until enabled', () => {
  const prefs = settingsDefaults.voice;
  assert.equal(prefs.wakeEnabled, false);
  assert.equal(prefs.handsFree, false);
  assert.equal(prefs.microphoneEnabled, true);
  assert.equal(prefs.interruptOnSpeech, true);
  assert.equal(prefs.autoSubmitTranscript, true);
  assert.equal(prefs.wakePhrase, 'hey edith');
  assert.equal(prefs.pushToTalkShortcut, 'Control+Shift+Space');
  assert.equal(settingsDefaults.desktop.enabled, false);
  savePrefs({ voice: { wakeEnabled: false } });
});
