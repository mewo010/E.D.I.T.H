import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILT_IN_WAKE_KEYWORDS,
  checkFileName,
  checkPath,
  decidePermission,
  defaultPermissions,
  effectivePermissions,
  matchesShortcut,
  normalizeWakePhrase,
  parseShortcut,
  wakeKeywordKind,
} from '../shared/desktop.js';

const HOME = 'C:\\Users\\operator';
const ROOTS = ['C:\\Users\\operator\\Desktop', 'C:\\Users\\operator\\Documents', 'C:\\Users\\operator\\Projects'];

function check(raw: string, roots = ROOTS) {
  return checkPath(raw, { roots, home: HOME, vars: { USERPROFILE: HOME, APPDATA: `${HOME}\\AppData\\Roaming` } });
}

test('approved Windows paths are accepted and normalised', () => {
  const result = check('C:\\Users\\operator\\Desktop\\Projects\\site');
  assert.equal(result.ok, true);
  const expanded = check('%USERPROFILE%\\Documents\\notes.md');
  assert.equal(expanded.ok, true);
  assert.match((expanded as { path: string }).path, /Documents/);
  const tilde = check('~/Desktop/file.txt');
  assert.equal(tilde.ok, true);
});

test('parent traversal, relative and device paths are rejected', () => {
  assert.equal(check('C:\\Users\\operator\\Desktop\\..\\..\\Windows\\System32').ok, false);
  assert.equal(check('Desktop\\notes.txt').ok, false);
  assert.equal(check('\\\\?\\C:\\Users\\operator\\Desktop\\a').ok, false);
  assert.equal(check('\\\\server\\share\\file').ok, false);
  assert.equal(check('C:\\Users\\operator\\Desktop\\bad\u0007name').ok, false);
});

test('protected system directories are always refused', () => {
  const windows = check('C:\\Windows\\System32\\drivers', ['C:\\']);
  assert.equal(windows.ok, false);
  assert.match((windows as { reason: string }).reason, /protected/i);
  const programFiles = check('C:\\Program Files\\App\\app.exe', ['C:\\']);
  assert.equal(programFiles.ok, false);
});

test('credential stores are blocked even inside an approved root', () => {
  const ssh = check('C:\\Users\\operator\\.ssh\\id_rsa', [HOME]);
  assert.equal(ssh.ok, false);
  const browser = check('C:\\Users\\operator\\AppData\\Roaming\\Chrome\\Login Data', [HOME]);
  assert.equal(browser.ok, false);
});

test('paths outside the approved roots are refused', () => {
  const outside = check('C:\\Users\\operator\\Music\\track.mp3');
  assert.equal(outside.ok, false);
  assert.match((outside as { reason: string }).reason, /approved folders/i);
  // A sibling folder that merely shares a prefix must not pass.
  const sibling = check('C:\\Users\\operator\\DesktopSneaky\\x', ['C:\\Users\\operator\\Desktop']);
  assert.equal(sibling.ok, false);
});

test('POSIX policy mirrors the same rules for the development machine', () => {
  const options = { roots: ['/home/operator/Projects'], home: '/home/operator', platform: 'posix' as const };
  assert.equal(checkPath('/home/operator/Projects/readme.md', options).ok, true);
  assert.equal(checkPath('/home/operator/Projects/../secrets', options).ok, false);
  assert.equal(checkPath('/etc/passwd', options).ok, false);
  assert.equal(checkPath('/home/operator/other/file', options).ok, false);
});

test('file names are validated against Windows rules', () => {
  assert.equal(checkFileName('notes.txt').ok, true);
  assert.equal(checkFileName('').ok, false);
  assert.equal(checkFileName('..').ok, false);
  assert.equal(checkFileName('bad/name.txt').ok, false);
  assert.equal(checkFileName('trailing.').ok, false);
  assert.equal(checkFileName('CON').ok, false);
  assert.equal(checkFileName('lpt9.log').ok, false);
  assert.equal(checkFileName('.ssh').ok, false);
});

test('permission defaults are least-privilege and overrides are merged safely', () => {
  const defaults = defaultPermissions();
  assert.equal(defaults['file.list'], 'allow');
  assert.equal(defaults['file.write'], 'ask');
  assert.equal(defaults['file.delete'], 'ask');
  assert.equal(defaults['clipboard.read'], 'ask');
  const merged = effectivePermissions({ 'file.write': 'deny', 'not.a.real.op': 'allow' } as never);
  assert.equal(merged['file.write'], 'deny');
  assert.equal(merged['file.list'], 'allow');
  assert.equal('not.a.real.op' in merged, false);
});

test('permission decisions honour the master switch, emergency stop and per-op level', () => {
  const permissions = defaultPermissions();
  const base = { enabled: true, emergencyStopped: false, permissions };
  assert.equal(decidePermission('file.list', base).allowed, true);
  assert.equal(decidePermission('file.write', base).requiresConfirmation, true);
  assert.equal(decidePermission('file.write', { ...base, enabled: false }).allowed, false);
  assert.equal(decidePermission('file.list', { ...base, emergencyStopped: true }).allowed, false);
  assert.equal(
    decidePermission('file.list', { ...base, permissions: { ...permissions, 'file.list': 'deny' } }).allowed,
    false,
  );
  assert.equal(decidePermission('nope', base).allowed, false);
});

test('push-to-talk shortcuts parse and match real key events', () => {
  const parsed = parseShortcut('Control+Shift+Space');
  assert.deepEqual(parsed, { ctrl: true, alt: false, shift: true, meta: false, key: 'space' });
  const press = { key: ' ', ctrlKey: true, altKey: false, shiftKey: true, metaKey: false };
  assert.equal(matchesShortcut(press, 'Control+Shift+Space'), true);
  assert.equal(matchesShortcut({ ...press, ctrlKey: false }, 'Control+Shift+Space'), false);
  assert.equal(matchesShortcut({ key: 'k', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false }, 'Ctrl+K'), true);
  assert.equal(parseShortcut(''), null);
  assert.equal(parseShortcut('Control'), null);
});

test('wake phrases are classified against the built-in keyword list', () => {
  assert.equal(normalizeWakePhrase('  Hey   E.D.I.T.H. '), 'hey edith');
  assert.equal(wakeKeywordKind('Computer'), 'builtin');
  assert.equal(wakeKeywordKind('hey edith'), 'custom');
  assert.ok(BUILT_IN_WAKE_KEYWORDS.includes('computer'));
});
