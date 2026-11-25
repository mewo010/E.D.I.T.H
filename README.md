# E.D.I.T.H.

**Even Dead, I'm The Hero** — a cinematic, local-first personal AI operating system built around Google Gemini.

E.D.I.T.H. is a working application, not a mockup: a React + TypeScript client, an Express + SQLite backend, a streaming Gemini service with function calling, browser voice I/O, persistent memory, productivity tools and a developer workspace. A Tauri desktop shell is included for Windows-first packaging.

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
│  │ Gemini service    │  │ Tool registry (11 tools)         │ │
│  │ streaming + tools │  │ calculator, tasks, notes, memory │ │
│  │ approval gate     │  │ web search, status, datetime     │ │
│  └─────────┬─────────┘  └──────────────────────────────────┘ │
│            │ HTTPS to generativelanguage.googleapis.com       │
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
| Gemini chat, streaming, persistence, regenerate, stop, copy | ✅ |
| Secure API-key configuration + connection test + model discovery | ✅ encrypted at rest |
| Voice input (Web Speech API) and spoken replies | ✅ Chromium browsers |
| Memory: create/edit/delete/search/pin/categories, prompt injection | ✅ credentials refused |
| Tasks, reminders, notes, projects (full CRUD, persistence) | ✅ |
| Calculator, date/time, app status, web search tools | ✅ |
| Gemini function calling with human approval for writes | ✅ |
| Web research (Tavily / Brave), source links, no fabrication | ✅ when a key is configured |
| Developer workspace (generate/explain/debug/review/architecture) | ✅ no code execution |
| Settings: general, AI, voice, memory, integrations, security | ✅ persisted |
| Sessions, rate limiting, CSP, same-origin guards, input validation | ✅ |
| Tauri desktop configuration, icons, window config | ✅ config + icons; not compiled here |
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
| `GEMINI_API_KEY` | **Yes** — chat, tools, developer mode | Everything AI | https://aistudio.google.com/apikey (free tier works) |
| `TAVILY_API_KEY` **or** `BRAVE_SEARCH_API_KEY` | Optional | Live web research + the `web_search` tool | https://app.tavily.com · https://api-dashboard.search.brave.com |

Nothing else is needed: SQLite, sessions and encryption are local. There is no auth provider, mail service, payment provider or analytics to configure. Enter keys in **Settings → AI** / **Settings → Integrations** (encrypted at rest) or seed them in `.env`.

Production build:

```bash
npm run build
npm start                   # NODE_ENV=production, serves dist/ + API on :3000
```

Other scripts: `npm run typecheck`, `npm test`, `npm run icon` (regenerate the app icon).

### Connecting Gemini (required for AI)

1. Open **Settings → AI Engine**.
2. Paste a Google AI Studio API key and press **Save & verify**. The key is encrypted with AES-256-GCM before it touches the database and is never returned to the browser, written to logs, or embedded in the bundle.
3. Pick a model. `gemini-2.5-flash` is the default and works for free-tier keys. Use the refresh icon next to the model field to list models your key can actually access.
4. Press **Test** at any time. Last success time, latency and error detail are shown in the connection panel and on the dashboard.

Environment alternative (useful for a fresh machine):

```ini
GEMINI_API_KEY=your-key
GEMINI_MODEL=gemini-2.5-flash
```

A key stored in Settings takes precedence over the environment. Keys in `.env` are read server-side only.

### Optional live web research

Add a **Tavily** or **Brave Search** key in **Settings → Integrations**. Tavily is preferred when both exist. Without either, the research panel and the `web_search` tool report themselves unavailable — E.D.I.T.H. never fabricates results or sources. Both providers are called server-side; keys are encrypted like the Gemini key.

## Voice

