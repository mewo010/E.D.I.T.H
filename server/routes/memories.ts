/** Long-term memory: inspect, search, edit, delete. Credentials are refused. */
import { Router } from 'express';
import { z } from 'zod';
import * as repo from '../repo.js';
import { activity } from '../security.js';
import { looksLikeSecret } from '../settings.js';

export const memoriesRouter = Router();

const category = z.enum(['preference', 'fact', 'project', 'goal', 'other']);

memoriesRouter.get('/memories', (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.slice(0, 100) : '';
  const memories = repo.listMemories(req.userId as string, search);
  res.json({ memories, total: memories.length });
});

memoriesRouter.post('/memories', (req, res) => {
  const schema = z.object({
    category: category.default('fact'),
    title: z.string().min(1).max(160),
    content: z.string().min(1).max(4000),
    pinned: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid memory.' });
    return;
  }
  if (looksLikeSecret(`${parsed.data.title} ${parsed.data.content}`)) {
    res.status(400).json({
      error: 'Memory refuses credential-like content. Store keys in Settings → AI, never in memory.',
    });
    return;
  }
  const memory = repo.createMemory({ ...parsed.data, source: 'user', userId: req.userId as string });
  activity('memory', `Saved memory "${memory.title}"`);
  res.status(201).json({ memory });
});

memoriesRouter.patch('/memories/:id', (req, res) => {
  const schema = z.object({
    category: category.optional(),
    title: z.string().min(1).max(160).optional(),
    content: z.string().min(1).max(4000).optional(),
    pinned: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid memory update.' });
    return;
  }
  if (parsed.data.content && looksLikeSecret(parsed.data.content)) {
    res.status(400).json({ error: 'Memory refuses credential-like content.' });
    return;
  }
  const updated = repo.updateMemory(req.params.id, parsed.data, req.userId as string);
  if (!updated) {
    res.status(404).json({ error: 'Memory not found.' });
    return;
  }
  res.json({ memory: updated });
});

memoriesRouter.delete('/memories/:id', (req, res) => {
  if (!repo.deleteMemory(req.params.id, req.userId as string)) {
    res.status(404).json({ error: 'Memory not found.' });
    return;
  }
  activity('memory', 'Deleted a memory');
  res.json({ ok: true });
});
