import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeForSpeech, planSpeech, splitForSpeech, expandPaths, expandOrdinals, expandTechnical } from '../shared/speech.js';
import { buildMagicPacket, guessBroadcast, isValidBroadcast, parseMac } from '../shared/wol.js';
import {
  DEFAULT_QUICK_ACTIONS,
  QUICK_ACTIONS,
  classifyConnection,
  connectionLabel,
  isTailscaleAddress,
  maskMac,
  quickActionById,
} from '../shared/mobile.js';

test('technical acronyms are spelled as letters, not misread as words', () => {
  const spoken = normalizeForSpeech('The CPU is at 18% and the API is up. JSON is fine.');
  assert.match(spoken, /C P U/);
  assert.match(spoken, /A P I/);
  assert.match(spoken, /J S O N/);
  assert.match(spoken, /18 percent/);
});

test('paths, ordinals and file extensions are read sensibly', () => {
  assert.match(expandPaths('C:\\Users\\operator\\app.ts'), /C colon Users slash operator/);
  assert.match(expandPaths('open src/main.tsx now'), /src slash main\.tsx/);
  assert.equal(expandOrdinals('the 1st and 22nd'), 'the first and 22nd');
  assert.match(expandTechnical('SSH over VPN'), /S S H/);
  assert.match(normalizeForSpeech('Open src/main.tsx now'), /main dot TSX/);
});

test('Markdown, code fences and URLs are never read aloud literally', () => {
  const spoken = normalizeForSpeech(
    '## Title\n\n```ts\nconst secret = 1;\n```\n\nSee [the docs](https://example.com/a/b) for **details**.',
  );
  assert.doesNotMatch(spoken, /```|const secret|https?:|\*\*/);
  assert.match(spoken, /Code block omitted/);
});

test('speech plan keeps sentence pauses and ends with silence', () => {
  const plan = planSpeech('Good evening. All systems are nominal. The processor is idle.', {
    style: 'calm',
    pauseMs: 200,
  });
  assert.equal(plan.length, 3);
  assert.ok(plan[0].pauseAfterMs > 0);
  assert.equal(plan[plan.length - 1].pauseAfterMs, 0);
  assert.ok(plan.every((segment) => segment.speed > 0.9 && segment.speed < 1.1));
});

test('styles change pace and pauses without changing the voice', () => {
  const calm = planSpeech('One. Two.', { style: 'calm', pauseMs: 200 });
  const urgent = planSpeech('One. Two.', { style: 'urgent', pauseMs: 200 });
  const warning = planSpeech('One. Two.', { style: 'warning', pauseMs: 200 });
  assert.ok(urgent[0].speed > calm[0].speed);
  assert.ok(warning[0].pauseAfterMs > calm[0].pauseAfterMs);
});

test('plans respect streaming=false and empty input', () => {
  assert.deepEqual(planSpeech('   '), []);
  const single = planSpeech('A long reply. With two sentences.', { streaming: false });
  assert.equal(single.length, 1);
  const words = 'word '.repeat(120);
  const pieces = splitForSpeech(words, 300);
  assert.ok(pieces.length >= 2);
  assert.ok(pieces.every((piece) => piece.length <= 300));
});

test('MAC parsing and magic packets are byte-exact', () => {
  assert.equal(parseMac('aa:bb:cc:dd:ee:ff'), 'AABBCCDDEEFF');
  assert.equal(parseMac('aa-bb-cc-dd-ee-ff'), 'AABBCCDDEEFF');
  assert.equal(parseMac('nope'), null);
  const packet = buildMagicPacket('AA:BB:CC:DD:EE:FF');
  assert.equal(packet.length, 102);
  assert.deepEqual([...packet.slice(0, 6)], [255, 255, 255, 255, 255, 255]);
  assert.deepEqual([...packet.slice(6, 12)], [0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]);
  assert.deepEqual([...packet.slice(96, 102)], [0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]);
  assert.throws(() => buildMagicPacket('not-a-mac'));
  assert.equal(guessBroadcast('192.168.1.24'), '192.168.1.255');
  assert.equal(isValidBroadcast('192.168.1.255'), true);
  assert.equal(isValidBroadcast('999.1.1.1'), false);
});

test('connection classification distinguishes home, VPN and localhost', () => {
  assert.equal(classifyConnection('127.0.0.1'), 'loopback');
  assert.equal(classifyConnection('::1'), 'loopback');
  assert.equal(classifyConnection('192.168.1.42'), 'local');
  assert.equal(classifyConnection('10.0.0.5'), 'local');
  assert.equal(classifyConnection('100.101.102.103'), 'remote');
  assert.equal(classifyConnection('fd7a:115c:a1e0::1'), 'remote');
  assert.equal(classifyConnection('203.0.113.9'), 'remote');
  assert.equal(classifyConnection(undefined), 'offline');
  assert.equal(isTailscaleAddress('100.64.0.1'), true);
  assert.equal(isTailscaleAddress('100.128.0.1'), false);
  assert.equal(connectionLabel('local'), 'Home Wi-Fi');
});

test('MAC masking and quick-action catalogue stay consistent', () => {
  assert.equal(maskMac('AA:BB:CC:DD:EE:FF'), 'AA:BB:••:••:••:FF');
  assert.equal(maskMac('bad'), null);
  assert.deepEqual(DEFAULT_QUICK_ACTIONS, QUICK_ACTIONS.map((action) => action.id));
  assert.equal(quickActionById('wake')?.kind, 'wake');
  assert.equal(quickActionById('stop')?.dangerous, true);
  // Every desktop action maps to an operation the server registry knows.
  for (const action of QUICK_ACTIONS) {
    if (action.kind === 'desktop') assert.match(action.op ?? '', /^[a-z]+\.[a-z-]+$/);
  }
});
