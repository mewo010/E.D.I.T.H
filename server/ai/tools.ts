/**
 * Tool architecture.
 *
 * Every tool declares a unique id, description, JSON schema for the model,
 * a zod validator, an execution function, a confirmation requirement and an
 * availability check. The backend validates every argument; the model can
 * never execute arbitrary commands.
 */
import { z } from 'zod';
import { db, LOCAL_USER_ID } from '../db.js';
import * as repo from '../repo.js';
import { evaluateExpression, formatNumber } from './calculator.js';
import { activeSearchProvider, webSearch } from './websearch.js';
import { getAiStatus, getPrefs } from '../settings.js';
import { DESKTOP_TOOLS } from '../desktop/tools.js';
import type { MemoryCategory, Priority, SearchResult } from '../../shared/types.js';

export interface ToolContext {
  userId: string;
}

export interface ToolResult {
  ok: boolean;
  summary: string;
  data: unknown;
  sources?: { title: string; url: string }[];
}

export interface JsonSchema {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
}

export interface ToolDefinition {
  id: string;
  name: string;
  description: string;
  parameters: JsonSchema;
  schema: z.ZodTypeAny;
  /** A boolean, or a predicate that inspects the validated-ish args and saved permissions. */
  requiresConfirmation?: boolean | ((ctx: ToolContext, args: Record<string, unknown>) => boolean);
  /** Availability gate; unavailable tools are not advertised to the model. */
  available: (ctx: ToolContext) => boolean;
  execute: (args: unknown, ctx: ToolContext) => Promise<ToolResult>;
}

const PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
const MEMORY_CATEGORIES = ['preference', 'fact', 'project', 'goal', 'other'] as const;

