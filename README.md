# E.D.I.T.H.

**Even Dead, I'm The Hero** — a cinematic, local-first personal AI operating system built around Groq.

E.D.I.T.H. is a working application, not a mockup: a React + TypeScript client, an Express + SQLite backend, a streaming Groq service with function calling, browser voice I/O, persistent memory, productivity tools and a developer workspace. A Tauri desktop shell is included for Windows-first packaging.

```
┌──────────────────────────────────────────────────────────────┐
│  React + TS + Tailwind + Framer Motion  (src/)               │
│  Dashboard · Chat · Memory · Productivity · Dev · Settings   │
└───────────────▲──────────────────────────────────────────────┘
                │ REST + Server-Sent Events (same origin)
┌───────────────┴──────────────────────────────────────────────┐
│  Express API (server/)                                       │
│  sessions · rate limits · zod validation · SSE streaming      │
│  ┌───────────────────┐  ┌──────────────────────────────────┐ │
│  │ Groq service      │  │ Tool registry (11 tools)         │ │
│  │ streaming + tools │  │ calculator, tasks, notes, memory │ │
│  │ approval gate     │  │ web search, status, datetime     │ │
│  └─────────┬─────────┘  └──────────────────────────────────┘ │
│            │ HTTPS to api.groq.com/openai/v1                   │
│  ┌─────────┴──────────────────────────────────────────────┐   │
│  │ SQLite (WAL) — conversations, memory, tasks, notes,    │   │
│  │ projects, reminders, settings, sessions, activity      │   │
│  │ credentials: AES-256-GCM ciphertext only               │   │
│  └────────────────────────────────────────────────────────┘   │
└──────────────────────────────────────────────────────────────┘
```

## What actually works

| Area | Status |
| --- | --- |
| Cinematic dashboard with live state, AI core states, panels | ✅ real data from `/api/status` |
| Boot splash animation, then a guided first-run setup | ✅ name, Groq key, optional search key, preferences |
| Groq chat, streaming, persistence, regenerate, stop, copy | ✅ |
| Secure API-key configuration + connection test + model discovery | ✅ encrypted at rest |
| Voice input, spoken replies and hands-free live voice conversation | ✅ Chromium browsers |
| Local wake word (“hey E.D.I.T.H.” or a built-in keyword), no audio uploaded | ✅ on-device Porcupine WASM; needs a Picovoice key + keyword model |
| Push-to-talk shortcut, mute, hands-free return, interruption | ✅ global shortcut + header state |
| Neural cinematic voice (ElevenLabs / OpenAI), styles, streaming, interruption | ✅ when a voice key is configured |
| Windows PC control: apps, windows, files, clipboard, screen, system | ✅ native Tauri layer + permission registry; see the honest scope below |
| Browser speech synthesis fallback with British-English preference | ✅ always available |
| Memory: create/edit/delete/search/pin/categories, prompt injection | ✅ credentials refused |
| Tasks, reminders, notes, projects (full CRUD, persistence) | ✅ |
| Calculator, date/time, app status, web search tools | ✅ |
| Groq tool calling with human approval for writes | ✅ |
| Web research (Tavily / Brave), source links, no fabrication | ✅ when a key is configured |
| Developer workspace (generate/explain/debug/review/architecture) | ✅ no code execution |
| Settings: general, AI, voice, memory, integrations, security | ✅ persisted |
| Sessions, rate limiting, CSP, same-origin guards, input validation | ✅ |
| Self-contained Windows desktop build (Tauri + bundled Node sidecar) | ✅ sidecar packaged + smoke-tested; installer built by CI |
| Tests | ✅ 66 passing (`npm test`) |

## Quick start

Requirements: **Node.js 22+** (uses `process.loadEnvFile`, `AbortSignal`, ESM). Node 24 is what this build was verified on.

```bash
npm install
cp .env.example .env        # optional — the app works without it
npm run dev                 # http://localhost:3000
```

