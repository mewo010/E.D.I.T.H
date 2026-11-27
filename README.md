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
| On-device neural voice (Kokoro 82M, British English) — no key, offline after download | ✅ primary engine; runs in the app on CPU |
| Optional legacy cloud voice (ElevenLabs / OpenAI) | ✅ only if you add a key; never required |
| Android PWA: install, dashboard, chat, control, screenshots, notifications | ✅ built; verified in a desktop browser, not on Android hardware here |
| Phone pairing: QR + manual code, desktop approval, revocation, audit | ✅ server flow covered by tests |
| Wake-on-LAN with relay support and honest online detection | ✅ packet + relay implemented; BIOS/adapter setup is yours |
| Start E.D.I.T.H. with Windows (visible HKCU Run entry) | ✅ native toggle; needs the Windows build |
| Windows PC control: apps, windows, files, clipboard, screen, system | ✅ native Tauri layer + permission registry; see the honest scope below |
| Phone-to-PC control with the same permissions, approvals and emergency stop | ✅ reuses the registry through a paired device token |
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
| Tests | ✅ 79 passing (`npm test`) |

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

## Local neural voice (Phase 05)

**No ElevenLabs or OpenAI key is required.** The default engine is Kokoro 82M — an open Apache-2.0 neural TTS model — running on this machine through WebAssembly on the CPU.

### Why Kokoro

| Engine | British male quality | CPU / RAM | Deployment | Verdict |
| --- | --- | --- | --- | --- |
| **Kokoro 82M (q8, ONNX)** | Strong, natural British voices (`bm_george`, `bm_fable`, `bm_lewis`) | Runs on CPU; quantised model ~92 MB, no GPU | WebAssembly in the app, cached after one download | **Chosen** — best quality/complexity ratio and works offline |
| Piper | Good, but more synthetic prosody; British male options are limited | Very fast, small | Native binary + separate voice files per OS | Rejected as the default: another native sidecar and weaker naturalness |
| Cloud neural (ElevenLabs/OpenAI) | Excellent | None local | API key + per-character billing | Kept as **optional legacy**, never required |

The model is downloaded once from Hugging Face (CSP allows only that host), then served from the browser cache: after installation the engine synthesises **offline**, with no account and no key.

### Architecture

1. **Local neural** (`src/lib/tts/localVoice.ts`) — primary; Kokoro via `kokoro-js` and ONNX Runtime WASM.
2. **System voice** — `speechSynthesis`, always available as the honest fallback.
3. **Legacy cloud** — optional; the key stays on the server and the browser receives audio only.

The active engine and voice are reported in Settings and in the chat footer after every utterance. A failure never silently changes voice: it names the engine that spoke instead.

### Delivery

- **Styles** — Calm, Informative, Confident, Warning, Urgent. Each changes speed, pause length and sentence separation (`LOCAL_STYLE_PROFILES`); the voice identity is fixed by the selected model, so a style never turns into a different character.
- **Text preparation** — Markdown, code fences, tables and URLs are removed/summarised; acronyms (`CPU`, `API`, `SSH`, `JSON`…) are spelled as letters; ordinals, units, percentages, currency, dates, clock times, versions, arithmetic, Windows/Unix paths and file extensions are normalised before synthesis.
- **Pauses** — each sentence is one generation request with an explicit gap (configurable 0–500 ms, styles scale it). Silence is inserted by the scheduler, not guessed at playback.
- **Gapless playback** — every chunk is scheduled on a single `AudioContext` clock at `previous end + pause` (`src/lib/tts/player.ts`). No `<audio>` reload gap, no click, and interruption stops all scheduled sources immediately.
- **Truncation and interruption** — stopping (or speaking over it) closes the context, aborts server streaming for the legacy engines and keeps whatever text had already arrived.

### Setup

**Settings → Voice → On-device neural voice → Download & install model**, then choose a British voice and press **Test local voice**. The first download is ~92 MB; it is cached by the browser and reused on later launches. Nothing is written into the repository or into `data/`.

### Manual listening test

Run with headphones or good speakers and say each line (use **Settings → Voice → Test** or the chat):

1. “Good evening, Operator. All systems are nominal.” — deep British male, calm, no robotic edge.
2. “The CPU is at eighteen percent, and 12.4 gigabytes of RAM are in use.” — “C P U”, “percent”, “gigabytes” read correctly.
3. “I have prepared your development workspace at C colon Users operator Projects.” — path read segment by segment, no slurred letters.
4. “Your meeting is on 26 November 2026 at 2:05 pm.” — date and time in British order.
5. “Run the deployment with version 1.0.3, then verify the API over SSH.” — acronyms as letters, version as “one point oh three”.
6. A four-sentence answer in **Informative**, then **Urgent** — the timbre must be identical; only pace and pauses change.
7. Interrupt a long reply by pressing push-to-talk mid-sentence — audio must stop instantly and not resume.
8. Switch to **System voice**, then back — the app must report which engine spoke each time.

