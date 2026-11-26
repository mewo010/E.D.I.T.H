import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'edith-desktop-'));
process.env.DATABASE_PATH = path.join(sandbox, 'test.db');
process.env.EDITH_DATA_DIR = path.join(sandbox, 'data');

const { savePrefs, getPrefs } = await import('../server/settings.js');
const { addApprovedRoot } = await import('../server/desktop/policy.js');
const { executeDesktopOp, desktopStatus, systemMetrics, matchApp } = await import('../server/desktop/ops.js');
const { getTool, needsConfirmation } = await import('../server/ai/tools.js');
const { resetBroker } = await import('../server/desktop/broker.js');

const workspace = path.join(sandbox, 'workspace');
fs.mkdirSync(workspace, { recursive: true });

const ctx = { userId: 'local-owner', source: 'panel' as const, confirmed: true };

function enable(extra: Record<string, unknown> = {}) {
  savePrefs({ desktop: { enabled: true, emergencyStopped: false, ...(extra as never) } });
}

enable();
addApprovedRoot(workspace);

test('PC control is disabled until the operator enables it', async () => {
  savePrefs({ desktop: { enabled: false } });
  const result = await executeDesktopOp(ctx, 'file.list', { path: workspace });
  assert.equal(result.ok, false);
  assert.match(result.summary, /disabled/i);
  enable();
});

test('file operations work inside an approved folder', async () => {
  const created = await executeDesktopOp(ctx, 'file.mkdir', { parent: workspace, name: 'Projects' });
  assert.equal(created.ok, true, created.summary);
  const folder = path.join(workspace, 'Projects');
  assert.ok(fs.statSync(folder).isDirectory());

  const written = await executeDesktopOp(ctx, 'file.write', {
    parent: folder,
    name: 'notes.txt',
    content: 'Hello from E.D.I.T.H.',
  });
  assert.equal(written.ok, true, written.summary);
  assert.equal(fs.readFileSync(path.join(folder, 'notes.txt'), 'utf8'), 'Hello from E.D.I.T.H.');

  const listed = await executeDesktopOp(ctx, 'file.list', { path: folder });
  assert.equal(listed.ok, true);
  assert.match(listed.summary, /1 item/);

  const info = await executeDesktopOp(ctx, 'file.info', { path: path.join(folder, 'notes.txt') });
  assert.equal(info.ok, true);
  assert.equal((info.data as { type: string }).type, 'file');

  const found = await executeDesktopOp(ctx, 'file.search', { path: workspace, query: 'notes' });
  assert.equal(found.ok, true);
  assert.equal((found.data as { results: unknown[] }).results.length, 1);
});

test('writing never overwrites silently and refuses non-text formats', async () => {
  const folder = path.join(workspace, 'Projects');
  const file = path.join(folder, 'notes.txt');
  const refused = await executeDesktopOp(ctx, 'file.write', { path: file, content: 'changed' });
  assert.equal(refused.ok, false);
  assert.match(refused.summary, /already exists/i);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Hello from E.D.I.T.H.');

  const forced = await executeDesktopOp(ctx, 'file.write', { path: file, content: 'changed', overwrite: true });
  assert.equal(forced.ok, true, forced.summary);
  assert.equal(fs.readFileSync(file, 'utf8'), 'changed');

  const exe = await executeDesktopOp(ctx, 'file.write', { parent: folder, name: 'payload.exe', content: 'MZ' });
  assert.equal(exe.ok, false);
  assert.match(exe.summary, /text files/i);
});

test('move and rename stay inside approved folders', async () => {
  const folder = path.join(workspace, 'Projects');
  const archive = path.join(workspace, 'archive');
  await executeDesktopOp(ctx, 'file.mkdir', { parent: workspace, name: 'archive' });

  const moved = await executeDesktopOp(ctx, 'file.move', {
    path: path.join(folder, 'notes.txt'),
    destination: archive,
  });
  assert.equal(moved.ok, true, moved.summary);
  assert.ok(fs.existsSync(path.join(archive, 'notes.txt')));

  // Moving onto an existing name requires an explicit overwrite.
  await executeDesktopOp(ctx, 'file.write', { parent: folder, name: 'notes.txt', content: 'second' });
  const collision = await executeDesktopOp(ctx, 'file.move', {
    path: path.join(folder, 'notes.txt'),
    destination: archive,
  });
  assert.equal(collision.ok, false);
  assert.match(collision.summary, /already exists/i);

  const renamed = await executeDesktopOp(ctx, 'file.rename', {
    path: path.join(archive, 'notes.txt'),
    name: 'journal.txt',
  });
  assert.equal(renamed.ok, true, renamed.summary);
  assert.ok(fs.existsSync(path.join(archive, 'journal.txt')));

  const escape = await executeDesktopOp(ctx, 'file.rename', {
    path: path.join(archive, 'journal.txt'),
    name: '../escape.txt',
  });
  assert.equal(escape.ok, false);
});

