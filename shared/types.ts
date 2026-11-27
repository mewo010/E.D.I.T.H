/**
 * Types shared between the E.D.I.T.H. server and web client.
 */

export type CoreState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'error';

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  pinned: boolean;
}

export interface ToolCallRecord {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  sources?: { title: string; url: string }[];
}

export interface Message {
  id: string;
  conversationId: string;
  role: MessageRole;
  content: string;
  createdAt: string;
  model: string | null;
  toolCalls: ToolCallRecord[];
  interrupted: boolean;
  error: string | null;
}

export interface Memory {
  id: string;
  category: MemoryCategory;
  title: string;
  content: string;
  source: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export type MemoryCategory = 'preference' | 'fact' | 'project' | 'goal' | 'other';

export type Priority = 'low' | 'medium' | 'high' | 'critical';

export interface Task {
  id: string;
  projectId: string | null;
  projectName?: string | null;
  title: string;
  description: string;
  priority: Priority;
  status: 'todo' | 'in_progress' | 'done';
  dueDate: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Reminder {
  id: string;
  title: string;
  notes: string;
  remindAt: string;
  dismissed: boolean;
  createdAt: string;
}

export interface Note {
  id: string;
  projectId: string | null;
  title: string;
  content: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  status: 'active' | 'paused' | 'completed';
  progress: number;
  createdAt: string;
  updatedAt: string;
  taskCount?: number;
  doneCount?: number;
}

export interface ActivityEntry {
  id: string;
  kind: string;
  message: string;
  createdAt: string;
}

export interface SessionInfo {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
  userAgent: string;
}

export interface AiStatus {
  configured: boolean;
  model: string;
  provider: 'groq';
  lastSuccessAt: string | null;
  lastError: string | null;
  keySource: 'settings' | 'environment' | 'none';
  usingEnvKey: boolean;
}

/**
 * `local` is the primary engine: on-device neural speech (Kokoro, WASM/CPU).
 * `auto` prefers it once its model is installed, then a configured legacy
 * provider, then the system voice.
 */
export type VoiceEngine = 'auto' | 'local' | 'neural' | 'browser';

/** Neural text-to-speech providers. Groq performs no speech synthesis. */
export type NeuralVoiceProvider = 'openai' | 'elevenlabs';

/** Delivery style applied to every spoken line. */
export type VoiceStyle = 'calm' | 'info' | 'success' | 'warning' | 'urgent';

export interface VoicePrefs {
  autoSpeak: boolean;
  rate: number;
  pitch: number;
  /** Playback gain, 0–1. Applies to neural audio and browser utterances. */
  volume: number;
  /** Browser (system) voice URI — the fallback engine. */
  voiceURI: string | null;
  language: string;
  /** `auto` uses a configured neural provider, else the system voice. */
  engine: VoiceEngine;
  provider: NeuralVoiceProvider;
  neuralVoiceId: string | null;
  /** Kokoro voice id for the local neural engine (British voices by default). */
  localVoice: string;
  /** Local model variant; only the quantised Kokoro 82M build is supported. */
  localModel: string;
  /** Set by the client once the model files are cached for offline use. */
  localInstalled: boolean;
  /** Extra silence inserted between spoken sentences, in milliseconds. */
  pauseMs: number;
  style: VoiceStyle;
  /** Synthesise sentence by sentence and start playback before the reply ends. */
  streamChunks: boolean;
  /** Local wake-word detection; off unless the operator enables it. */
  wakeEnabled: boolean;
  wakePhrase: string;
  /** Detection sensitivity, 0–1. */
  wakeSensitivity: number;
  /** True when a custom .ppn keyword model was uploaded for a non-built-in phrase. */
  wakeKeywordConfigured?: boolean;
  pushToTalkShortcut: string;
  /** Return to listening after every reply. */
  handsFree: boolean;
  /** Send a push-to-talk transcript without pressing enter. */
  autoSubmitTranscript: boolean;
  /** Speaking (or pressing push-to-talk) cancels playback. */
  interruptOnSpeech: boolean;
  /** Master microphone switch. When false every capture path stops. */
  microphoneEnabled: boolean;
  microphoneDeviceId: string | null;
}

export interface NeuralVoice {
  id: string;
  name: string;
  provider: NeuralVoiceProvider;
  description: string;
}

export interface VoiceProviderState {
  provider: NeuralVoiceProvider;
  name: string;
  configured: boolean;
  detail: string;
  /** Static catalogue for OpenAI; empty for ElevenLabs until a key exists. */
  voices: NeuralVoice[];
}

export interface LocalVoiceInfo {
  id: string;
  name: string;
  accent: string;
  gender: 'male' | 'female';
  description: string;
}

export interface LocalVoiceEngine {
  /** Engine id reported to the UI and stored in preferences. */
  id: 'kokoro';
  name: string;
  model: string;
  /** Download size of the quantised model, in bytes. */
  downloadBytes: number;
  requiresDownload: true;
  supportsOffline: true;
  runsOn: 'cpu';
  license: string;
  voices: LocalVoiceInfo[];
  detail: string;
}

export interface VoiceStatus {
  /** Which engine actually speaks now, given the saved preferences and keys. */
  activeEngine: 'local' | 'neural' | 'browser';
  activeProvider: NeuralVoiceProvider | null;
  providers: VoiceProviderState[];
  local: LocalVoiceEngine;
  styles: VoiceStyle[];
}

export interface GeneralPrefs {
  assistantName: string;
  userName: string;
  theme: 'dark' | 'midnight';
  reducedMotion: boolean;
  startupPage: 'dashboard' | 'chat';
  language: string;
  /** Cleared for first-run onboarding; the wizard sets it to true. */
  onboarded: boolean;
}

export interface AiPrefs {
  model: string;
  temperature: number;
  maxOutputTokens: number;
  topP: number;
  systemPersona: string;
  enableTools: boolean;
}

export interface MemoryPrefs {
  autoRetrieve: boolean;
  includeInPrompt: boolean;
  maxInjected: number;
}

export interface DesktopPrefs {
  /** Master switch for every PC-control operation. */
  enabled: boolean;
  /** Sticky stop: blocks every operation until the operator clears it. */
  emergencyStopped: boolean;
  /** Per-operation overrides; missing keys fall back to the policy defaults. */
  permissions: Record<string, DesktopPermissionLevel>;
  /** Extra approved folders beyond the defaults (Desktop, Documents, Downloads, Projects). */
  extraRoots: string[];
  /** Targets used by "prepare my development environment". */
  workspace: { apps: string[]; folders: string[]; urls: string[] };
  /** Opt-in clipboard history. Nothing is captured unless the user asks for it. */
  clipboardHistoryEnabled: boolean;
}

export interface MobilePrefs {
  /** Allow paired phones that arrive from a non-loopback address. */
  enabled: boolean;
  /** Wake-on-LAN target, checked and normalised by the server. */
  wolMac: string | null;
  wolBroadcast: string | null;
  wolPort: number;
  wolTimeoutMs: number;
  /** Always-on relay that can broadcast on the home network. */
  wolRelayUrl: string | null;
  /** Health endpoint polled by the phone to confirm the PC actually woke. */
  pcHealthUrl: string | null;
  quickActions: string[];
  notifyOnStartup: boolean;
  /** Mirrors the Windows Run-key autostart entry; the native layer owns the truth. */
  startupEnabled: boolean;
}

export interface CollectPrefs {
  general: GeneralPrefs;
  ai: AiPrefs;
  voice: VoicePrefs;
  memory: MemoryPrefs;
  desktop: DesktopPrefs;
  mobile: MobilePrefs;
}

export interface IntegrationState {
  provider: 'groq' | 'tavily' | 'brave' | 'openai_tts' | 'elevenlabs' | 'picovoice';
  name: string;
  configured: boolean;
  status: 'connected' | 'not_configured' | 'error';
  detail: string;
  lastCheckedAt: string | null;
}

export interface SystemStatus {
  server: { ok: boolean; uptimeSeconds: number; version: string; database: string };
  ai: AiStatus;
  desktop: DesktopStatus;
  counts: {
    conversations: number;
    messages: number;
    memories: number;
    tasksOpen: number;
    tasksDone: number;
    notes: number;
    remindersUpcoming: number;
    projects: number;
  };
  tools: { id: string; name: string; description: string; enabled: boolean; requiresConfirmation: boolean }[];
  integrations: IntegrationState[];
  activity: ActivityEntry[];
  serverTime: string;
}

export interface ChatDelta {
  t: 'meta' | 'text' | 'thinking' | 'tool_start' | 'tool_result' | 'confirm' | 'usage' | 'done' | 'error';
  [key: string]: unknown;
}

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  score?: number;
}

// ── Windows PC control ────────────────────────────────────────────────────

export type DesktopPermissionLevel = 'allow' | 'ask' | 'deny';

export type DesktopCategory = 'apps' | 'windows' | 'files' | 'clipboard' | 'screen' | 'system' | 'workspace';

export type DesktopRisk = 'read' | 'write' | 'destructive';

export interface DesktopOpMeta {
  op: string;
  label: string;
  category: DesktopCategory;
  risk: DesktopRisk;
  defaultPermission: DesktopPermissionLevel;
}

export interface DesktopHostInfo {
  /** A Tauri window is connected and can execute native operations. */
  connected: boolean;
  platform: string;
  /** Native layer version, e.g. "1.0.0". */
  version: string;
  capabilities: string[];
  lastSeenAt: string | null;
}

export interface DesktopRoot {
  id: string;
  label: string;
  path: string;
  exists: boolean;
}

export interface DesktopStatus {
  enabled: boolean;
  emergencyStopped: boolean;
  /** The server process itself runs on Windows. */
  nativePlatform: boolean;
  host: DesktopHostInfo;
  permissions: Record<string, DesktopPermissionLevel>;
  ops: DesktopOpMeta[];
  roots: DesktopRoot[];
  workspace: DesktopPrefs['workspace'];
  clipboardHistoryEnabled: boolean;
}

export interface DesktopApp {
  name: string;
  /** Absolute shortcut or executable path. */
  target: string;
  source: 'start-menu' | 'desktop' | 'custom';
}

export interface DesktopWindow {
  id: number;
  title: string;
  process: string;
  pid: number;
  minimized: boolean;
  maximized: boolean;
  rect: { x: number; y: number; width: number; height: number };
}

export interface DesktopProcessInfo {
  name: string;
  pid: number;
  memoryMb: number;
}

export interface DesktopSystemMetrics {
  os: { platform: string; release: string; version: string; arch: string; hostname: string };
  cpu: { usagePercent: number; cores: number; model: string; loadAverage: number[] };
  memory: { totalMb: number; usedMb: number; freeMb: number; usagePercent: number };
  uptimeSeconds: number;
  battery: { present: boolean; percent: number; charging: boolean; acConnected: boolean } | null;
  network: { connected: boolean; addresses: { name: string; address: string; family: string }[] };
  processes: { count: number; top: DesktopProcessInfo[] };
  capturedAt: string;
}

export interface DesktopClipboardEntry {
  id: string;
  text: string;
  createdAt: string;
  source: 'assistant' | 'user';
}

export interface DesktopExecResult {
  ok: boolean;
  op: string;
  summary: string;
  data: unknown;
}

export interface VoiceActivationStatus {
  /** Picovoice access key stored server-side, enabling client-side detection. */
  wakeConfigured: boolean;
  keywordKind: 'builtin' | 'custom';
  keywordFile: boolean;
  /** Reason the wake engine cannot start, when it cannot. */
  reason: string | null;
  provider: 'porcupine';
}

export interface DesktopScreenshot {
  id: string;
  url: string;
  width: number;
  height: number;
  createdAt: string;
  /** Present when the operator saved it to an approved folder. */
  savedPath?: string;
}
