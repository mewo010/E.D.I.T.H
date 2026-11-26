#!/usr/bin/env node
/**
 * Smoke-test the **packaged** desktop server end to end.
 *
 *   npm run build && npm run sidecar:build && node scripts/smoke-sidecar.mjs
 *
 * The release workflow runs this on `windows-latest` before the installer is
 * built, so a sidecar that cannot boot, cannot reach SQLite, or does not serve
 * the bundled client fails CI instead of shipping in a release.
 *
 * What it does:
 *   1. starts `src-tauri/binaries/edith-server-<triple>[.exe]` on an ephemeral
 *      loopback port with a throwaway data directory (production mode),
 *   2. polls `GET /healthz` until the server answers,
 *   3. checks `GET /api/status` returns a 200 JSON status payload,
 *   4. checks `GET /` serves the built React client (HTML shell + bundle),
 *   5. shuts the process down and confirms it exits.
 *
 * Exits non-zero with the captured server output on any failure.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const START_TIMEOUT_MS = Number(process.env.EDITH_SMOKE_TIMEOUT_MS || 120_000);
const REQUEST_TIMEOUT_MS = 15_000;
const SHUTDOWN_TIMEOUT_MS = 15_000;

const TRIPLES = {
  'win32-x64': ['x86_64-pc-windows-msvc', '.exe'],
  'win32-arm64': ['aarch64-pc-windows-msvc', '.exe'],
  'linux-x64': ['x86_64-unknown-linux-gnu', ''],
  'linux-arm64': ['aarch64-unknown-linux-gnu', ''],
  'darwin-x64': ['x86_64-apple-darwin', ''],
  'darwin-arm64': ['aarch64-apple-darwin', ''],
};

const failures = [];
const serverLog = [];

function fail(message) {
  failures.push(message);
  console.error(`[smoke] FAIL ${message}`);
}

function pass(message) {
  console.log(`[smoke] ok   ${message}`);
}

function sidecarPath() {
  if (process.env.EDITH_SIDECAR_EXE) return path.resolve(ROOT, process.env.EDITH_SIDECAR_EXE);
  const platform = `${process.platform}-${process.arch}`;
  const triple = TRIPLES[platform];
  if (!triple) {
    console.error(`[smoke] Unsupported platform ${platform}. Set EDITH_SIDECAR_EXE to the executable to test.`);
    process.exit(1);
  }
  return path.join(ROOT, 'src-tauri', 'binaries', `edith-server-${triple[0]}${triple[1]}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function request(port, urlPath, cookie) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: urlPath, timeout: REQUEST_TIMEOUT_MS, headers: cookie ? { cookie } : {} },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('timeout', () => req.destroy(new Error(`request to ${urlPath} timed out`)));
    req.on('error', (error) => resolve({ status: 0, headers: {}, body: '', error }));
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHealth(port, child) {
  const deadline = Date.now() + START_TIMEOUT_MS;
  let lastError = 'no response';
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`sidecar exited during startup with code ${child.exitCode}`);
    }
    const res = await request(port, '/healthz');
    if (res.status === 200) return res;
    lastError = res.error ? res.error.message : `HTTP ${res.status}`;
    await sleep(500);
  }
  throw new Error(`/healthz did not answer within ${START_TIMEOUT_MS} ms (${lastError})`);
}

function cookieFrom(res) {
  const value = res.headers['set-cookie'];
  return Array.isArray(value) ? value.map((c) => c.split(';')[0]).join('; ') : undefined;
}

/** Terminate the sidecar and report how it ended. Windows has no SIGTERM:
 * `child.kill()` maps to TerminateProcess and yields exit code 1, while POSIX
 * reports the signal instead of a code. Both count as a clean stop. */
async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return { code: child.exitCode, signal: child.signalCode };
  }
  const exited = new Promise((resolve) =>
    child.once('exit', (code, signal) => resolve({ code, signal })),
  );
  child.kill();
  const result = await Promise.race([exited, sleep(SHUTDOWN_TIMEOUT_MS).then(() => 'timeout')]);
  if (result === 'timeout') {
    child.kill('SIGKILL');
    const forced = await Promise.race([exited, sleep(5_000).then(() => 'timeout')]);
    return forced === 'timeout' ? { code: null, signal: null, timedOut: true } : forced;
  }
  return result;
}

