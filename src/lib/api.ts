/**
 * Typed API client + SSE reader. All requests are same-origin and carry the
 * httpOnly session cookie; no credentials are ever read by the browser.
 */
import type {
  ActivityEntry,
  AiStatus,
  CollectPrefs,
  Conversation,
  DesktopApp,
  DesktopClipboardEntry,
  DesktopExecResult,
  DesktopPermissionLevel,
  DesktopPrefs,
  DesktopStatus,
  DesktopSystemMetrics,
  DesktopWindow,
  Memory,
  Message,
  NeuralVoice,
  NeuralVoiceProvider,
  Note,
  Project,
  Reminder,
  SearchResult,
  SessionInfo,
  SystemStatus,
  Task,
  ToolCallRecord,
  VoiceActivationStatus,
  VoiceStatus,
  VoiceStyle,
} from '@shared/types';

export type CredentialProvider = 'groq' | 'tavily' | 'brave' | 'openai_tts' | 'elevenlabs' | 'picovoice';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const payload = (data ?? {}) as { error?: string; code?: string };
    throw new ApiError(payload.error || `Request failed (${res.status})`, res.status, payload.code);
  }
  return data as T;
}

const json = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });
const patch = (body: unknown): RequestInit => ({ method: 'PATCH', body: JSON.stringify(body) });
const put = (body: unknown): RequestInit => ({ method: 'PUT', body: JSON.stringify(body) });
const del = (): RequestInit => ({ method: 'DELETE' });

export interface SettingsPayload {
  prefs: CollectPrefs;
  ai: AiStatus;
  credentials: Record<CredentialProvider, { configured: boolean; source: string; hint: string }>;
  voice: VoiceStatus;
  voiceActivation: VoiceActivationStatus;
  searchProvider: string | null;
  models: string[];
  defaultModel: string;
  environment: { production: boolean; version: string };
}