### Keys you need

| Key | Required? | What it unlocks | Where to get it |
| --- | --- | --- | --- |
| `GROQ_API_KEY` | **Yes** — chat, tools, developer mode | Everything AI | https://console.groq.com/keys (free tier works) |
| `TAVILY_API_KEY` **or** `BRAVE_SEARCH_API_KEY` | Optional | Live web research + the `web_search` tool | https://app.tavily.com · https://api-dashboard.search.brave.com |
| `ELEVENLABS_API_KEY` | Optional | Cinematic neural voice | https://elevenlabs.io → profile → API keys |
| `OPENAI_API_KEY` | Optional | Alternative expressive neural voice | https://platform.openai.com/api-keys |
| `PICOVOICE_ACCESS_KEY` | Optional | Local wake-word detection (no audio upload) | https://console.picovoice.ai |

Nothing else is needed: SQLite, sessions and encryption are local. There is no auth provider, mail service, payment provider or analytics to configure. The first launch walks you through entering the Groq key (plus your name and preferences); afterwards use **Settings → AI** / **Settings → Integrations** (encrypted at rest) or seed them in `.env`.

Production build:

```bash
npm run build
npm start                   # NODE_ENV=production, serves dist/ + API on :3000
```

Other scripts: `npm run typecheck`, `npm test`, `npm run icon` (regenerate the app icon).

### Connecting Groq (required for AI)

E.D.I.T.H. talks to Groq's OpenAI-compatible API (`https://api.groq.com/openai/v1`), so replies stream fast and tool calling works out of the box.

1. Create a key at <https://console.groq.com/keys>. The first-run screen asks for it; you can also use **Settings → AI Engine**.
2. Paste the key (starts with `gsk_`) and press **Save & verify**. The key is encrypted with AES-256-GCM before it touches the database and is never returned to the browser, written to logs, or embedded in the bundle.
3. Pick a model. `openai/gpt-oss-120b` is the default (131k context, tool calling). The model list comes from the server, and the refresh icon next to the field lists the models your key can actually access.
4. Press **Test** at any time. Last success time, latency and error detail are shown in the connection panel and on the dashboard.

Environment alternative (useful for a fresh machine):

```ini
GROQ_API_KEY=your-key
GROQ_MODEL=openai/gpt-oss-120b
```

A key stored in Settings takes precedence over the environment. Keys in `.env` are read server-side only.

### Optional live web research

Add a **Tavily** or **Brave Search** key in **Settings → Integrations**. Tavily is preferred when both exist. Without either, the research panel and the `web_search` tool report themselves unavailable — E.D.I.T.H. never fabricates results or sources. Both providers are called server-side; keys are encrypted like the Groq key.

## Voice

**Recognition** uses the browser's `SpeechRecognition` implementation. It exists in Chromium browsers (Chrome, Edge, Brave) and requires a secure context (`https://` or `localhost`) plus microphone permission. **Firefox does not implement it**, and the UI says so rather than pretending.

**Synthesis has two engines:**

| Engine | What it is | Requirements |
| --- | --- | --- |
| `neural` / `auto` | Server-side ElevenLabs or OpenAI speech, returned as MP3 chunks | A provider key in **Settings → Voice** (or the environment) |
| `browser` | `speechSynthesis` system voices | None — the fallback, and the only offline option |

Groq produces text, not audio, so the neural engine needs its own provider. `auto` uses a neural provider when one is configured and silently falls back to the system voice otherwise (the Settings panel reports which engine is actually in use).