const exe = sidecarPath();
const staticDir = path.join(ROOT, 'dist');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edith-smoke-'));

if (!fs.existsSync(exe)) {
  console.error(`[smoke] Missing sidecar ${path.relative(ROOT, exe)} — run \`npm run sidecar:build\` first.`);
  process.exit(1);
}
if (!fs.existsSync(path.join(staticDir, 'index.html'))) {
  console.error('[smoke] Missing dist/index.html — run `npm run build` first.');
  process.exit(1);
}

const port = await freePort();
console.log(`[smoke] starting ${path.relative(ROOT, exe)} on 127.0.0.1:${port}`);
const child = spawn(exe, [], {
  cwd: ROOT,
  env: {
    ...process.env,
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(port),
    EDITH_STATIC_DIR: staticDir,
    EDITH_DATA_DIR: dataDir,
    // Keep the run hermetic: no inherited parent watchdog or user data dir.
    EDITH_PARENT_PID: '',
    GEMINI_API_KEY: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

for (const stream of [child.stdout, child.stderr]) {
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    serverLog.push(chunk);
    process.stdout.write(`[sidecar] ${chunk}`);
  });
}

let exitReason = { code: null, signal: null, timedOut: true };
try {
  const health = await waitForHealth(port, child);
  let body;
  try {
    body = JSON.parse(health.body);
  } catch {
    body = {};
  }
  if (body.ok === true) pass(`/healthz -> ${health.status} (version ${body.version ?? 'unknown'})`);
  else fail(`/healthz did not report ok: ${health.body.slice(0, 200)}`);

  const status = await request(port, '/api/status');
  if (status.status !== 200) {
    fail(`/api/status -> HTTP ${status.status}: ${status.body.slice(0, 300)}`);
  } else {
    let payload;
    try {
      payload = JSON.parse(status.body);
    } catch {
      payload = null;
    }
    if (payload?.server?.ok === true && payload.server.database && payload.ai && payload.tools) {
      pass(`/api/status -> 200 (db ${payload.server.database}, ${payload.tools.length} tools)`);
    } else {
      fail(`/api/status returned an unexpected payload: ${status.body.slice(0, 300)}`);
    }
  }

  const cookie = cookieFrom(status);
  const page = await request(port, '/', cookie);
  const html = page.body;
  const contentType = String(page.headers['content-type'] || '');
  if (page.status !== 200 || !contentType.includes('text/html')) {
    fail(`client page -> HTTP ${page.status} (${contentType || 'no content-type'})`);
  } else if (!html.includes('id="root"') || !/<script[^>]+src="\/assets\//.test(html)) {
    fail('client page is not the built React shell: missing #root or hashed /assets bundle');
  } else {
    pass(`client page -> 200 (${html.length} bytes, hashed asset bundle)`);
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
} finally {
  exitReason = await stop(child);
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* temp dir cleanup is best effort */
  }
}

const cleanStop =
  exitReason.code === 0 ||
  exitReason.signal === 'SIGTERM' ||
  exitReason.signal === 'SIGKILL' ||
  (process.platform === 'win32' && exitReason.code === 1);
if (cleanStop && !exitReason.timedOut) {
  pass(
    `sidecar shut down cleanly (${exitReason.signal ?? `exit ${exitReason.code}`})`,
  );
} else {
  fail(
    `sidecar did not shut down cleanly (exit: ${exitReason.code}, signal: ${exitReason.signal ?? 'none'}${exitReason.timedOut ? ', timed out' : ''})`,
  );
}

if (serverLog.length === 0) fail('sidecar produced no log output');

if (failures.length > 0) {
  console.error(`\n[smoke] ${failures.length} check(s) failed:`);
  for (const message of failures) console.error(`  - ${message}`);
  process.exit(1);
}
console.log('\n[smoke] packaged sidecar passed all checks.');
