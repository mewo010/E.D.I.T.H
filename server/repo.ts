/**
 * Typed data access for every entity. Routes and AI tools share these helpers
 * so validation and ownership checks stay in one place.
 */
import crypto from 'node:crypto';
import { db, nowIso, LOCAL_USER_ID } from './db.js';
import type {
  ActivityEntry,
  Conversation,
  Memory,
  MemoryCategory,
  Message,
  Note,
  Priority,
  Project,
  Reminder,
  Task,
  ToolCallRecord,
} from '../shared/types.js';

const uid = () => crypto.randomUUID();

// ── Conversations & messages ─────────────────────────────────────────────

export function listConversations(userId = LOCAL_USER_ID): Conversation[] {
  const rows = db
    .prepare<[string], {
      id: string;
      title: string;
      pinned: number;
      created_at: string;
      updated_at: string;
      message_count: number;
    }>(
      `SELECT c.id, c.title, c.pinned, c.created_at, c.updated_at,
              (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
       FROM conversations c WHERE c.user_id = ?
       ORDER BY c.pinned DESC, c.updated_at DESC`,
    )
    .all(userId);
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    pinned: !!r.pinned,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    messageCount: r.message_count,
  }));
}

export function getConversation(id: string, userId = LOCAL_USER_ID): Conversation | null {
  const r = db
    .prepare<[string, string], { id: string; title: string; pinned: number; created_at: string; updated_at: string }>(
      'SELECT id, title, pinned, created_at, updated_at FROM conversations WHERE id = ? AND user_id = ?',
    )
    .get(id, userId);
  if (!r) return null;
  const count = db
    .prepare<[string], { c: number }>('SELECT COUNT(*) AS c FROM messages WHERE conversation_id = ?')
    .get(id);
  return {
    id: r.id,
    title: r.title,
    pinned: !!r.pinned,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    messageCount: count?.c ?? 0,
  };
}

