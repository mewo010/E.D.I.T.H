import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'edith-mobile-'));
process.env.DATABASE_PATH = path.join(sandbox, 'test.db');
process.env.EDITH_DATA_DIR = path.join(sandbox, 'data');

const {
  approvePairing,
  auditEntries,
  authenticateDevice,
  completePairing,
  createPairing,
  currentPairing,
  denyPairing,
  listDevices,
  notify,
  notifications,
  revokeDevice,
  scanPairing,
} = await import('../server/mobile/auth.js');

const PHONE = { deviceName: 'Pixel 9', platform: 'android' as const, model: 'Pixel 9' };

test('a pairing offer is single use and needs desktop approval', () => {
  const offer = createPairing('http://192.168.1.50:3000', 'DESKTOP');
  assert.ok(offer.code.length >= 8);
  assert.ok(offer.qr.length > 20);

  // Wrong secret never matches, even with the right id.
  const wrong = scanPairing({ ...PHONE, pairId: offer.id, secret: 'x'.repeat(32) }, '192.168.1.60');
  assert.equal(wrong.ok, false);

  const scanned = scanPairing({ ...PHONE, pairId: offer.id, secret: offer.secret }, '192.168.1.60');
  assert.equal(scanned.ok, true);
  assert.equal(scanned.ok && scanned.status, 'scanned');

  // Scanning is not enough: without approval there is no token.
  const early = completePairing({ ...PHONE, pairId: offer.id, secret: offer.secret }, '192.168.1.60');
  assert.equal(early.ok, false);
  assert.equal(early.code, 'pairing_waiting_approval');
  assert.equal(early.token, undefined);

  approvePairing(offer.id);
  const completed = completePairing({ ...PHONE, pairId: offer.id, secret: offer.secret }, '192.168.1.60');
  assert.equal(completed.ok, true);
  assert.ok((completed.token ?? '').length >= 40);
  assert.equal(completed.device?.name, 'Pixel 9');

  // Replay of the same one-time offer fails.
  const replay = completePairing({ ...PHONE, pairId: offer.id, secret: offer.secret }, '192.168.1.60');
  assert.equal(replay.ok, false);
  assert.equal(replay.code, 'pairing_used');

  const device = authenticateDevice(completed.token);
  assert.ok(device);
  assert.equal(device?.name, 'Pixel 9');
  assert.equal(authenticateDevice('nope'), null);

  // Revocation takes effect immediately.
  assert.equal(revokeDevice(device!.id), true);
  assert.equal(authenticateDevice(completed.token), null);
  assert.ok(listDevices().some((entry) => entry.id === device!.id && entry.revokedAt));
});

test('the desktop can observe a completed pairing', () => {
  // Regression: the panel polls currentPairing() for the outcome. A consumed
  // offer used to be filtered out, so approval succeeded but the PC stayed on
  // "waiting for the phone to finish" forever.
  const offer = createPairing('http://192.168.1.50:3000', 'DESKTOP');
  assert.equal(currentPairing()?.id, offer.id);
  scanPairing({ ...PHONE, pairId: offer.id, secret: offer.secret }, '192.168.1.60');
  assert.equal(currentPairing()?.status, 'scanned');
  approvePairing(offer.id);
  assert.equal(currentPairing()?.status, 'approved');

  const completed = completePairing({ ...PHONE, pairId: offer.id, secret: offer.secret }, '192.168.1.60');
  assert.equal(completed.ok, true);

  const finished = currentPairing();
  assert.equal(finished?.id, offer.id);
  assert.equal(finished?.status, 'consumed');
  assert.ok(finished?.consumed_at);
});

test('the manual 8-character code works and can be refused', () => {
  const offer = createPairing('http://10.0.0.5:3000', 'DESKTOP');
  const scanned = scanPairing({ ...PHONE, code: offer.code.toLowerCase() }, '10.0.0.9');
  assert.equal(scanned.ok, true);
  assert.equal(scanned.ok && scanned.id, offer.id);

  denyPairing(offer.id);
  const refused = completePairing({ ...PHONE, code: offer.code }, '10.0.0.9');
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'pairing_denied');
});

test('a second phone cannot hijack a scan in progress', () => {
  const offer = createPairing('http://10.0.0.5:3000', 'DESKTOP');
  assert.equal(scanPairing({ ...PHONE, pairId: offer.id, secret: offer.secret }, '10.0.0.9').ok, true);
  const intruder = scanPairing(
    { deviceName: 'Some other phone', platform: 'android', pairId: offer.id, secret: offer.secret },
    '10.0.0.10',
  );
  assert.equal(intruder.ok, false);
  assert.equal(intruder.ok === false && intruder.code, 'pairing_in_progress');
});

test('notifications and the audit trail record security events', () => {
  notify('pairing', 'Test signal', 'body');
  const feed = notifications(10);
  assert.ok(feed.some((entry) => entry.title === 'Test signal'));
  const events = auditEntries(50).map((entry) => entry.event);
  assert.ok(events.includes('pairing.offer'));
  assert.ok(events.includes('device.revoked'));
});
