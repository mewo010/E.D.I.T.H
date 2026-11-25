import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.DATABASE_PATH = path.join(os.tmpdir(), `edith-security-${process.pid}.db`);

const { seal, unseal, redact } = await import('../server/config.js');
const { looksLikeSecret } = await import('../server/settings.js');
const { cleanText, clampNumber } = await import('../server/security.js');

test('credentials round-trip through AES-256-GCM', () => {
  const secret = 'AIzaSyD-test-key-value-1234567890';
  const sealed = seal(secret);
  assert.notEqual(sealed.data, secret);
  assert.equal(unseal(sealed), secret);
});

test('tampered ciphertext fails authentication', () => {
  const sealed = seal('top-secret');
  const tampered = { ...sealed, data: Buffer.from('nope').toString('base64') };
  assert.throws(() => unseal(tampered));
});

test('redaction strips credentials from error text', () => {
  const raw = 'failed with key=AIzaSyD-abcdefghijklmnop and key=secret123';
  const safe = redact(raw);
  assert.ok(!safe.includes('AIzaSyD-abcdefghijklmnop'));
  assert.ok(!safe.includes('secret123'));
});

test('secret detection covers common credential shapes', () => {
  assert.equal(looksLikeSecret('here is my AIzaSyD-abcdefghijklmnopqrstuvwxyz'), true);
  assert.equal(looksLikeSecret('api_key: abc123'), true);
  assert.equal(looksLikeSecret('password=hunter2'), true);
  assert.equal(looksLikeSecret('I prefer concise answers'), false);
});

test('input helpers sanitise and clamp', () => {
  assert.equal(cleanText('hello\u0000world', 5), 'hello');
  assert.equal(clampNumber('5', 0, 10, 1), 5);
  assert.equal(clampNumber('99', 0, 10, 1), 10);
  assert.equal(clampNumber('abc', 0, 10, 1), 1);
});