export const api = {
  status: () => request<SystemStatus>('/status'),
  activity: () => request<{ activity: ActivityEntry[] }>('/activity'),

  getSettings: () => request<SettingsPayload>('/settings'),
  saveSettings: (body: Partial<CollectPrefs>) => request<{ prefs: CollectPrefs }>('/settings', put(body)),
  setCredential: (provider: CredentialProvider, key: string) =>
    request<{ ok: boolean; test?: { ok: boolean; message: string; latencyMs: number; models?: string[] } }>(
      '/settings/credentials',
      json({ provider, key }),
    ),
  deleteCredential: (provider: string) => request<{ ok: boolean }>(`/settings/credentials/${provider}`, del()),
  testConnection: () =>
    request<{ ok: boolean; message: string; latencyMs: number; models?: string[]; checkedAt: string }>(
      '/settings/test-connection',
      json({}),
    ),
  models: () => request<{ models: string[] }>('/settings/models'),

  voiceStatus: () => request<VoiceStatus>('/voice/status'),
  voiceVoices: (provider: NeuralVoiceProvider) =>
    request<{ provider: NeuralVoiceProvider; voices: NeuralVoice[] }>(`/voice/voices?provider=${provider}`),

  sessions: () => request<{ sessions: SessionInfo[] }>('/sessions'),
  revokeSession: (id: string) => request<{ ok: boolean }>(`/sessions/${id}`, del()),

  conversations: () => request<{ conversations: Conversation[] }>('/conversations'),
  createConversation: (title?: string) => request<{ conversation: Conversation }>('/conversations', json({ title })),
  renameConversation: (id: string, title: string) =>
    request<{ conversation: Conversation }>(`/conversations/${id}`, patch({ title })),
  deleteConversation: (id: string) => request<{ ok: boolean }>(`/conversations/${id}`, del()),
  messages: (id: string) =>
    request<{ conversation: Conversation; messages: Message[] }>(`/conversations/${id}/messages`),
  deleteMessage: (conversationId: string, messageId: string) =>
    request<{ ok: boolean }>(`/conversations/${conversationId}/messages/${messageId}`, del()),

  memories: (search = '') =>
    request<{ memories: Memory[]; total: number }>(`/memories${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  addMemory: (body: { category: string; title: string; content: string; pinned?: boolean }) =>
    request<{ memory: Memory }>('/memories', json(body)),
  updateMemory: (id: string, body: Partial<Pick<Memory, 'category' | 'title' | 'content' | 'pinned'>>) =>
    request<{ memory: Memory }>(`/memories/${id}`, patch(body)),
  deleteMemory: (id: string) => request<{ ok: boolean }>(`/memories/${id}`, del()),

  tasks: (query = '') => request<{ tasks: Task[]; counts: { open: number; done: number } }>(`/tasks${query}`),
  addTask: (body: Partial<Task> & { title: string }) => request<{ task: Task }>('/tasks', json(body)),
  updateTask: (id: string, body: Partial<Task>) => request<{ task: Task }>(`/tasks/${id}`, patch(body)),
  deleteTask: (id: string) => request<{ ok: boolean }>(`/tasks/${id}`, del()),

  reminders: (all = false) => request<{ reminders: Reminder[] }>(`/reminders${all ? '?all=1' : ''}`),
  addReminder: (body: { title: string; notes?: string; remindAt: string }) =>
    request<{ reminder: Reminder }>('/reminders', json(body)),
  updateReminder: (id: string, body: Partial<Reminder>) =>
    request<{ reminder: Reminder }>(`/reminders/${id}`, patch(body)),
  deleteReminder: (id: string) => request<{ ok: boolean }>(`/reminders/${id}`, del()),

  notes: (search = '') =>
    request<{ notes: Note[] }>(`/notes${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  addNote: (body: { title: string; content?: string; tags?: string[]; projectId?: string | null }) =>
    request<{ note: Note }>('/notes', json(body)),
  updateNote: (id: string, body: Partial<Note>) => request<{ note: Note }>(`/notes/${id}`, patch(body)),
  deleteNote: (id: string) => request<{ ok: boolean }>(`/notes/${id}`, del()),

  projects: () => request<{ projects: Project[] }>('/projects'),
  addProject: (body: { name: string; description?: string }) =>
    request<{ project: Project }>('/projects', json(body)),
  updateProject: (id: string, body: Partial<Project>) =>
    request<{ project: Project }>(`/projects/${id}`, patch(body)),
  deleteProject: (id: string) => request<{ ok: boolean }>(`/projects/${id}`, del()),

  runTool: (tool: string, args: Record<string, unknown>) =>
    request<{ ok: boolean; summary: string; data: unknown }>('/tools/run', json({ tool, args })),

  webSearch: (q: string) =>
    request<{ results: SearchResult[]; provider: string }>(`/web/search?q=${encodeURIComponent(q)}`),
};

export interface SpeechChunk {
  blob: Blob;
  provider: string | null;
  voiceId: string | null;
  speedApplied: boolean;
}

/**
 * Request one synthesised chunk. Resolves with MP3 bytes; the caller owns the
 * object URL and playback so it can interrupt instantly.
 */
export async function speakChunk(
  body: {
    text: string;
    style?: VoiceStyle;
    provider?: NeuralVoiceProvider;
    voiceId?: string | null;
    speed?: number;
  },
  signal?: AbortSignal,
): Promise<SpeechChunk> {
  const res = await fetch('/api/voice/speech', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    let payload: { error?: string; code?: string } = {};
    try {
      payload = (await res.json()) as { error?: string; code?: string };
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(payload.error ?? `Speech request failed (${res.status})`, res.status, payload.code);
  }
  return {
    blob: await res.blob(),
    provider: res.headers.get('X-Voice-Provider'),
    voiceId: res.headers.get('X-Voice-Id'),
    speedApplied: res.headers.get('X-Voice-Speed-Applied') === '1',
  };
}

export interface ChatStreamHandlers {
  onMeta?: (e: { conversationId: string; truncated?: boolean }) => void;
  onText: (delta: string) => void;
  onToolStart?: (name: string, args: Record<string, unknown>) => void;
  onToolResult?: (record: ToolCallRecord) => void;
  onConfirm?: (req: { id: string; tool: string; args: Record<string, unknown>; description: string }) => void;
  onUsage?: (usage: { promptTokens: number; outputTokens: number }) => void;
  onDone: (e: { message: Message | null; interrupted?: boolean }) => void;
  onError: (e: { code: string; message: string }) => void;
}

async function readSse(res: Response, handlers: ChatStreamHandlers): Promise<void> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error('Streaming is not supported by this browser.');
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split(/\r?\n\r?\n/);
    buffer = chunks.pop() ?? '';
    for (const chunk of chunks) {
      const line = chunk
        .split(/\r?\n/)
        .find((l) => l.startsWith('data:'));
      if (!line) continue;
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(line.slice(5).trim()) as Record<string, unknown>;
      } catch {
        continue;
      }
      switch (event.t) {
        case 'meta':
          handlers.onMeta?.(event as unknown as { conversationId: string; truncated?: boolean });
          break;
        case 'text':
          handlers.onText(String(event.v ?? ''));
          break;
        case 'tool_start':
          handlers.onToolStart?.(String(event.name), (event.args as Record<string, unknown>) ?? {});
          break;
        case 'tool_result':
          handlers.onToolResult?.(event as unknown as ToolCallRecord);
          break;
        case 'confirm':
          handlers.onConfirm?.(event as unknown as { id: string; tool: string; args: Record<string, unknown>; description: string });
          break;
        case 'usage':
          handlers.onUsage?.(event as unknown as { promptTokens: number; outputTokens: number });
          break;
        case 'done':
          handlers.onDone(event as unknown as { message: Message | null; interrupted?: boolean });
          break;
        case 'error':
          handlers.onError({ code: String(event.code ?? 'error'), message: String(event.message ?? 'Unknown error') });
          break;
        default:
          break;
      }
    }
  }
}

