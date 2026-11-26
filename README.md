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
| Memory: create/edit/delete/search/pin/categories, prompt injection | ✅ credentials refused |
| Tasks, reminders, notes, projects (full CRUD, persistence) | ✅ |
| Calculator, date/time, app status, web search tools | ✅ |
| Groq tool calling with human approval for writes | ✅ |
| Web research (Tavily / Brave), source links, no fabrication | ✅ when a key is configured |
| Developer workspace (generate/explain/debug/review/architecture) | ✅ no code execution |
| Settings: general, AI, voice, memory, integrations, security | ✅ persisted |
| Sessions, rate limiting, CSP, same-origin guards, input validation | ✅ |
| Self-contained Windows desktop build (Tauri + bundled Node sidecar) | ✅ sidecar packaged + smoke-tested; installer built by CI |
| Tests | ✅ 22 passing (`npm test`) |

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

- **Recognition** uses the browser's `SpeechRecognition` implementation. It exists in Chromium browsers (Chrome, Edge, Brave) and requires a secure context (`https://` or `localhost`) plus microphone permission. **Firefox does not implement it**, and the UI says so rather than pretending.
- **Synthesis** uses `speechSynthesis`; the voice list comes from the operating system, so availability and quality vary by machine.
- **Live voice** (the phone button in the composer) is a hands-free conversation loop: it keeps the microphone open, sends each finished utterance as a message, speaks the reply, then reopens the microphone. It never listens while E.D.I.T.H. is speaking, stops itself on microphone/permission errors, and after six silent restarts it pauses and asks you to restart it. Closing the conversation, pressing the phone button again, or any send error ends the loop.
- The microphone button is dictation only: speech is transcribed into the text box and you press send. Recognition runs only while you explicitly start it — there is no always-on listening.
- The `useSpeech` hook is written against small interfaces so an external speech provider can be added without touching the UI.
- Auto-speech is a preference (Settings → Voice, or the wave button in chat). Spoken output strips Markdown and code blocks.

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
npm test            # 22 tests: calculator parser, encryption, redaction,
                    # secret detection, repository CRUD, tool validation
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
- Single-operator session model (see Security).