function isoOrNull(value?: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

const calculatorTool: ToolDefinition = {
  id: 'calculator',
  name: 'calculator',
  description:
    'Evaluate an arithmetic expression accurately. Supports + - * / % ^, parentheses, and functions sqrt, cbrt, abs, sin, cos, tan, asin, acos, atan, log (base 10), ln, exp, round, floor, ceil, sign. Constants: pi, e, tau. Use this instead of doing arithmetic in your head.',
  parameters: {
    type: 'object',
    properties: { expression: { type: 'string', description: 'Expression, e.g. "(1240 * 0.18) / 3"' } },
    required: ['expression'],
  },
  schema: z.object({ expression: z.string().min(1).max(500) }),
  available: () => true,
  async execute(args) {
    const { expression } = args as { expression: string };
    try {
      const value = evaluateExpression(expression);
      return { ok: true, summary: `${expression} = ${formatNumber(value)}`, data: { expression, result: value, formatted: formatNumber(value) } };
    } catch (error) {
      return { ok: false, summary: `Calculation failed: ${(error as Error).message}`, data: { error: (error as Error).message } };
    }
  },
};

const datetimeTool: ToolDefinition = {
  id: 'current_datetime',
  name: 'current_datetime',
  description: 'Get the current date and time, optionally in an IANA timezone (e.g. "Europe/London").',
  parameters: {
    type: 'object',
    properties: { timezone: { type: 'string', description: 'IANA timezone identifier; defaults to the server timezone.' } },
  },
  schema: z.object({ timezone: z.string().max(64).optional() }),
  available: () => true,
  async execute(args) {
    const { timezone } = args as { timezone?: string };
    const now = new Date();
    let iso = now.toISOString();
    let formatted = now.toString();
    let zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (timezone) {
      try {
        formatted = new Intl.DateTimeFormat('en-GB', {
          timeZone: timezone,
          dateStyle: 'full',
          timeStyle: 'long',
        }).format(now);
        zone = timezone;
        iso = now.toISOString();
      } catch {
        return { ok: false, summary: `Unknown timezone "${timezone}".`, data: { error: 'invalid_timezone' } };
      }
    }
    return { ok: true, summary: `${formatted} (${zone})`, data: { iso, formatted, timezone: zone } };
  },
};

const listTasksTool: ToolDefinition = {
  id: 'list_tasks',
  name: 'list_tasks',
  description: 'List the user\'s tasks, optionally filtered by status or project name.',
  parameters: {
    type: 'object',
    properties: {
      status: { type: 'string', enum: ['all', 'todo', 'in_progress', 'done'], description: 'Filter by status.' },
      project: { type: 'string', description: 'Filter by project name.' },
    },
  },
  schema: z.object({ status: z.enum(['all', 'todo', 'in_progress', 'done']).optional(), project: z.string().max(120).optional() }),
  available: () => true,
  async execute(args, ctx) {
    const { status, project } = args as { status?: string; project?: string };
    let projectId: string | undefined;
    if (project) {
      const projects = repo.listProjects(ctx.userId);
      projectId = projects.find((p) => p.name.toLowerCase().includes(project.toLowerCase()))?.id;
      if (!projectId) return { ok: false, summary: `No project matching "${project}".`, data: { error: 'project_not_found' } };
    }
    const tasks = repo.listTasks(ctx.userId, { status: status ?? 'all', projectId });
    return {
      ok: true,
      summary: tasks.length
        ? `${tasks.length} task(s): ${tasks.slice(0, 8).map((t) => `"${t.title}" [${t.status}${t.dueDate ? `, due ${t.dueDate.slice(0, 10)}` : ''}]`).join(', ')}`
        : 'No matching tasks.',
      data: tasks,
    };
  },
};

const createTaskTool: ToolDefinition = {
  id: 'create_task',
  name: 'create_task',
  description: 'Create a task in the productivity centre.',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Short task title.' },
      description: { type: 'string', description: 'Optional details.' },
      priority: { type: 'string', enum: PRIORITIES as unknown as string[], description: 'Task priority.' },
      due_date: { type: 'string', description: 'ISO date or date-time when the task is due.' },
    },
    required: ['title'],
  },
  schema: z.object({
    title: z.string().min(1).max(200),
    description: z.string().max(2000).optional(),
    priority: z.enum(PRIORITIES).optional(),
    due_date: z.string().max(40).optional(),
  }),
  available: () => true,
  async execute(args, ctx) {
    const a = args as { title: string; description?: string; priority?: Priority; due_date?: string };
    if (a.due_date && !isoOrNull(a.due_date)) {
      return { ok: false, summary: `"${a.due_date}" is not a valid date.`, data: { error: 'invalid_date' } };
    }
    const task = repo.createTask({
      title: a.title,
      description: a.description,
      priority: a.priority,
      dueDate: isoOrNull(a.due_date),
      userId: ctx.userId,
    });
    return { ok: true, summary: `Created task "${task.title}".`, data: task };
  },
};

const completeTaskTool: ToolDefinition = {
  id: 'complete_task',
  name: 'complete_task',
  description: 'Mark an open task as complete by task id or a distinctive part of its title.',
  parameters: {
    type: 'object',
    properties: { task: { type: 'string', description: 'Task id or title fragment.' } },
    required: ['task'],
  },
  schema: z.object({ task: z.string().min(1).max(200) }),
  available: () => true,
  async execute(args, ctx) {
    const { task: query } = args as { task: string };
    const found = repo.findTaskByQuery(query, ctx.userId);
    if (!found) return { ok: false, summary: `No open task matching "${query}".`, data: { error: 'not_found' } };
    if (found.status === 'done') return { ok: true, summary: `"${found.title}" was already complete.`, data: found };
    const updated = repo.updateTask(found.id, { status: 'done' }, ctx.userId);
    return { ok: true, summary: `Marked "${found.title}" as complete.`, data: updated };
  },
};

const createNoteTool: ToolDefinition = {
  id: 'create_note',
  name: 'create_note',
  description: 'Save a note with a title and Markdown content.',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Note title.' },
      content: { type: 'string', description: 'Note body (Markdown).' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags.' },
    },
    required: ['title', 'content'],
  },
  schema: z.object({
    title: z.string().min(1).max(200),
    content: z.string().max(20000),
    tags: z.array(z.string().max(30)).max(10).optional(),
  }),
  available: () => true,
  async execute(args, ctx) {
    const a = args as { title: string; content: string; tags?: string[] };
    const note = repo.createNote({ ...a, userId: ctx.userId });
    return { ok: true, summary: `Saved note "${note.title}".`, data: note };
  },
};

