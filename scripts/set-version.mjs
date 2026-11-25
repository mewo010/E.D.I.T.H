#!/usr/bin/env node
/**
 * Keep the app version in sync across the three places Tauri cares about:
 *
 *   package.json             (npm metadata, __VERSION__ for tauri-action)
 *   src-tauri/tauri.conf.json (installer / bundle version)
 *   src-tauri/Cargo.toml      (binary metadata)
 *
 *   node scripts/set-version.mjs check          assert all three match
 *   node scripts/set-version.mjs get            print the current version
 *   node scripts/set-version.mjs set 1.2.0      write the version everywhere
 *
 * Loose versions are normalized: `set 1` and `set v1.2` write 1.0.0 and 1.2.0.
 * `check` exits non-zero on drift so a release can never ship mixed versions.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PACKAGE = path.join(ROOT, 'package.json');
const TAURI_CONF = path.join(ROOT, 'src-tauri', 'tauri.conf.json');
const CARGO = path.join(ROOT, 'src-tauri', 'Cargo.toml');
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

// Accept `v1.2`, `1.2`, `1` as well as full semver, so a tag or a hand-typed
// version does not fail the release build.
function normalize(input) {
  let version = String(input ?? '').trim();
  version = version.replace(/^refs\/tags\//, '').replace(/^[vV]/, '');
  if (/^\d+$/.test(version)) version += '.0.0';
  else if (/^\d+\.\d+$/.test(version)) version += '.0';
  return version;
}

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function readVersion(file, kind) {
  const raw = read(file);
  if (kind === 'json') {
    const parsed = JSON.parse(raw);
    return parsed.version;
  }
  // Only the first `version = "..."` in Cargo.toml is [package].version.
  const match = raw.match(/^version\s*=\s*"([^"]+)"/m);
  return match ? match[1] : undefined;
}

// Rewrite only the top-level "version" line so hand-formatting survives.
function writeJson(file, version) {
  const raw = read(file);
  const next = raw.replace(/^(\s*"version"\s*:\s*)"[^"]*"/m, `$1"${version}"`);
  if (next === raw && readVersion(file, 'json') !== version) {
    throw new Error(`Could not update the version in ${path.relative(ROOT, file)}`);
  }
  fs.writeFileSync(file, next);
}

function writeCargo(version) {
  const raw = read(CARGO);
  const next = raw.replace(/^version\s*=\s*"[^"]+"/m, `version = "${version}"`);
  fs.writeFileSync(CARGO, next);
}

const [command = 'check', argument] = process.argv.slice(2);
const current = readVersion(PACKAGE, 'json');

if (command === 'get') {
  console.log(current);
  process.exit(0);
}

if (command === 'check') {
  const versions = {
    'package.json': current,
    'src-tauri/tauri.conf.json': readVersion(TAURI_CONF, 'json'),
    'src-tauri/Cargo.toml': readVersion(CARGO, 'cargo'),
  };
  const distinct = new Set(Object.values(versions));
  for (const [file, value] of Object.entries(versions)) {
    console.log(`${value === current ? 'ok  ' : 'DIFF'} ${file}: ${value ?? '(missing)'}`);
  }
  if (distinct.size !== 1) {
    console.error('\nVersion drift detected. Run: npm run version:set <version>');
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'set') {
  const version = normalize(argument);
  if (!SEMVER.test(version)) {
    console.error(`Invalid version "${argument ?? ''}". Expected semver, e.g. 1.2.0`);
    process.exit(1);
  }
  writeJson(PACKAGE, version);
  writeJson(TAURI_CONF, version);
  writeCargo(version);
  console.log(`Version set to ${version} in package.json, tauri.conf.json and Cargo.toml`);
  process.exit(0);
}

console.error(`Unknown command "${command}". Use: get | check | set <version>`);
process.exit(1);
