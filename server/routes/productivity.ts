/** Tasks, reminders, notes and projects. */
import { Router } from 'express';
import { z } from 'zod';
import * as repo from '../repo.js';
import { activity } from '../security.js';

export const productivityRouter = Router();

const priority = z.enum(['low', 'medium', 'high', 'critical']);
const taskStatus = z.enum(['todo', 'in_progress', 'done']);
const isoDate = z
  .string()
  .max(40)
  .refine((v) => v === '' || !Number.isNaN(new Date(v).getTime()), 'Invalid date');

// ── Tasks ────────────────────────────────────────────────────────────────

productivityRouter.get('/tasks', (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : 'all';
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
  const search = typeof req.query.search === 'string' ? req.query.search.slice(0, 100) : undefined;
  res.json({ tasks: repo.listTasks(req.userId, { status, projectId, search }), counts: repo.taskCounts(req.userId) });
});

productivityRouter.post('/tasks', (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(200),
    description: z.string().max(2000).optional(),
    priority: priority.optional(),
    status: taskStatus.optional(),
    dueDate: isoDate.nullable().optional(),
    projectId: z.string().uuid().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid task.' });
    return;
  }
  const task = repo.createTask({
    ...parsed.data,
    dueDate: parsed.data.dueDate ? new Date(parsed.data.dueDate).toISOString() : null,
    userId: req.userId as string,
  });
  activity('task', `Created task "${task.title}"`);
  res.status(201).json({ task });
});

productivityRouter.patch('/tasks/:id', (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    priority: priority.optional(),
    status: taskStatus.optional(),
    dueDate: isoDate.nullable().optional(),
    projectId: z.string().uuid().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid task update.' });
    return;
  }
  const patch = {
    ...parsed.data,
    ...(parsed.data.dueDate !== undefined
      ? { dueDate: parsed.data.dueDate ? new Date(parsed.data.dueDate).toISOString() : null }
      : {}),
  };
  const updated = repo.updateTask(req.params.id, patch, req.userId as string);
  if (!updated) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  if (patch.status) activity('task', `Task "${updated.title}" → ${patch.status}`);
  res.json({ task: updated });
});

productivityRouter.delete('/tasks/:id', (req, res) => {
  if (!repo.deleteTask(req.params.id, req.userId as string)) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  activity('task', 'Deleted a task');
  res.json({ ok: true });
});

// ── Reminders ────────────────────────────────────────────────────────────

productivityRouter.get('/reminders', (req, res) => {
  const includeDismissed = req.query.all === '1';
  res.json({ reminders: repo.listReminders(req.userId, includeDismissed) });
});

productivityRouter.post('/reminders', (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(200),
    notes: z.string().max(1000).optional(),
    remindAt: isoDate,
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid reminder.' });
    return;
  }
  const when = new Date(parsed.data.remindAt);
  if (Number.isNaN(when.getTime())) {
    res.status(400).json({ error: 'Invalid reminder time.' });
    return;
  }
  const reminder = repo.createReminder({
    title: parsed.data.title,
    notes: parsed.data.notes,
    remindAt: when.toISOString(),
    userId: req.userId as string,
  });
  activity('reminder', `Created reminder "${reminder.title}"`);
  res.status(201).json({ reminder });
});

productivityRouter.patch('/reminders/:id', (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(200).optional(),
    notes: z.string().max(1000).optional(),
    remindAt: isoDate.optional(),
    dismissed: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid reminder update.' });
    return;
  }
  const updated = repo.updateReminder(
    req.params.id,
    {
      ...parsed.data,
      ...(parsed.data.remindAt ? { remindAt: new Date(parsed.data.remindAt).toISOString() } : {}),
    },
    req.userId as string,
  );
  if (!updated) {
    res.status(404).json({ error: 'Reminder not found.' });
    return;
  }
  res.json({ reminder: updated });
});

productivityRouter.delete('/reminders/:id', (req, res) => {
  if (!repo.deleteReminder(req.params.id, req.userId as string)) {
    res.status(404).json({ error: 'Reminder not found.' });
    return;
  }
  res.json({ ok: true });
});

// ── Notes ────────────────────────────────────────────────────────────────

productivityRouter.get('/notes', (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.slice(0, 100) : '';
  res.json({ notes: repo.listNotes(req.userId, search) });
});

productivityRouter.post('/notes', (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(200),
    content: z.string().max(20000).optional(),
    tags: z.array(z.string().max(30)).max(10).optional(),
    projectId: z.string().uuid().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid note.' });
    return;
  }
  const note = repo.createNote({ ...parsed.data, userId: req.userId as string });
  activity('note', `Created note "${note.title}"`);
  res.status(201).json({ note });
});

productivityRouter.patch('/notes/:id', (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(200).optional(),
    content: z.string().max(20000).optional(),
    tags: z.array(z.string().max(30)).max(10).optional(),
    projectId: z.string().uuid().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid note update.' });
    return;
  }
  const updated = repo.updateNote(req.params.id, parsed.data, req.userId as string);
  if (!updated) {
    res.status(404).json({ error: 'Note not found.' });
    return;
  }
  res.json({ note: updated });
});

productivityRouter.delete('/notes/:id', (req, res) => {
  if (!repo.deleteNote(req.params.id, req.userId as string)) {
    res.status(404).json({ error: 'Note not found.' });
    return;
  }
  activity('note', 'Deleted a note');
  res.json({ ok: true });
});

// ── Projects ─────────────────────────────────────────────────────────────

productivityRouter.get('/projects', (req, res) => {
  res.json({ projects: repo.listProjects(req.userId) });
});

productivityRouter.post('/projects', (req, res) => {
  const schema = z.object({
    name: z.string().min(1).max(160),
    description: z.string().max(2000).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid project.' });
    return;
  }
  const project = repo.createProject({ ...parsed.data, userId: req.userId as string });
  activity('project', `Created project "${project.name}"`);
  res.status(201).json({ project });
});

productivityRouter.patch('/projects/:id', (req, res) => {
  const schema = z.object({
    name: z.string().min(1).max(160).optional(),
    description: z.string().max(2000).optional(),
    status: z.enum(['active', 'paused', 'completed']).optional(),
    progress: z.number().min(0).max(100).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid project update.' });
    return;
  }
  const updated = repo.updateProject(req.params.id, parsed.data, req.userId as string);
  if (!updated) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  res.json({ project: updated });
});

productivityRouter.delete('/projects/:id', (req, res) => {
  if (!repo.deleteProject(req.params.id, req.userId as string)) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  activity('project', 'Deleted a project');
  res.json({ ok: true });
});