export function createConversation(title: string, userId = LOCAL_USER_ID): Conversation {
  const id = uid();
  const now = nowIso();
  db.prepare(
    'INSERT INTO conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run(id, userId, title.slice(0, 120) || 'New conversation', now, now);
  return { id, title, pinned: false, createdAt: now, updatedAt: now, messageCount: 0 };
}

export function updateConversation(
  id: string,
  patch: { title?: string; pinned?: boolean },
  userId = LOCAL_USER_ID,
): Conversation | null {
  const existing = getConversation(id, userId);
  if (!existing) return null;
  db.prepare('UPDATE conversations SET title = ?, pinned = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    patch.title !== undefined ? patch.title.slice(0, 120) || 'Untitled' : existing.title,
    patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : existing.pinned ? 1 : 0,
    nowIso(),
    id,
    userId,
  );
  return getConversation(id, userId);
}

export function touchConversation(id: string): void {
  db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(nowIso(), id);
}

export function deleteConversation(id: string, userId = LOCAL_USER_ID): boolean {
  return db.prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  role: Message['role'];
  content: string;
  created_at: string;
  model: string | null;
  tool_calls: string;
  interrupted: number;
  error: string | null;
}

function mapMessage(r: MessageRow): Message {
  let toolCalls: ToolCallRecord[] = [];
  try {
    toolCalls = JSON.parse(r.tool_calls) as ToolCallRecord[];
  } catch {
    toolCalls = [];
  }
  return {
    id: r.id,
    conversationId: r.conversation_id,
    role: r.role,
    content: r.content,
    createdAt: r.created_at,
    model: r.model,
    toolCalls,
    interrupted: !!r.interrupted,
    error: r.error,
  };
}

export function listMessages(conversationId: string, userId = LOCAL_USER_ID): Message[] {
  if (!getConversation(conversationId, userId)) return [];
  const rows = db
    .prepare<[string], MessageRow>(
      `SELECT id, conversation_id, role, content, created_at, model, tool_calls, interrupted, error
       FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC`,
    )
    .all(conversationId);
  return rows.map(mapMessage);
}

export function getMessage(id: string): Message | null {
  const row = db
    .prepare<[string], MessageRow>(
      `SELECT id, conversation_id, role, content, created_at, model, tool_calls, interrupted, error
       FROM messages WHERE id = ?`,
    )
    .get(id);
  return row ? mapMessage(row) : null;
}

export function appendMessage(input: {
  conversationId: string;
  role: Message['role'];
  content: string;
  model?: string | null;
  toolCalls?: ToolCallRecord[];
  interrupted?: boolean;
  error?: string | null;
  createdAt?: string;
}): Message {
  const id = uid();
  const now = input.createdAt ?? nowIso();
  // ensure strictly increasing ordering even within the same millisecond
  db.prepare(
    `INSERT INTO messages (id, conversation_id, role, content, model, tool_calls, interrupted, error, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.conversationId,
    input.role,
    input.content,
    input.model ?? null,
    JSON.stringify(input.toolCalls ?? []),
    input.interrupted ? 1 : 0,
    input.error ?? null,
    now,
  );
  touchConversation(input.conversationId);
  return {
    id,
    conversationId: input.conversationId,
    role: input.role,
    content: input.content,
    createdAt: now,
    model: input.model ?? null,
    toolCalls: input.toolCalls ?? [],
    interrupted: !!input.interrupted,
    error: input.error ?? null,
  };
}

export function deleteMessage(id: string): void {
  db.prepare('DELETE FROM messages WHERE id = ?').run(id);
}

/** Remove the given assistant message and everything after it (for regenerate). */
export function truncateFrom(conversationId: string, messageId: string): void {
  const target = db
    .prepare<[string, string], { created_at: string; rowid: number }>(
      'SELECT created_at, rowid FROM messages WHERE id = ? AND conversation_id = ?',
    )
    .get(messageId, conversationId);
  if (!target) return;
  db.prepare('DELETE FROM messages WHERE conversation_id = ? AND rowid >= ?').run(conversationId, target.rowid);
}

export function conversationMessagesForContext(conversationId: string, limit = 24): Message[] {
  const rows = db
    .prepare<[string, number], MessageRow>(
      `SELECT id, conversation_id, role, content, created_at, model, tool_calls, interrupted, error
       FROM messages WHERE conversation_id = ? AND role IN ('user','assistant') AND error IS NULL
       ORDER BY rowid DESC LIMIT ?`,
    )
    .all(conversationId, limit);
  return rows.reverse().map(mapMessage);
}

// ── Memories ─────────────────────────────────────────────────────────────

interface MemoryRow {
  id: string;
  category: MemoryCategory;
  title: string;
  content: string;
  source: string;
  pinned: number;
  created_at: string;
  updated_at: string;
}

const mapMemory = (r: MemoryRow): Memory => ({
  id: r.id,
  category: r.category,
  title: r.title,
  content: r.content,
  source: r.source,
  pinned: !!r.pinned,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function listMemories(userId = LOCAL_USER_ID, search = ''): Memory[] {
  const like = `%${search.trim()}%`;
  const rows = search
    ? db
        .prepare<[string, string, string], MemoryRow>(
          `SELECT * FROM memories WHERE user_id = ? AND (title LIKE ? OR content LIKE ?)
           ORDER BY pinned DESC, updated_at DESC`,
        )
        .all(userId, like, like)
    : db
        .prepare<[string], MemoryRow>(
          'SELECT * FROM memories WHERE user_id = ? ORDER BY pinned DESC, updated_at DESC',
        )
        .all(userId);
  return rows.map(mapMemory);
}

export function createMemory(input: {
  category: MemoryCategory;
  title: string;
  content: string;
  source?: string;
  pinned?: boolean;
  userId?: string;
}): Memory {
  const id = uid();
  const now = nowIso();
  const userId = input.userId ?? LOCAL_USER_ID;
  db.prepare(
    `INSERT INTO memories (id, user_id, category, title, content, source, pinned, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    input.category,
    input.title.slice(0, 160),
    input.content.slice(0, 4000),
    (input.source ?? 'user').slice(0, 80),
    input.pinned ? 1 : 0,
    now,
    now,
  );
  return { id, category: input.category, title: input.title, content: input.content, source: input.source ?? 'user', pinned: !!input.pinned, createdAt: now, updatedAt: now };
}

export function updateMemory(
  id: string,
  patch: Partial<Pick<Memory, 'category' | 'title' | 'content' | 'pinned'>>,
  userId = LOCAL_USER_ID,
): Memory | null {
  const existing = db
    .prepare<[string, string], MemoryRow>('SELECT * FROM memories WHERE id = ? AND user_id = ?')
    .get(id, userId);
  if (!existing) return null;
  db.prepare(
    'UPDATE memories SET category = ?, title = ?, content = ?, pinned = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  ).run(
    patch.category ?? existing.category,
    (patch.title ?? existing.title).slice(0, 160),
    (patch.content ?? existing.content).slice(0, 4000),
    patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : existing.pinned,
    nowIso(),
    id,
    userId,
  );
  const row = db.prepare<[string], MemoryRow>('SELECT * FROM memories WHERE id = ?').get(id);
  return row ? mapMemory(row) : null;
}

export function deleteMemory(id: string, userId = LOCAL_USER_ID): boolean {
  return db.prepare('DELETE FROM memories WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}

export function countMemories(userId = LOCAL_USER_ID): number {
  return (
    db.prepare<[string], { c: number }>('SELECT COUNT(*) AS c FROM memories WHERE user_id = ?').get(userId)?.c ?? 0
  );
}

// ── Tasks ────────────────────────────────────────────────────────────────

interface TaskRow {
  id: string;
  project_id: string | null;
  project_name: string | null;
  title: string;
  description: string;
  priority: Priority;
  status: Task['status'];
  due_date: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

const mapTask = (r: TaskRow): Task => ({
  id: r.id,
  projectId: r.project_id,
  projectName: r.project_name,
  title: r.title,
  description: r.description,
  priority: r.priority,
  status: r.status,
  dueDate: r.due_date,
  completedAt: r.completed_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const TASK_SELECT = `SELECT t.id, t.project_id, p.name AS project_name, t.title, t.description, t.priority,
  t.status, t.due_date, t.completed_at, t.created_at, t.updated_at
  FROM tasks t LEFT JOIN projects p ON p.id = t.project_id`;

export function listTasks(
  userId = LOCAL_USER_ID,
  opts: { status?: string; projectId?: string; search?: string } = {},
): Task[] {
  const clauses = ['t.user_id = ?'];
  const params: unknown[] = [userId];
  if (opts.status && opts.status !== 'all') {
    clauses.push('t.status = ?');
    params.push(opts.status);
  }
  if (opts.projectId) {
    clauses.push('t.project_id = ?');
    params.push(opts.projectId);
  }
  if (opts.search) {
    clauses.push('(t.title LIKE ? OR t.description LIKE ?)');
    params.push(`%${opts.search}%`, `%${opts.search}%`);
  }
  const rows = db
    .prepare(
      `${TASK_SELECT} WHERE ${clauses.join(' AND ')}
       ORDER BY CASE t.status WHEN 'done' THEN 2 WHEN 'in_progress' THEN 0 ELSE 1 END,
                CASE t.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                t.due_date IS NULL, t.due_date ASC, t.created_at DESC`,
    )
    .all(...(params as string[])) as TaskRow[];
  return rows.map(mapTask);
}

export function getTask(id: string, userId = LOCAL_USER_ID): Task | null {
  const row = db.prepare<[string, string]>(`${TASK_SELECT} WHERE t.id = ? AND t.user_id = ?`).get(id, userId) as
    | TaskRow
    | undefined;
  return row ? mapTask(row) : null;
}

export function findTaskByQuery(query: string, userId = LOCAL_USER_ID): Task | null {
  const direct = getTask(query, userId);
  if (direct) return direct;
  const row = db
    .prepare<[string, string]>(
      `${TASK_SELECT} WHERE t.user_id = ? AND t.title LIKE ? AND t.status != 'done' ORDER BY t.created_at DESC LIMIT 1`,
    )
    .get(userId, `%${query}%`) as TaskRow | undefined;
  return row ? mapTask(row) : null;
}

export function createTask(input: {
  title: string;
  description?: string;
  priority?: Priority;
  status?: Task['status'];
  dueDate?: string | null;
  projectId?: string | null;
  userId?: string;
}): Task {
  const id = uid();
  const now = nowIso();
  const userId = input.userId ?? LOCAL_USER_ID;
  db.prepare(
    `INSERT INTO tasks (id, user_id, project_id, title, description, priority, status, due_date, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    input.projectId ?? null,
    input.title.slice(0, 200),
    (input.description ?? '').slice(0, 2000),
    input.priority ?? 'medium',
    input.status ?? 'todo',
    input.dueDate ?? null,
    now,
    now,
  );
  return getTask(id, userId) as Task;
}

export function updateTask(
  id: string,
  patch: Partial<Pick<Task, 'title' | 'description' | 'priority' | 'status' | 'dueDate' | 'projectId'>>,
  userId = LOCAL_USER_ID,
): Task | null {
  const existing = db
    .prepare<[string, string], { title: string; description: string; priority: Priority; status: Task['status']; due_date: string | null; project_id: string | null; completed_at: string | null }>(
      'SELECT title, description, priority, status, due_date, project_id, completed_at FROM tasks WHERE id = ? AND user_id = ?',
    )
    .get(id, userId);
  if (!existing) return null;
  const status = patch.status ?? existing.status;
  db.prepare(
    `UPDATE tasks SET title = ?, description = ?, priority = ?, status = ?, due_date = ?, project_id = ?,
       completed_at = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
  ).run(
    (patch.title ?? existing.title).slice(0, 200),
    (patch.description ?? existing.description).slice(0, 2000),
    patch.priority ?? existing.priority,
    status,
    patch.dueDate !== undefined ? patch.dueDate : existing.due_date,
    patch.projectId !== undefined ? patch.projectId : existing.project_id,
    status === 'done' ? (existing.completed_at ?? nowIso()) : null,
    nowIso(),
    id,
    userId,
  );
  return getTask(id, userId);
}

export function deleteTask(id: string, userId = LOCAL_USER_ID): boolean {
  return db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}

export function taskCounts(userId = LOCAL_USER_ID): { open: number; done: number } {
  const row = db
    .prepare<[string], { open: number; done: number }>(
      `SELECT SUM(CASE WHEN status != 'done' THEN 1 ELSE 0 END) AS open,
              SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done
       FROM tasks WHERE user_id = ?`,
    )
    .get(userId);
  return { open: row?.open ?? 0, done: row?.done ?? 0 };
}

// ── Reminders ────────────────────────────────────────────────────────────

interface ReminderRow {
  id: string;
  title: string;
  notes: string;
  remind_at: string;
  dismissed: number;
  created_at: string;
}

const mapReminder = (r: ReminderRow): Reminder => ({
  id: r.id,
  title: r.title,
  notes: r.notes,
  remindAt: r.remind_at,
  dismissed: !!r.dismissed,
  createdAt: r.created_at,
});

export function listReminders(userId = LOCAL_USER_ID, includeDismissed = false): Reminder[] {
  const rows = db
    .prepare<[string], ReminderRow>(
      `SELECT id, title, notes, remind_at, dismissed, created_at FROM reminders
       WHERE user_id = ? ${includeDismissed ? '' : 'AND dismissed = 0'}
       ORDER BY remind_at ASC`,
    )
    .all(userId);
  return rows.map(mapReminder);
}

export function createReminder(input: { title: string; notes?: string; remindAt: string; userId?: string }): Reminder {
  const id = uid();
  const userId = input.userId ?? LOCAL_USER_ID;
  db.prepare(
    'INSERT INTO reminders (id, user_id, title, notes, remind_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, userId, input.title.slice(0, 200), (input.notes ?? '').slice(0, 1000), input.remindAt, nowIso());
  const row = db
    .prepare<[string], ReminderRow>(
      'SELECT id, title, notes, remind_at, dismissed, created_at FROM reminders WHERE id = ?',
    )
    .get(id);
  return mapReminder(row as ReminderRow);
}

export function updateReminder(
  id: string,
  patch: { title?: string; notes?: string; remindAt?: string; dismissed?: boolean },
  userId = LOCAL_USER_ID,
): Reminder | null {
  const existing = db
    .prepare<[string, string], ReminderRow>(
      'SELECT id, title, notes, remind_at, dismissed, created_at FROM reminders WHERE id = ? AND user_id = ?',
    )
    .get(id, userId);
  if (!existing) return null;
  db.prepare('UPDATE reminders SET title = ?, notes = ?, remind_at = ?, dismissed = ? WHERE id = ? AND user_id = ?').run(
    (patch.title ?? existing.title).slice(0, 200),
    (patch.notes ?? existing.notes).slice(0, 1000),
    patch.remindAt ?? existing.remind_at,
    patch.dismissed !== undefined ? (patch.dismissed ? 1 : 0) : existing.dismissed,
    id,
    userId,
  );
  const row = db
    .prepare<[string], ReminderRow>(
      'SELECT id, title, notes, remind_at, dismissed, created_at FROM reminders WHERE id = ?',
    )
    .get(id);
  return row ? mapReminder(row) : null;
}

export function deleteReminder(id: string, userId = LOCAL_USER_ID): boolean {
  return db.prepare('DELETE FROM reminders WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}

export function upcomingReminderCount(userId = LOCAL_USER_ID): number {
  return (
    db
      .prepare<[string], { c: number }>(
        'SELECT COUNT(*) AS c FROM reminders WHERE user_id = ? AND dismissed = 0',
      )
      .get(userId)?.c ?? 0
  );
}

// ── Notes ────────────────────────────────────────────────────────────────

interface NoteRow {
  id: string;
  project_id: string | null;
  title: string;
  content: string;
  tags: string;
  created_at: string;
  updated_at: string;
}

function parseTags(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === 'string') : [];
  } catch {
    return [];
  }
}

function mapNote(r: NoteRow): Note {
  const tags = parseTags(r.tags);
  return {
    id: r.id,
    projectId: r.project_id,
    title: r.title,
    content: r.content,
    tags,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listNotes(userId = LOCAL_USER_ID, search = ''): Note[] {
  const like = `%${search.trim()}%`;
  const rows = search
    ? db
        .prepare<[string, string, string], NoteRow>(
          `SELECT * FROM notes WHERE user_id = ? AND (title LIKE ? OR content LIKE ?) ORDER BY updated_at DESC`,
        )
        .all(userId, like, like)
    : db
        .prepare<[string], NoteRow>('SELECT * FROM notes WHERE user_id = ? ORDER BY updated_at DESC')
        .all(userId);
  return rows.map(mapNote);
}

export function createNote(input: {
  title: string;
  content?: string;
  tags?: string[];
  projectId?: string | null;
  userId?: string;
}): Note {
  const id = uid();
  const now = nowIso();
  const userId = input.userId ?? LOCAL_USER_ID;
  db.prepare(
    'INSERT INTO notes (id, user_id, project_id, title, content, tags, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    id,
    userId,
    input.projectId ?? null,
    input.title.slice(0, 200),
    (input.content ?? '').slice(0, 20000),
    JSON.stringify((input.tags ?? []).slice(0, 10)),
    now,
    now,
  );
  const row = db.prepare<[string], NoteRow>('SELECT * FROM notes WHERE id = ?').get(id);
  return mapNote(row as NoteRow);
}

export function updateNote(
  id: string,
  patch: { title?: string; content?: string; tags?: string[]; projectId?: string | null },
  userId = LOCAL_USER_ID,
): Note | null {
  const existing = db
    .prepare<[string, string], NoteRow>('SELECT * FROM notes WHERE id = ? AND user_id = ?')
    .get(id, userId);
  if (!existing) return null;
  db.prepare('UPDATE notes SET title = ?, content = ?, tags = ?, project_id = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    (patch.title ?? existing.title).slice(0, 200),
    (patch.content ?? existing.content).slice(0, 20000),
    JSON.stringify(patch.tags ?? parseTags(existing.tags)),
    patch.projectId !== undefined ? patch.projectId : existing.project_id,
    nowIso(),
    id,
    userId,
  );
  const row = db.prepare<[string], NoteRow>('SELECT * FROM notes WHERE id = ?').get(id);
  return row ? mapNote(row) : null;
}

export function deleteNote(id: string, userId = LOCAL_USER_ID): boolean {
  return db.prepare('DELETE FROM notes WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}

export function noteCount(userId = LOCAL_USER_ID): number {
  return db.prepare<[string], { c: number }>('SELECT COUNT(*) AS c FROM notes WHERE user_id = ?').get(userId)?.c ?? 0;
}

// ── Projects ─────────────────────────────────────────────────────────────

interface ProjectRow {
  id: string;
  name: string;
  description: string;
  status: Project['status'];
  progress: number;
  created_at: string;
  updated_at: string;
  task_count: number;
  done_count: number;
}

const mapProject = (r: ProjectRow): Project => ({
  id: r.id,
  name: r.name,
  description: r.description,
  status: r.status,
  progress: r.progress,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  taskCount: r.task_count,
  doneCount: r.done_count,
});

const PROJECT_SELECT = `SELECT p.id, p.name, p.description, p.status, p.progress, p.created_at, p.updated_at,
  (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS task_count,
  (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') AS done_count
  FROM projects p`;

export function listProjects(userId = LOCAL_USER_ID): Project[] {
  const rows = db
    .prepare<[string], ProjectRow>(`${PROJECT_SELECT} WHERE p.user_id = ? ORDER BY p.updated_at DESC`)
    .all(userId);
  return rows.map(mapProject);
}

export function createProject(input: { name: string; description?: string; userId?: string }): Project {
  const id = uid();
  const now = nowIso();
  const userId = input.userId ?? LOCAL_USER_ID;
  db.prepare(
    'INSERT INTO projects (id, user_id, name, description, status, progress, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, userId, input.name.slice(0, 160), (input.description ?? '').slice(0, 2000), 'active', 0, now, now);
  const row = db.prepare<[string]>(`${PROJECT_SELECT} WHERE p.id = ?`).get(id) as ProjectRow;
  return mapProject(row);
}

export function updateProject(
  id: string,
  patch: { name?: string; description?: string; status?: Project['status']; progress?: number },
  userId = LOCAL_USER_ID,
): Project | null {
  const existing = db
    .prepare<[string, string], ProjectRow>(`${PROJECT_SELECT} WHERE p.id = ? AND p.user_id = ?`)
    .get(id, userId);
  if (!existing) return null;
  db.prepare(
    'UPDATE projects SET name = ?, description = ?, status = ?, progress = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  ).run(
    (patch.name ?? existing.name).slice(0, 160),
    (patch.description ?? existing.description).slice(0, 2000),
    patch.status ?? existing.status,
    Math.min(100, Math.max(0, Math.round(patch.progress ?? existing.progress))),
    nowIso(),
    id,
    userId,
  );
  const row = db.prepare<[string]>(`${PROJECT_SELECT} WHERE p.id = ?`).get(id) as ProjectRow;
  return mapProject(row);
}

export function deleteProject(id: string, userId = LOCAL_USER_ID): boolean {
  return db.prepare('DELETE FROM projects WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}

// ── Activity ─────────────────────────────────────────────────────────────

export function recentActivity(userId = LOCAL_USER_ID, limit = 12): ActivityEntry[] {
  return db
    .prepare<[string, number], { id: string; kind: string; message: string; created_at: string }>(
      'SELECT id, kind, message, created_at FROM activity_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
    )
    .all(userId, limit)
    .map((r) => ({ id: r.id, kind: r.kind, message: r.message, createdAt: r.created_at }));
}

export function globalCounts(userId = LOCAL_USER_ID) {
  const conversations =
    db.prepare<[string], { c: number }>('SELECT COUNT(*) AS c FROM conversations WHERE user_id = ?').get(userId)?.c ?? 0;
  const messages =
    db
      .prepare<[string], { c: number }>(
        'SELECT COUNT(*) AS c FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.user_id = ?',
      )
      .get(userId)?.c ?? 0;
  const projects =
    db.prepare<[string], { c: number }>('SELECT COUNT(*) AS c FROM projects WHERE user_id = ?').get(userId)?.c ?? 0;
  return {
    conversations,
    messages,
    memories: countMemories(userId),
    tasksOpen: taskCounts(userId).open,
    tasksDone: taskCounts(userId).done,
    notes: noteCount(userId),
    remindersUpcoming: upcomingReminderCount(userId),
    projects,
  };
}
