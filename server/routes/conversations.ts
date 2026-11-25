/** Conversation and message management. */
import { Router } from 'express';
import { z } from 'zod';
import * as repo from '../repo.js';
import { activity } from '../security.js';

export const conversationsRouter = Router();

conversationsRouter.get('/conversations', (req, res) => {
  res.json({ conversations: repo.listConversations(req.userId) });
});

conversationsRouter.post('/conversations', (req, res) => {
  const schema = z.object({ title: z.string().max(120).optional() });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid title.' });
    return;
  }
  const conversation = repo.createConversation(parsed.data.title ?? 'New conversation', req.userId as string);
  res.status(201).json({ conversation });
});

conversationsRouter.get('/conversations/:id/messages', (req, res) => {
  const conversation = repo.getConversation(req.params.id, req.userId as string);
  if (!conversation) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  res.json({ conversation, messages: repo.listMessages(req.params.id, req.userId as string) });
});

conversationsRouter.patch('/conversations/:id', (req, res) => {
  const schema = z.object({ title: z.string().min(1).max(120).optional(), pinned: z.boolean().optional() });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid conversation update.' });
    return;
  }
  const updated = repo.updateConversation(req.params.id, parsed.data, req.userId as string);
  if (!updated) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  res.json({ conversation: updated });
});

conversationsRouter.delete('/conversations/:id', (req, res) => {
  const ok = repo.deleteConversation(req.params.id, req.userId as string);
  if (!ok) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  activity('conversation', 'Deleted a conversation');
  res.json({ ok: true });
});

conversationsRouter.delete('/conversations/:id/messages/:messageId', (req, res) => {
  const conversation = repo.getConversation(req.params.id, req.userId as string);
  const message = repo.getMessage(req.params.messageId);
  if (!conversation || !message || message.conversationId !== conversation.id) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  repo.deleteMessage(message.id);
  res.json({ ok: true });
});