const searchNotesTool: ToolDefinition = {
  id: 'search_notes',
  name: 'search_notes',
  description: 'Search the user\'s notes by keyword. Returns matching titles and excerpts.',
  parameters: {
    type: 'object',
    properties: { query: { type: 'string', description: 'Keyword or phrase to search for.' } },
    required: ['query'],
  },
  schema: z.object({ query: z.string().min(1).max(200) }),
  available: () => true,
  async execute(args, ctx) {
    const { query } = args as { query: string };
    const notes = repo.listNotes(ctx.userId, query).slice(0, 8);
    return {
      ok: true,
      summary: notes.length ? `${notes.length} note(s) found for "${query}".` : `No notes matched "${query}".`,
      data: notes.map((n) => ({ id: n.id, title: n.title, excerpt: n.content.slice(0, 500), tags: n.tags })),
    };
  },
};

const saveMemoryTool: ToolDefinition = {
  id: 'save_memory',
  name: 'save_memory',
  description:
    'Propose saving a durable fact or preference to long-term memory. The user must approve it before it is stored. Never propose passwords, API keys or tokens.',
  parameters: {
    type: 'object',
    properties: {
      category: { type: 'string', enum: MEMORY_CATEGORIES as unknown as string[] },
      title: { type: 'string', description: 'Short label, e.g. "Preferred editor".' },
      content: { type: 'string', description: 'The fact or preference to remember.' },
    },
    required: ['category', 'title', 'content'],
  },
  schema: z.object({
    category: z.enum(MEMORY_CATEGORIES),
    title: z.string().min(1).max(160),
    content: z.string().min(1).max(1000),
  }),
  requiresConfirmation: true,
  available: () => true,
  async execute(args, ctx) {
    const a = args as { category: MemoryCategory; title: string; content: string };
    const memory = repo.createMemory({ ...a, source: 'assistant', userId: ctx.userId });
    return { ok: true, summary: `Saved memory "${memory.title}" (approved).`, data: memory };
  },
};

const searchMemoryTool: ToolDefinition = {
  id: 'search_memory',
  name: 'search_memory',
  description: 'Search previously saved long-term memory entries.',
  parameters: {
    type: 'object',
    properties: { query: { type: 'string', description: 'Keyword to search memory for.' } },
    required: ['query'],
  },
  schema: z.object({ query: z.string().min(1).max(200) }),
  available: (ctx) => getPrefs(ctx.userId).memory.autoRetrieve,
  async execute(args, ctx) {
    const { query } = args as { query: string };
    const memories = repo.listMemories(ctx.userId, query).slice(0, 10);
    return {
      ok: true,
      summary: memories.length ? `${memories.length} memory item(s) matched.` : 'No saved memory matched.',
      data: memories.map((m) => ({ category: m.category, title: m.title, content: m.content })),
    };
  },
};

const appStatusTool: ToolDefinition = {
  id: 'app_status',
  name: 'app_status',
  description: 'Read the real application status: AI configuration, task/note/memory counts and upcoming reminders.',
  parameters: { type: 'object', properties: {} },
  schema: z.object({}),
  available: () => true,
  async execute(_args, ctx) {
    const ai = getAiStatus(ctx.userId);
    const counts = repo.globalCounts(ctx.userId);
    const reminders = repo.listReminders(ctx.userId).slice(0, 5);
    return {
      ok: true,
      summary: `AI ${ai.configured ? `configured (${ai.model})` : 'not configured'}; ${counts.tasksOpen} open tasks, ${counts.notes} notes, ${counts.memories} memories.`,
      data: { ai, counts, upcomingReminders: reminders },
    };
  },
};