Record: voice used (`bm_george` by default), subjective naturalness (1–5), any mispronunciations, time to first audio, and CPU/RAM during playback (Task Manager → Details). A browser test page cannot run here; this protocol is the verification step on the target machine.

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

## Android companion (Phase 05)

A mobile-first PWA at **`/m`** with its own shell — dashboard, chat, PC control, screen viewer and connection settings — not the desktop layout squeezed onto a phone.

### Install on Android

1. Make the PC reachable from the phone (same Wi-Fi, or Tailscale below).
2. Open Chrome at `http://<pc-ip>:3000/m`.
3. Chrome menu → **Install app** (or **Add to Home screen**). It opens standalone, with the E.D.I.T.H. icon and splash colour.
4. Pair it (next section).

The app has a service worker: the shell opens instantly and shows a real “offline” screen instead of the browser error page. API data is never cached.

### QR pairing

On the PC: **Settings → Mobile devices → Pair a phone**. A QR code and an 8-character manual code appear, valid for **3 minutes**. On the phone: **Scan QR code** (Chrome's `BarcodeDetector`) or type the code. The desktop shows the requesting device and waits for **Approve** — scanning alone grants nothing. On approval the phone redeems the offer once and receives a device token.

- Tokens are opaque, stored only as SHA-256 hashes, expire after 90 days, go stale after 30 days idle, and are revoked from the same panel.
- The QR secret is single-use and the offer is consumed atomically, so a replayed code fails.
- The phone stores the token in `localStorage` bound to the origin that issued it. A PWA cannot use the Android Keystore, so this is a revocable bearer token, not a hardware-backed key — revoke it if the phone is lost.
- Pairing, approval, connection and revocation events are written to `mobile_audit` and shown in the app.

### Home Wi-Fi

Use the addresses listed under **Settings → Mobile devices** (`http://192.168.x.x:3000/m`). DHCP moves addresses, so if the phone cannot connect after a router reboot, check the current address and open the app there. The app reconnects on its own after Wi-Fi drops and shows an offline banner meanwhile.

### Remote access with Tailscale

1. Install Tailscale on the PC and the phone, signed into the same tailnet.
2. Copy the PC's `100.x.y.z` address.
3. Open `http://100.x.y.z:3000/m` on the phone and pair once.

No port forwarding and no public tunnel: the server binds all interfaces but **rejects every off-machine request that lacks a paired device token**. A VPN changes the address, never the permission model. Requests arriving from another address cannot even mint a browser session.

### Wake-on-LAN

Set the PC's MAC address and a health URL in **Settings → Mobile devices**; optionally point at a relay.

- **Relay (recommended):** run `npm run wol:relay` (or `node scripts/wol-relay.mjs`) on an always-on device on the same LAN, with `WOL_RELAY_TOKEN`, and paste its URL and token into the settings.
- **Without a relay:** the PC can only send the packet itself, which cannot wake a powered-down machine. The UI says exactly that.
- After sending, the phone polls the health URL with a no-CORS request until the configured timeout. It reports *sent*, *online* or *timeout* — a sent packet is never reported as a started PC.
- Prerequisites: BIOS/UEFI wake-on-LAN, adapter “allow this device to wake the computer”, and Windows **Fast Startup disabled**. A VPN carries no broadcast, so remote wake requires the relay.

### Windows startup

**Settings → Mobile devices → Windows startup** writes one visible `HKCU\…\Run` value pointing at the installed app. It is not a service, nothing is hidden, and the toggle deletes it. When the server starts it records `pc_online` and notifies paired phones.

### Notifications

Alerts are raised by the running PWA through its service worker: pairing requests, approvals, PC startup, connection changes, task and reminder events. Delivery while the app is closed would need a push service or a native wrapper; this build deliberately adds neither and says so in the UI.

### Android app (APK)

The same companion also ships as a sideloadable APK, for phones where installing a PWA is awkward or where you want an icon that is not tied to a browser.

**Why Capacitor, not Tauri.** The Tauri Android target compiles a Rust `cdylib` per ABI and needs the NDK; the companion is a *client* of the PC's server, so there is no Rust code to run on the phone. [Capacitor 7](https://capacitorjs.com) gives a WebView shell built with the Android SDK alone, and the app stays a thin window onto the exact build the PC serves — no duplicated UI to drift.

**How it works.** `dev.edith.companion` opens on a bundled *connect* screen ([`android-shell/index.html`](android-shell/index.html)). It accepts `192.168.1.20`, `192.168.1.20:3000`, a Tailscale `100.x.y.z` address or any `http(s)` origin, probes `<origin>/api/mobile/info`, and only then navigates the WebView to `<origin>/m`. The probe runs through Capacitor's native HTTP client rather than a WebView `fetch`: the connect screen lives on the app's own secure `https://localhost` origin, so a `fetch` to a plain-HTTP PC is mixed content, and the PC rejects any request that carries a foreign `Origin` header. Native HTTP sends no origin at all. Failures are reported by kind — timeout, cleartext blocked, connection refused, DNS, TLS, HTTP status, wrong server — with the target URL and round-trip time under the message. The address is remembered; the phone keeps its paired device token on the PC's origin, so a reinstall of the app does not expose anything new and revoking on the PC still locks it out.

**Install.**

1. Download `edith-companion-<version>.apk` from the [latest release](https://github.com/mewo010/E.D.I.T.H/releases/latest).
2. Allow installs from that source when Android asks (the APK is not on Play).
3. Open **E.D.I.T.H.**, enter the PC address shown in **Settings → Mobile devices**, tap **Connect**.
4. Pair with the 8-character code, or with the QR code if the PC is served over HTTPS.

The shell requires Android 6.0 (API 23) and targets API 35. Permissions are `INTERNET` and `ACCESS_NETWORK_STATE`, plus `CAMERA` and `RECORD_AUDIO`, which are requested only when the page asks for them and can be denied without breaking the app.

**Build it yourself.**

```bash
# JDK 21 and Android SDK 35 (build-tools 35.0.0) are required
npm run android:icons     # regenerates launcher + splash art from public/edith.svg
npm run android:apk       # cap sync android && ./gradlew assembleRelease
# → android/app/build/outputs/apk/release/app-release.apk
```

`versionName` and `versionCode` come from `package.json` (1.2.3 → 100000 + 200 + 3), so an APK can never disagree with the release it is attached to; `EDITH_VERSION` and `EDITH_VERSION_CODE` override both for one-off builds.

**Signing.** Release builds are signed with a key read from `android/keystore.properties` (git-ignored) or from `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. With neither present the build still succeeds but signs with the debug key and says so — installable, but only one such build can ever be upgraded over another.

```bash
keytool -genkeypair -v -keystore ~/.edith-android/edith-release.jks \
  -alias edith -keyalg RSA -keysize 4096 -validity 10000 \
  -dname "CN=E.D.I.T.H., O=E.D.I.T.H., C=DE"
cp android/keystore.properties.example android/keystore.properties   # then fill it in
```

Never commit the keystore: `*.jks`, `*.keystore` and `android/keystore.properties` are in `.gitignore`. Keep a backup — losing it means future APKs cannot update an installed one, only replace it after an uninstall.

**Secure-context caveat.** Android only allows `getUserMedia` (microphone, camera) and `BarcodeDetector` on a *secure* origin. Over plain `http://192.168.x.x:3000` the APK therefore does everything except in-app voice input and QR scanning; use the manual pairing code, and serve the PC over HTTPS (`tailscale serve https / http://localhost:3000` → `https://<machine>.ts.net`) when you want to talk to it. The connect screen states this before you enter an address.

### Releasing installers to GitHub Releases

**Push to `main` and a release builds itself.** [`.github/workflows/release-desktop.yml`](.github/workflows/release-desktop.yml) runs on `windows-latest` and:

1. **Picks the version automatically** — the next patch after the highest existing `v*` tag (`v1.0.0` → `1.0.1`), or `package.json`'s version if nothing has been released yet.
2. **Writes the description automatically** — the release body is generated from the commits since the previous tag, plus the install instructions and a full-changelog link.
3. Writes that version into all three files (`package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`) and commits it back to `main` as `chore: release vX.Y.Z [skip ci]`, so the repository always matches the newest installer.
4. Runs `npm run typecheck` and `npm test`, builds the NSIS `.exe` and `.msi` on `x86_64-pc-windows-msvc`, publishes the GitHub Release with `SHA256SUMS.txt`, and keeps the installers as workflow artifacts.
5. Builds the Android APK in a dependent `Android APK` job (JDK 21 + SDK 35), verifies package name/version/signature with `aapt2` and `apksigner`, and uploads `edith-companion-X.Y.Z.apk` plus its `.sha256` to the same release. It signs with `ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD` repository secrets when they exist, and warns (debug signing) when they do not. The job also runs when the desktop job stops early because the release already exists, so an APK can be attached to an already-published version by re-running the workflow.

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
| GET | `/api/mobile/info` | Public desktop identity used by the pairing screen |
| POST | `/api/mobile/pairing/prepare` · `/complete` | Phone side of the pairing handshake (rate-limited, single use) |
| POST | `/api/mobile/pairing` · GET `/current` · POST `/:id/approve` · `/:id/deny` | Desktop side: create offer (QR + code), approve or refuse |
| GET/DELETE | `/api/mobile/devices[/:id]` | Paired devices and revocation |
| GET | `/api/mobile/status` · `/connection` · `/notifications` · `/audit` | Live PC state, transport class, alerts and pairing audit |
| POST | `/api/mobile/wake` | Send a magic packet (direct or through the relay); never claims success |
| GET | `/api/mobile/screenshot` | Authenticated capture returned as a data URL |
| GET/PUT | `/api/mobile/settings` | Wake-on-LAN, quick actions, startup and notification preferences |
| GET | `/api/mobile/relay-info` | LAN addresses and relay hint for setup |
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
tests/           node:test suites (calculator, crypto/validation, repo, tools,
                 speech, desktop, mobile pairing, Wake-on-LAN, connection)
scripts/         icon/PWA + Android art generators · version sync · sidecar
                 packager · WOL relay
public/          manifest.webmanifest · sw.js · PWA icon set
android/         Capacitor Android project (dev.edith.companion)
android-shell/   bundled "connect to your PC" screen shown by the APK
capacitor.config.ts  app id, allowed hosts, cleartext policy for the APK
```

## Testing

```bash
npm run typecheck   # strict TS across client + server
npm test            # 79 tests: calculator, encryption, redaction, secret
                    # detection, repos, tools, speech + local voice planning,
                    # desktop policy + file safeguards, permissions, voice
                    # state machine, device pairing, WOL packets, connection
                    # classification and the quick-action catalogue
npm run build       # production bundle
npm run sidecar:build  # package the desktop server; run it with
                       #   EDITH_DATA_DIR=/tmp/edith EDITH_STATIC_DIR=$PWD/dist \
                       #   NODE_ENV=production PORT=3100 ./src-tauri/binaries/edith-server-*
```

The test suites run against temporary SQLite files and never touch `data/edith.db`.

## Known limitations

- **The APK was built and verified here, but not installed on a phone.** `./gradlew assembleRelease` succeeds with JDK 21 + SDK 35, `apksigner` reports a valid signature and `aapt2` reports `dev.edith.companion` 1.0.5 (code 10005). No Android device or emulator was attached, so first launch, the connect screen on a real screen, WebView navigation to a LAN address, permission prompts, install/upgrade behaviour and Android 6–15 compatibility are **untested**. The connect screen was exercised in a desktop Chromium browser (probe → `/m` handoff) instead.
- **In the APK, in-app voice input and QR scanning need an HTTPS address** (Android blocks `getUserMedia`/`BarcodeDetector` on insecure origins); manual code pairing works over plain HTTP.
- **No Android hardware, microphone or Windows machine was available in this build environment.** The mobile PWA, service worker and pairing server flow are implemented and covered by automated tests; the UI was exercised in a desktop Chromium browser at a phone viewport, not installed on Android. Android installation, QR scanning, microphone permission, notifications, Wi-Fi/VPN switching and reconnection remain to be verified on a phone.
- **Tailscale was not installed here**, so the VPN path is documented and enforced (off-machine requests need a paired token) but not exercised over a real tailnet. Wake-on-LAN was verified at the packet level (byte-exact magic packet, relay endpoint) and by sending a real UDP broadcast on this network; actual BIOS/adapter wake behaviour needs the target PC.
- **The Windows startup toggle and the Win32 native operations were not run on Windows.** The Rust additions type-check for the Windows target; the registry entry and startup-to-phone notification need the installed app.
- **The local voice was not listened to in this environment** (no audio device in the sandbox). Normalisation, planning, style profiles, packaging and the offline model path are tested; naturalness, first-audio latency and CPU load must be measured with the manual listening test above.
- Notifications are raised by the running PWA. A closed app would require a push service or a native wrapper; neither is included, and no third-party service was added.
- Remote screenshots are returned as PNG data URLs, so each capture is memory- and bandwidth-heavy on a slow link; single-monitor capture is recommended. There is no remote-desktop streaming or remote input by design.
- The phone token is stored in `localStorage` (revocable, hashed server-side). Android Keystore-backed storage would need a native wrapper.
- Browser speech *recognition* still uses the platform service; the wake word and the neural voice are the local parts.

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