async function postStream(
  path: string,
  body: unknown,
  handlers: ChatStreamHandlers,
  signal?: AbortSignal,
  token?: string | null,
) {
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const text = await res.text();
    let payload: { error?: string; code?: string } = {};
    try {
      payload = JSON.parse(text) as { error?: string; code?: string };
    } catch {
      /* non-JSON error */
    }
    handlers.onError({ code: payload.code ?? 'http_error', message: payload.error ?? `Request failed (${res.status})` });
    return;
  }
  await readSse(res, handlers);
}

export const streamChat = (
  body: { conversationId?: string; message?: string; voiceMode?: boolean; regenerateMessageId?: string },
  handlers: ChatStreamHandlers,
  signal?: AbortSignal,
  /** Paired phone token; omitted on the desktop, which uses the session cookie. */
  token?: string | null,
) => postStream('/chat', body, handlers, signal, token);

export const streamRegenerate = (
  conversationId: string,
  messageId: string,
  handlers: ChatStreamHandlers,
  signal?: AbortSignal,
) => postStream(`/conversations/${conversationId}/regenerate`, { regenerateMessageId: messageId }, handlers, signal);

export const streamDeveloper = async (
  body: { mode: string; language: string; code?: string; prompt: string },
  handlers: { onText: (d: string) => void; onDone: () => void; onError: (e: { message: string }) => void },
  signal?: AbortSignal,
) => {
  const res = await fetch('/api/developer/stream', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    handlers.onError({ message: payload.error ?? `Request failed (${res.status})` });
    return;
  }
  await readSse(res, {
    onText: handlers.onText,
    onDone: () => handlers.onDone(),
    onError: handlers.onError,
  });
};

export async function confirmTool(id: string, approved: boolean, reason?: string): Promise<void> {
  await request('/chat/confirm', json({ id, approved, reason }));
}

// ── PC control & wake word ────────────────────────────────────────────────

export interface WakeConfig extends VoiceActivationStatus {
  /** Public client key: Porcupine runs on-device and needs it in the browser. */
  accessKey: string | null;
  keywordBase64: string | null;
  phrase: string;
  sensitivity: number;
  enabled: boolean;
}