const webSearchTool: ToolDefinition = {
  id: 'web_search',
  name: 'web_search',
  description:
    'Search the live web and return titles, URLs and snippets. Use for current events or facts you are unsure about. Always cite the returned URLs.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Search query.' },
      max_results: { type: 'number', description: 'How many results to return (1-8).' },
    },
    required: ['query'],
  },
  schema: z.object({ query: z.string().min(2).max(400), max_results: z.number().min(1).max(8).optional() }),
  available: () => activeSearchProvider() !== null,
  async execute(args) {
    const { query, max_results } = args as { query: string; max_results?: number };
    try {
      const results: SearchResult[] = await webSearch(query, max_results ?? 5);
      return {
        ok: true,
        summary: `${results.length} result(s) for "${query}".`,
        data: results,
        sources: results.map((r) => ({ title: r.title, url: r.url })),
      };
    } catch (error) {
      return { ok: false, summary: (error as Error).message, data: { error: (error as Error).message } };
    }
  },
};

export const TOOLS: ToolDefinition[] = [
  calculatorTool,
  datetimeTool,
  listTasksTool,
  createTaskTool,
  completeTaskTool,
  createNoteTool,
  searchNotesTool,
  saveMemoryTool,
  searchMemoryTool,
  appStatusTool,
  webSearchTool,
  ...DESKTOP_TOOLS,
];

/** Resolve whether this call needs explicit human approval. */
export function needsConfirmation(
  tool: ToolDefinition,
  ctx: ToolContext,
  args: Record<string, unknown>,
): boolean {
  if (typeof tool.requiresConfirmation === 'function') return tool.requiresConfirmation(ctx, args);
  return !!tool.requiresConfirmation;
}

export function getTool(name: string): ToolDefinition | undefined {
  return TOOLS.find((t) => t.name === name);
}

export function availableTools(ctx: ToolContext = { userId: LOCAL_USER_ID }): ToolDefinition[] {
  return TOOLS.filter((t) => t.available(ctx));
}

/** OpenAI/Groq `tools` array for the currently available tools. */
export function openAiToolDefinitions(ctx: ToolContext = { userId: LOCAL_USER_ID }, enabled = true) {
  if (!enabled) return [];
  return availableTools(ctx).map((t) => ({
    type: 'function' as const,
    function: {
      name: t.name,
      description: t.description,
      // No-argument tools omit `parameters`; all providers accept that.
      ...(Object.keys(t.parameters.properties).length ? { parameters: t.parameters } : {}),
    },
  }));
}

export async function executeTool(
  name: string,
  rawArgs: unknown,
  ctx: ToolContext = { userId: LOCAL_USER_ID },
): Promise<ToolResult> {
  const tool = getTool(name);
  if (!tool) return { ok: false, summary: `Unknown tool "${name}".`, data: { error: 'unknown_tool' } };
  if (!tool.available(ctx)) return { ok: false, summary: `Tool "${name}" is not configured.`, data: { error: 'unavailable' } };
  const parsed = tool.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || 'args'}: ${i.message}`).join('; ');
    return { ok: false, summary: `Invalid arguments — ${issues}`, data: { error: 'validation_failed', issues } };
  }
  try {
    return await tool.execute(parsed.data, ctx);
  } catch (error) {
    return { ok: false, summary: `Tool "${name}" failed: ${(error as Error).message}`, data: { error: (error as Error).message } };
  }
}

/** User-facing tool catalogue (no secrets). */
export function toolCatalogue(ctx: ToolContext = { userId: LOCAL_USER_ID }) {
  return TOOLS.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    enabled: t.available(ctx),
    requiresConfirmation: typeof t.requiresConfirmation === 'function' ? true : !!t.requiresConfirmation,
  }));
}

export function logToolActivity(name: string, summary: string): void {
  db.prepare('INSERT INTO activity_logs (id, user_id, kind, message, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    crypto.randomUUID(),
    LOCAL_USER_ID,
    'tool',
    `${name}: ${summary}`.slice(0, 300),
    '{}',
    new Date().toISOString(),
  );
}