test('deletion needs an explicit confirm flag and never removes folders', async () => {
  const folder = path.join(workspace, 'Projects');
  await executeDesktopOp(ctx, 'file.write', { parent: folder, name: 'temp.txt', content: 'x' });
  const withoutConfirm = await executeDesktopOp(ctx, 'file.delete', { path: path.join(folder, 'temp.txt') });
  assert.equal(withoutConfirm.ok, false);
  assert.match(withoutConfirm.summary, /confirmation/i);

  const confirmed = await executeDesktopOp(ctx, 'file.delete', {
    path: path.join(folder, 'temp.txt'),
    confirm: true,
  });
  assert.equal(confirmed.ok, true, confirmed.summary);
  assert.equal(fs.existsSync(path.join(folder, 'temp.txt')), false);

  const directory = await executeDesktopOp(ctx, 'file.delete', { path: folder, confirm: true });
  assert.equal(directory.ok, false);
  assert.match(directory.summary, /Folders are never deleted/i);
});

test('path traversal and system locations are refused before touching the disk', async () => {
  const traversal = await executeDesktopOp(ctx, 'file.list', { path: `${workspace}/../..` });
  assert.equal(traversal.ok, false);
  const system = await executeDesktopOp(ctx, 'file.list', { path: process.platform === 'win32' ? 'C:\\Windows' : '/etc' });
  assert.equal(system.ok, false);
  assert.match(system.summary, /protected/i);
});

test('per-operation deny and approval requirements are enforced', async () => {
  savePrefs({ desktop: { permissions: { 'file.list': 'deny', 'file.write': 'ask' } } });
  const denied = await executeDesktopOp(ctx, 'file.list', { path: workspace });
  assert.equal(denied.ok, false);
  assert.match(denied.summary, /denied/i);

  const unconfirmed = await executeDesktopOp(
    { userId: 'local-owner', source: 'chat' },
    'file.write',
    { parent: workspace, name: 'gate.txt', content: 'x' },
  );
  assert.equal(unconfirmed.ok, false);
  assert.equal((unconfirmed.data as { error: string }).error, 'confirmation_required');

  savePrefs({ desktop: { permissions: {} } });
});

test('the emergency stop blocks every operation until cleared', async () => {
  savePrefs({ desktop: { emergencyStopped: true } });
  const blocked = await executeDesktopOp(ctx, 'file.list', { path: workspace });
  assert.equal(blocked.ok, false);
  assert.match(blocked.summary, /emergency stop/i);
  const status = desktopStatus('local-owner');
  assert.equal(status.emergencyStopped, true);
  savePrefs({ desktop: { emergencyStopped: false } });
});

test('argument validation rejects malformed payloads', async () => {
  const bad = await executeDesktopOp(ctx, 'file.rename', { path: workspace, name: '' });
  assert.equal(bad.ok, false);
  const unknown = await executeDesktopOp(ctx, 'file.explode', {});
  assert.equal(unknown.ok, false);
  assert.match(unknown.summary, /Unknown desktop operation/i);
});

test('system metrics come from the real machine', async () => {
  const metrics = await systemMetrics('local-owner');
  assert.ok(metrics.memory.totalMb > 0);
  assert.ok(metrics.cpu.cores > 0);
  assert.equal(typeof metrics.cpu.usagePercent, 'number');
  assert.equal(typeof metrics.uptimeSeconds, 'number');
  assert.ok(['Windows', 'Linux', 'Darwin'].some((name) => metrics.os.platform.includes(name)) || metrics.os.platform.length > 0);
});

test('host-only operations fail honestly without a desktop window', async () => {
  resetBroker();
  const result = await executeDesktopOp(ctx, 'window.list', {});
  assert.equal(result.ok, false);
  assert.match(result.summary, /desktop window|not connected|desktop app/i);
  const status = desktopStatus('local-owner');
  assert.equal(status.host.connected, false);
});

test('desktop tools are advertised with policy-driven confirmation', async () => {
  enable();
  const files = getTool('desktop_files');
  assert.ok(files);
  assert.equal(files?.available(ctx), true);
  assert.equal(needsConfirmation(files!, ctx, { action: 'list', path: workspace }), false);
  assert.equal(needsConfirmation(files!, ctx, { action: 'write', path: workspace }), true);

  const apps = getTool('desktop_apps');
  assert.ok(apps);
  // No native host in the test environment, so the tool must not be advertised.
  assert.equal(apps?.available(ctx), false);

  savePrefs({ desktop: { enabled: false } });
  assert.equal(getPrefs('local-owner').desktop.enabled, false);
  assert.equal(files?.available(ctx), false);
  enable();
});

test('application name matching prefers exact and word-boundary matches', () => {
  const apps = [
    { name: 'Visual Studio Code', target: 'C:\\start\\code.lnk', source: 'start-menu' as const },
    { name: 'Visual Studio Installer', target: 'C:\\start\\vs.lnk', source: 'start-menu' as const },
    { name: 'Chrome', target: 'C:\\start\\chrome.lnk', source: 'start-menu' as const },
  ];
  assert.equal(matchApp(apps, 'chrome')?.name, 'Chrome');
  assert.equal(matchApp(apps, 'visual studio code')?.name, 'Visual Studio Code');
  assert.equal(matchApp(apps, 'code')?.name, 'Visual Studio Code');
  assert.equal(matchApp(apps, 'steam'), null);
});