- **Recognition** uses the browser's `SpeechRecognition` implementation. It exists in Chromium browsers (Chrome, Edge, Brave) and requires a secure context (`https://` or `localhost`) plus microphone permission. **Firefox does not implement it**, and the UI says so rather than pretending.
- **Synthesis** uses `speechSynthesis`; the voice list comes from the operating system, so availability and quality vary by machine.
- Recognition only runs while you press the microphone button. There is **no background or always-on listening** — the code has no continuous loop.
- The `useSpeech` hook is written against small interfaces so an external speech provider can be added without touching the UI.
- Auto-speech is a preference (Settings → Voice, or the wave button in chat). Spoken output strips Markdown and code blocks.

## Memory and approvals

- Four categories (preference, fact, project, goal), pinned entries, search, and injection into the system prompt up to a configurable limit.
- The assistant can propose a memory with the `save_memory` tool. The stream pauses and shows an approval dialog; nothing is stored unless you approve. Denying is reported back to the model.
- Anything that looks like a credential (API key, token, `password=`) is rejected by the memory API and by the chat endpoint.

## Desktop (Windows-first, Tauri v2)

`src-tauri/` contains a complete Tauri shell: `tauri.conf.json`, `Cargo.toml`, Rust entry points, capability manifest, and generated `.ico`/`.icns`/PNG icons produced from the app's own mark.

```bash
# Prerequisites: Rust (rustup), Microsoft C++ Build Tools + WebView2 (Windows)
npm run desktop:dev      # starts the local server, opens the desktop window
npm run desktop:build    # produces installers in src-tauri/target/release/bundle
```

Architecture: the desktop window loads the local E.D.I.T.H. server (`http://127.0.0.1:3000`), so the desktop app shares the same API, database, memory and settings as the browser app. Tauri's notification plugin is enabled for native notifications.

**Honest limitation:** the backend is not embedded as a Tauri sidecar in this configuration. Start the server (`npm start`) before launching a packaged desktop build, or add the Node binary as a Tauri sidecar. This environment has no Rust toolchain, so the desktop binary was **not compiled or tested here** — only the configuration, Rust sources and icons are provided.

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

The workflow has **not been executed here** — this environment is Linux with no Rust toolchain and no Windows runner, so the YAML, version script and Tauri config are verified only by local checks (`version:check`, typecheck, tests, `vite build`), not by a real CI run.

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

Back up `data/` to preserve conversations, memory and tasks. Delete the database to reset E.D.I.T.H. completely.

## API surface

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/status` | Real system state: AI, counts, tools, integrations, activity |
| GET/PUT | `/api/settings` | Preferences |
| POST/DELETE | `/api/settings/credentials[/:provider]` | Store/remove encrypted keys |
| POST | `/api/settings/test-connection` | Verify Gemini key + model |
| GET | `/api/settings/models` | List accessible Gemini models |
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
  ai/            gemini.ts · tools.ts · calculator.ts · websearch.ts · prompt.ts
  routes/        chat · conversations · memories · productivity · system · developer
shared/types.ts  DTOs shared by client and server
src/             React client (pages, components, hooks, context, api client)
src-tauri/       Tauri v2 desktop shell, config and icons
tests/           node:test suites (calculator, crypto/validation, repo, tools)
scripts/         zero-dependency icon generator
```

## Testing

```bash
npm run typecheck   # strict TS across client + server
npm test            # 22 tests: calculator parser, encryption, redaction,
                    # secret detection, repository CRUD, tool validation
npm run build       # production bundle
```

The test suites run against temporary SQLite files and never touch `data/edith.db`.

## Known limitations

- **No real Gemini call was executed in this build environment** (no user API key present). Streaming, error mapping and function calling are implemented against the documented v1beta REST API but were verified by typecheck/tests and rejected-key paths, not by a live completion. The connection test in Settings → AI is the first thing to run with your key.
- Voice requires a Chromium browser, microphone permission and a secure context; no continuous listening is implemented.
- Generated code is never executed; there is no sandboxed execution runtime.
- Web research summarises provider snippets through the chat tool. Page fetching exists server-side (`fetchPageText`) but is not exposed as a separate UI action.
- Desktop packaging is configured and icon-complete but uncompiled here (no Rust toolchain); the packaged app expects the local server to be running.
- Single-operator session model (see Security).
