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

export interface VoicePrefs {
  autoSpeak: boolean;
  rate: number;
  pitch: number;
  voiceURI: string | null;
  language: string;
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

export interface CollectPrefs {
  general: GeneralPrefs;
  ai: AiPrefs;
  voice: VoicePrefs;
  memory: MemoryPrefs;
}

export interface IntegrationState {
  provider: 'groq' | 'tavily' | 'brave';
  name: string;
  configured: boolean;
  status: 'connected' | 'not_configured' | 'error';
  detail: string;
  lastCheckedAt: string | null;
}

export interface SystemStatus {
  server: { ok: boolean; uptimeSeconds: number; version: string; database: string };
  ai: AiStatus;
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