- **Voice choice** — ElevenLabs voices are listed live from your own account library (`/v1/voices`), so a British male voice you have added is selectable by name. OpenAI exposes its fixed voice set (Onyx is the deepest). Keys are encrypted with AES-256-GCM and never reach the browser; the client receives audio bytes only.
- **Delivery styles** — calm, information, success, warning and urgent. Neural providers receive real style controls (OpenAI `instructions`, ElevenLabs `stability` / `style` / `similarity_boost`); the browser engine gets rate/pitch modulation. The voice stays the same across styles.
- **Streaming** — replies are normalised for speech, split at sentence boundaries, and synthesised one chunk at a time while the previous chunk plays, so speech starts long before the model finishes. Chunking also prevents provider length limits from being hit.
- **Interruption** — Stop in the chat header, submitting a new message, or speaking during playback (in live mode) cancels the audio immediately and aborts the in-flight request.
- **Speech preparation** — Markdown, code fences and URLs are removed or summarised; ISO dates, 24-hour times, `%`, currency, storage/CPU units, `e.g.`/`i.e.`/`etc.`, version strings and file extensions are expanded so they are read correctly. Numbers stay as digits because modern neural voices read them naturally.
- **Live voice** (the phone button in the composer) is a hands-free conversation loop: it keeps the microphone open, sends each finished utterance as a message, speaks the reply, then reopens the microphone. It never listens while E.D.I.T.H. is speaking, stops itself on microphone/permission errors, and after six silent restarts it pauses and asks you to restart it. Closing the conversation, pressing the phone button again, or any send error ends the loop.
- The microphone button is dictation only: speech is transcribed into the text box and you press send. Recognition runs only while you explicitly start it — there is no always-on listening.
- Auto-speech is a preference (Settings → Voice, or the wave button in chat). Voice preferences — engine, provider, voice id, style, rate, pitch, volume and chunk streaming — are stored in SQLite and survive restarts.

### Wake word, push-to-talk and hands-free

| Capability | How it works |
| --- | --- |
| Wake phrase | **Picovoice Porcupine**, compiled to WebAssembly and run in the renderer. The default phrase is `hey edith`; built-in keywords (`computer`, `jarvis`, `hey google`, …) need no extra model. A custom phrase needs its `.ppn` model uploaded in **Settings → Voice → Voice activation**. |
| Privacy | Detection is local: microphone audio is processed on this machine and never uploaded. The engine only starts when you enable wake word listening, a key is stored and the mic is not muted. The header shows the live state; muting releases the device. |
| Push-to-talk | `Control+Shift+Space` by default, configurable in Settings. Works whenever the app window has focus, independent of the wake word, and starts recognition even while E.D.I.T.H. is speaking. |
| Hands-free loop | Wake → recognise → send → speak → return to listening. If Chat is not open, the wake phrase opens it and replays the command. |
| Interruption | Speech detection (or push-to-talk) stops playback immediately; a response still streaming is aborted server-side with the partial text kept. Wake detection is suspended while E.D.I.T.H. speaks so it cannot trigger on its own voice. |
| Settings | Wake on/off, phrase, sensitivity, shortcut, hands-free, auto-submit, interruption, microphone switch and input device — all persisted in SQLite. |