export const desktopApi = {
  status: () => request<DesktopStatus>('/desktop/status'),
  apps: () => request<{ apps: DesktopApp[]; hostConnected: boolean }>('/desktop/apps'),
  windows: () => request<{ windows: DesktopWindow[]; hostConnected: boolean }>('/desktop/windows'),
  system: () => request<DesktopSystemMetrics>('/desktop/system'),
  activity: () => request<{ activity: ActivityEntry[] }>('/desktop/activity'),
  execute: (op: string, args: Record<string, unknown> = {}, confirm = false) =>
    request<DesktopExecResult>('/desktop/execute', json({ op, args, confirm })),
  save: (patch: Partial<DesktopPrefs>) => request<DesktopStatus>('/desktop/settings', put(patch)),
  setPermission: (permissions: Record<string, DesktopPermissionLevel>) =>
    request<DesktopStatus>('/desktop/settings', put({ permissions })),
  addRoot: (path: string) => request<{ roots: DesktopStatus['roots'] }>('/desktop/roots', json({ path })),
  removeRoot: (path: string) =>
    request<{ roots: DesktopStatus['roots'] }>(`/desktop/roots?path=${encodeURIComponent(path)}`, del()),
  emergencyStop: () => request<DesktopStatus>('/desktop/emergency-stop', json({})),
  clearEmergencyStop: () => request<DesktopStatus>('/desktop/emergency-stop/clear', json({})),
  clipboardHistory: () =>
    request<{ entries: DesktopClipboardEntry[]; enabled: boolean }>('/desktop/clipboard/history'),
  clearClipboardHistory: () => request<{ cleared: number }>('/desktop/clipboard/history', del()),
  screenshotUrl: (id: string) => `/api/desktop/screenshots/${id}`,
};

/** Desktop-side mobile administration (session cookie, never a device token). */
export interface PairingPanelState {
  id: string;
  status: 'pending' | 'scanned' | 'approved' | 'consumed' | 'denied' | 'expired';
  code: string;
  createdAt: string;
  expiresAt: string;
  scannedAt: string | null;
  approvedAt: string | null;
  consumedAt: string | null;
  deviceName: string | null;
  devicePlatform: string | null;
  hostName: string;
}

export const mobilePanelApi = {
  createPairing: () =>
    request<{
      offer: { id: string; code: string; qr: string; qrImage: string | null; expiresAt: string; origin: string };
      state: PairingPanelState;
    }>('/mobile/pairing', json({})),
  currentPairing: () => request<{ pairing: PairingPanelState | null }>('/mobile/pairing/current'),
  approve: (id: string) => request<{ pairing: PairingPanelState }>(`/mobile/pairing/${id}/approve`, json({})),
  deny: (id: string) => request<{ pairing: PairingPanelState }>(`/mobile/pairing/${id}/deny`, json({})),
  devices: () => request<{ devices: import('@shared/mobile').MobileDevice[] }>('/mobile/devices'),
  revoke: (id: string) => request<{ ok: boolean }>(`/mobile/devices/${id}`, del()),
  settings: () =>
    request<{
      enabled: boolean;
      wolMac: string | null;
      wolBroadcast: string | null;
      wolPort: number;
      wolTimeoutMs: number;
      wolRelayUrl: string | null;
      pcHealthUrl: string | null;
      quickActions: string[];
      available: import('@shared/mobile').QuickAction[];
      notifyOnStartup: boolean;
      startupEnabled: boolean;
      relayTokenConfigured: boolean;
      wake: import('@shared/mobile').WakePrerequisites;
    }>('/mobile/settings'),
  saveSettings: (patch: Record<string, unknown>) => request<{ enabled: boolean; wake: import('@shared/mobile').WakePrerequisites }>('/mobile/settings', put(patch)),
  relayInfo: () =>
    request<{ hostName: string; addresses: { name: string; address: string }[]; port: number; origin: string }>(
      '/mobile/relay-info',
    ),
  audit: () =>
    request<{ entries: { id: string; event: string; detail: string; ip: string | null; createdAt: string }[] }>(
      '/mobile/audit',
    ),
  notifications: () =>
    request<{ notifications: import('@shared/mobile').MobileNotification[]; unread: number }>('/mobile/notifications'),
};

export const wakeApi = {
  config: () => request<WakeConfig>('/voice/wake'),
  saveKeyword: (file: string) => request<{ ok: boolean; bytes: number }>('/voice/wake/keyword', json({ file })),
  removeKeyword: () => request<{ ok: boolean }>('/voice/wake/keyword', del()),
};