Wake detection is gated behind a key and model on purpose: without them the panel says exactly what is missing instead of showing a fake “listening” badge. The Picovoice access key is a **client key by design** (Picovoice's own deployment model) and is delivered only to the authenticated app over same-origin HTTP; it is stored encrypted like every other credential.

## Memory and approvals

- Four categories (preference, fact, project, goal), pinned entries, search, and injection into the system prompt up to a configurable limit.
- The assistant can propose a memory with the `save_memory` tool. The stream pauses and shows an approval dialog; nothing is stored unless you approve. Denying is reported back to the model.
- Anything that looks like a credential (API key, token, `password=`) is rejected by the memory API and by the chat endpoint.

## Desktop (Windows-first, Tauri v2)

The Windows installer is **self-contained**: it bundles the Node/Express/SQLite server as a Tauri sidecar, so the installed app runs without Node.js, npm or this repository on the user's machine.

```
server/index.ts
  → esbuild  → dist-server/server.cjs
  → pkg      → src-tauri/binaries/edith-server-<target-triple>[.exe]
               (embeds Node.js, Express, better-sqlite3 and its native SQLite binary)
  → Tauri    → NSIS .exe / .msi + resources/dist (the React client)
```

On launch the Rust shell (`src-tauri/src/lib.rs`):

1. resolves `%APPDATA%\com.edith.assistant` for the database and master key (the install directory is read-only), and the bundled client under the app's resource directory;
2. spawns the sidecar with `NODE_ENV=production`, `HOST=127.0.0.1`, `PORT=3000`, `EDITH_DATA_DIR` and `EDITH_STATIC_DIR`;
3. waits for `GET /healthz`, then navigates the hidden window to `http://127.0.0.1:3000` and shows it;
4. supervises the process — up to 3 automatic restarts with a delay — and appends its output to `%APPDATA%\com.edith.assistant\edith-server.log`;
5. kills the sidecar on exit (`RunEvent::Exit` / `ExitRequested`).

Failure modes are surfaced instead of hidden: if the packaged client or sidecar is missing, the server never becomes healthy, or it keeps crashing (for example because port 3000 is taken), the window opens with an error dialog naming the log file. The server binds to loopback only.

```bash
# Prerequisites: Rust (rustup), Microsoft C++ Build Tools + WebView2 (Windows)
npm install
npm run desktop:dev      # dev: Vite/Express from beforeDevCommand, no sidecar spawned
npm run desktop:build    # release: client + sidecar + installers in src-tauri/target/release/bundle
npm run sidecar:build    # rebuild only the bundled server executable (host platform)
```

`tauri.conf.json` declares `bundle.externalBin: ["binaries/edith-server"]` and `bundle.resources: { "../dist/": "dist/" }`. The build script chooses the Node major that installed `better-sqlite3` (so the native addon's ABI matches), names the executable for the host target triple, and pkg embeds the prebuilt SQLite binary. Because the SQLite addon is platform-specific, package on the target platform — the release workflow runs the build on `windows-latest`.

**Status:** the packaged server executable was built and smoke-tested here (served the client and `/api`, created and migrated SQLite, generated `master.key`, shut down on SIGTERM and when its parent process disappeared), and the Rust shell passes `cargo check --target x86_64-pc-windows-msvc`. This environment is Linux with no Windows runner or MSVC linker, so the **installer itself was not compiled or launched here** — the `Release desktop app` workflow compiles it on `windows-latest`.

### PC control architecture (Phase 03)

E.D.I.T.H. never receives a shell. PC control is a **fixed registry of typed operations**, checked three times:

```
model tool call / panel click / voice request
  → server registry (server/desktop/ops.ts)   master switch · emergency stop · per-op permission · zod args · path policy · activity log
  → native channel (SSE + Tauri IPC)          authenticated same-origin channel, only while the desktop window is open
  → Rust command (src-tauri/src/desktop.rs)   window label check · emergency stop · per-op argument validation · Win32 call
```

| Category | Operations |
| --- | --- |
| Applications | `apps.list` (Start-menu + desktop shortcuts), `app.launch` (ShellExecute), `app.close` (graceful `WM_CLOSE`), running applications from the window list |
| Windows | enumerate visible windows with pid/process/rect/state, focus, minimize, maximize, restore, move/resize |
| Files & folders | list, search, info, open with the default app, create folder, create text file, move, rename, delete a file |
| Clipboard | read (approval), write, explicit capture into opt-in history; no polling, ever |
| Screen | capture the whole virtual desktop (all monitors) or the primary display as PNG, preview in the panel |
| System | CPU, RAM, uptime, battery (Win32), network, processes with memory, step volume / mute |
| Workspace | open every configured app, folder and documentation link in order and report each result |

The AI reaches these through seven tools (`desktop_apps`, `desktop_windows`, `desktop_files`, `desktop_clipboard`, `desktop_screenshot`, `desktop_system`, `desktop_workspace`) that only exist while PC control is enabled. “Prepare my development environment” maps to `desktop_workspace`.

**Safety.** PC control is **off by default**. Each operation has its own `allow` / `ask` / `deny` permission (read-only operations are allowed, writes and destructive actions ask). “Ask” produces the same approval dialog the memory tool uses, and the panel adds a second explicit confirmation for destructive calls. Any operation can be blocked instantly with the **emergency stop** in the header or PC Control page — the flag is persisted, pushed to the native layer, and blocks everything until cleared.

**Paths.** Reads and writes are limited to the operator’s Desktop, Documents, Downloads, Pictures, Projects and any folder explicitly approved in Settings. Every request is rejected if it is relative, contains `..`, is a UNC share or device path, sits in a protected system directory (`C:\Windows`, `Program Files`, …) or touches credential stores (`.ssh`, browser `Login Data`, …). Both the requested path and its real (symlink-resolved) target must be inside an approved root, and nothing is overwritten or deleted without an explicit flag plus approval.

**Shared machine.** The bundled server runs on the same Windows machine as the native layer. File operations execute in the server process; everything that needs Win32 (apps, windows, clipboard, screen, battery, processes, volume) goes through the Tauri command. In a browser preview without the shell, file tools still work and the native panels say “desktop app required” instead of simulating.

### Releasing installers to GitHub Releases

**Push to `main` and a release builds itself.** [`.github/workflows/release-desktop.yml`](.github/workflows/release-desktop.yml) runs on `windows-latest` and:

1. **Picks the version automatically** — the next patch after the highest existing `v*` tag (`v1.0.0` → `1.0.1`), or `package.json`'s version if nothing has been released yet.
2. **Writes the description automatically** — the release body is generated from the commits since the previous tag, plus the install instructions and a full-changelog link.
3. Writes that version into all three files (`package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`) and commits it back to `main` as `chore: release vX.Y.Z [skip ci]`, so the repository always matches the newest installer.
4. Runs `npm run typecheck` and `npm test`, builds the NSIS `.exe` and `.msi` on `x86_64-pc-windows-msvc`, publishes the GitHub Release with `SHA256SUMS.txt`, and keeps the installers as workflow artifacts.

Runs are serialized, so two quick pushes cannot claim the same version. If a release for the computed version already exists, the run stops in seconds with a message telling you to use a different bump instead of failing after a 40-minute build.

Overrides when you want them:

```bash
npm run version:check          # fail on drift (CI runs this too)
npm run version:set 1.1.0      # write the same version to all three files
git tag v1.1.0 && git push origin v1.1.0   # release exactly v1.1.0
```

A tag push uses the tag's version (`v1.2` and `v1.2.0` both mean `1.2.0`), and **Actions → Release desktop app → Run workflow** takes an optional explicit version plus a `patch` / `minor` / `major` bump choice. Tags containing a hyphen (`v1.1.0-beta.1`) are marked as pre-releases.

The installer needs a signing certificate to avoid Windows SmartScreen warnings. Add one (and set the Tauri `certificateThumbprint` / `signCommand`) before distributing publicly.

The workflow has **not been executed here** — this environment is Linux with no Windows runner, so the YAML, version script and Tauri config are verified only by local checks (`cargo check --target x86_64-pc-windows-msvc`, `version:check`, typecheck, tests, `vite build`, sidecar smoke test), not by a real CI run.

## Security model

- All secrets stay server-side. The client never receives an API key; `credentials` responses expose only `configured`, `source` and a masked hint.
- Credentials encrypted with AES-256-GCM. Master key from `EDITH_SECRET` or generated once into `data/master.key` (mode `0600`). **Back this file up** — without it, stored API keys cannot be decrypted and must be re-entered.
- Sessions: opaque 32-byte token in an `httpOnly`, `SameSite=Lax`, `Secure`-when-HTTPS cookie. Only its SHA-256 hash is stored, with expiry and last-seen tracking. You can revoke sessions in Settings → Security.
- Every endpoint validates input with zod; lengths are capped; errors are redacted (API-key-shaped strings are scrubbed from logs and responses).
- Mutations are protected by the session plus an origin check; per-session token-bucket rate limits apply globally and to chat/developer streams.
- Security headers include CSP (production), `nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`. Framing is allowed so the app can run inside the Freebuff preview panel — add `X-Frame-Options` yourself for a locked-down deployment.
- Tools are allow-listed with schemas. The model cannot run shell commands, read arbitrary files, or invoke anything outside the registry. Consequential actions require explicit approval.
- Web content is treated as untrusted data; the system prompt instructs the model to ignore instructions found inside retrieved pages.

**Single-operator by design.** This build mints a session automatically for the local operator; it is a local-first agent, not a multi-tenant SaaS. The schema is user-scoped (`users`, `sessions`, `conversations.user_id`, etc.), so adding sign-in in front of `sessionMiddleware` is the intended path for a hosted multi-user deployment. Do not expose this server to the open internet as-is.

## Data and backup

| Path | Contents |
| --- | --- |
| `data/edith.db` | SQLite database (WAL files alongside) |
| `data/master.key` | Auto-generated credential encryption key |
| `.env` | Optional configuration and seed keys |
| `%APPDATA%\com.edith.assistant\edith.db` | Database used by the **installed** desktop app |
| `%APPDATA%\com.edith.assistant\master.key` | Credential key for the installed desktop app |
| `%APPDATA%\com.edith.assistant\edith-server.log` | Sidecar log for troubleshooting |

The installed app reads no `.env`: the Tauri shell supplies its data and client paths through environment variables, and keys are stored in Settings (encrypted in the app-data folder).

Back up `data/` to preserve conversations, memory and tasks. Delete the database to reset E.D.I.T.H. completely.

## API surface

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/status` | Real system state: AI, counts, tools, integrations, activity |
| GET/PUT | `/api/settings` | Preferences |
| POST/DELETE | `/api/settings/credentials[/:provider]` | Store/remove encrypted keys |
| POST | `/api/settings/test-connection` | Verify Groq key + model |
| GET | `/api/settings/models` | List accessible Groq models |
| GET | `/api/conversations` · POST · PATCH · DELETE | Conversation management |
| GET | `/api/conversations/:id/messages` | Message history |
| POST | `/api/chat` | SSE streaming chat (tools, approvals) |
| POST | `/api/conversations/:id/regenerate` | Regenerate an answer |
| POST | `/api/chat/confirm` | Approve/deny a pending tool action |
| GET/POST/PATCH/DELETE | `/api/memories` | Memory CRUD + search |
| GET/POST/PATCH/DELETE | `/api/tasks` · `/reminders` · `/notes` · `/projects` | Productivity |
| GET/POST | `/api/tools` · `/api/tools/run` | Tool catalogue; direct calculator/status runs |
| GET | `/api/web/search?q=` | Provider-backed web search |
| GET | `/api/desktop/status` · `/apps` · `/windows` · `/system` · `/activity` | Real desktop state for the panels |
| POST | `/api/desktop/execute` | Validated PC-control operation (`{op, args, confirm}`) |
| PUT | `/api/desktop/settings` | Enable PC control, permissions, approved folders, workspace |
| GET | `/api/desktop/channel` · POST `/result` | Authenticated native-host channel (SSE) used by the Tauri window |
| POST | `/api/desktop/emergency-stop` · `/clear` | Sticky kill switch |
| GET | `/api/desktop/screenshots/:id` | Preview a capture from this session |
| GET | `/api/voice/wake` · POST/DELETE `/voice/wake/keyword` | Wake-word engine status, key delivery and custom model |
| POST | `/api/developer/stream` | Developer workspace stream |
| GET/DELETE | `/api/sessions[/:id]` | Session review/revocation |

Streams use `text/event-stream` with JSON events: `meta`, `text`, `tool_start`, `tool_result`, `confirm`, `usage`, `done`, `error`.

## Project layout

```
server/          Express app, migrations, repos, AI service, tools, routes
  ai/            groq.ts · tools.ts · calculator.ts · websearch.ts · prompt.ts
  routes/        chat · conversations · memories · productivity · system · developer
shared/types.ts  DTOs shared by client and server
src/             React client (pages, components, hooks, context, api client)
src-tauri/       Tauri v2 desktop shell, config and icons
tests/           node:test suites (calculator, crypto/validation, repo, tools)
scripts/         icon generator · version sync · sidecar packager (pkg)
```

## Testing

```bash
npm run typecheck   # strict TS across client + server
npm test            # 66 tests: calculator, encryption, redaction, secret
                    # detection, repos, tools, speech, desktop policy +
                    # file safeguards, permissions, voice state machine
npm run build       # production bundle
npm run sidecar:build  # package the desktop server; run it with
                       #   EDITH_DATA_DIR=/tmp/edith EDITH_STATIC_DIR=$PWD/dist \
                       #   NODE_ENV=production PORT=3100 ./src-tauri/binaries/edith-server-*
```

The test suites run against temporary SQLite files and never touch `data/edith.db`.

## Known limitations

- **No real Groq completion was executed in this build environment** (no user API key present). Streaming, retries, error mapping and tool calling are implemented against the documented OpenAI-compatible API and default to `openai/gpt-oss-120b`, but were verified by typecheck/tests and rejected-key paths, not by a live completion. The connection test in Settings → AI is the first thing to run with your key.
- Temporary Groq failures (429/500/502/503/504 and network errors) are retried up to 3 times with exponential backoff and `Retry-After` support. Permanent failures (400/401/403/404) are returned immediately, with 413 (context too large) reported as its own message.
- Voice requires a Chromium browser, microphone permission and a secure context. Live voice depends on the browser's recognition service, which ends the session after silence; the loop restarts it up to six times in a row, then pauses.
- Generated code is never executed; there is no sandboxed execution runtime.
- Web research summarises provider snippets through the chat tool. Page fetching exists server-side (`fetchPageText`) but is not exposed as a separate UI action.
- The Windows installer was **not compiled in this environment** (Linux, no Windows runner or MSVC linker). The Rust shell type-checks for the Windows target and the sidecar executable was built and smoke-tested here; NSIS/MSI packaging and on-Windows startup are exercised only by the release workflow.
- `pkg` executables are sometimes flagged by heuristic antivirus scanners. Code-sign the installer (and the sidecar if required by your certificate setup) before public distribution.
- The bundled server uses a fixed loopback port (`3000`). If another program owns it, startup fails with a dialog and a log entry instead of silently misbehaving.
- **No Windows hardware was available while building Phases 03–04.** The native layer (`src-tauri/src/desktop.rs`) passes a Windows-target `cargo check` including `tauri::generate_handler!` (verified here against a standalone crate compiled for `x86_64-pc-windows-msvc`), and the server-side policy, path safeguards, permissions, file operations and state machine have automated tests. Real Start-menu enumeration, window control, clipboard, screen capture, battery/process data and volume have **not** been exercised on a Windows desktop in this environment — that is the first thing to verify on the target machine.
- Wake-word detection is implemented but **not verified with a live Picovoice key or microphone** here (no key, no audio device). Without a key/model the panel reports exactly what is missing; detection is never simulated.
- Screen captures are stored and previewed locally but are **not yet sent to a vision model** — no vision-capable model is wired into this build.
- Microphone selection applies to speech recognition; Porcupine follow the system default input (its WASM API does not expose device selection).
- Folder deletion is deliberately not implemented: only individual files can be deleted, with confirmation.
- Single-operator session model (see Security).
