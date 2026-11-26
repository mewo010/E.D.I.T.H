/**
 * Chat streaming (SSE) with conversation persistence, regeneration, abort
 * handling and human-in-the-loop tool approval.
 */
import { Router } from 'express';
import { z } from 'zod';
import type { Request, Response } from 'express';
import * as repo from '../repo.js';
import { getPrefs, resolveApiKey, recordAiError, recordAiSuccess, looksLikeSecret } from '../settings.js';
import { buildSystemInstruction } from '../ai/prompt.js';
import { GeminiError, runGemini, type GeminiContent } from '../ai/gemini.js';
import { activity } from '../security.js';
import { redact } from '../config.js';
import type { Message } from '../../shared/types.js';

export const chatRouter = Router();

interface PendingConfirmation {
  resolve: (decision: { approved: boolean; reason?: string }) => void;
  timer: NodeJS.Timeout;
  userId: string;
}
const pendingConfirmations = new Map<string, PendingConfirmation>();

function send(res: Response, payload: Record<string, unknown>): void {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

/** Convert stored messages into alternating Gemini turns. */
export function historyToContents(messages: Message[]): GeminiContent[] {
  const contents: GeminiContent[] = [];
  for (const msg of messages) {
    const text = msg.content.trim();
    if (!text || (msg.role !== 'user' && msg.role !== 'assistant')) continue;
    const role: 'user' | 'model' = msg.role === 'user' ? 'user' : 'model';
    const last = contents[contents.length - 1];
    if (last && last.role === role) {
      last.parts[0].text = `${last.parts[0].text}\n\n${text}`;
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }
  return contents;
}

function titleFrom(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= 60) return clean || 'New conversation';
  return `${clean.slice(0, 57)}…`;
}

const streamBodySchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().min(1).max(8000).optional(),
  voiceMode: z.boolean().optional(),
  regenerateMessageId: z.string().uuid().optional(),
});

async function handleStream(req: Request, res: Response, mode: 'send' | 'regenerate'): Promise<void> {
  const userId = req.userId as string;
  const parsed = streamBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request.', issues: parsed.error.issues.map((i) => i.message) });
    return;
  }
  const body = parsed.data;

  const apiKey = resolveApiKey('gemini_api_key', userId);
  if (!apiKey) {
    res.status(400).json({
      error: 'Gemini is not configured. Add your API key in Settings → AI.',
      code: 'ai_not_configured',
    });
    return;
  }
  const prefs = getPrefs(userId);

  // Resolve conversation + prompt text
  let conversationId = body.conversationId ?? '';
  let prompt = body.message?.trim() ?? '';
  let truncated = false;

  if (mode === 'send') {
    if (!prompt) {
      res.status(400).json({ error: 'Message is empty.' });
      return;
    }
    if (looksLikeSecret(prompt)) {
      res.status(400).json({
        error: 'That message appears to contain a credential. Use Settings → AI to store keys securely instead.',
        code: 'secret_detected',
      });
      return;
    }
    if (conversationId) {
      if (!repo.getConversation(conversationId, userId)) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
    } else {
      const conv = repo.createConversation(titleFrom(prompt), userId);
      conversationId = conv.id;
    }
    repo.appendMessage({ conversationId, role: 'user', content: prompt });
    const conv = repo.getConversation(conversationId, userId);
    if (conv && conv.messageCount <= 1) repo.updateConversation(conversationId, { title: titleFrom(prompt) }, userId);
  } else {
    const messageId = body.regenerateMessageId;
    if (!messageId) {
      res.status(400).json({ error: 'regenerateMessageId is required.' });
      return;
    }
    const target = repo.getMessage(messageId);
    if (!target || target.conversationId !== conversationId) {
      res.status(404).json({ error: 'Message not found in this conversation.' });
      return;
    }
    // Find the user message that prompted it, then drop the assistant reply onward.
    const all = repo.listMessages(conversationId, userId);
    const index = all.findIndex((m) => m.id === messageId);
    const previousUser = all.slice(0, index).reverse().find((m) => m.role === 'user');
    if (!previousUser) {
      res.status(400).json({ error: 'No user message to regenerate from.' });
      return;
    }
    prompt = previousUser.content;
    repo.truncateFrom(conversationId, messageId);
    truncated = true;
  }

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  send(res, { t: 'meta', conversationId, truncated });

  const controller = new AbortController();
  // `req` emits 'close' as soon as its body has been read (Node 16+), which is
  // immediately here because express.json() already consumed it — listening
  // there aborted every generation before Gemini was even called. A response
  // 'close' only means the client went away when it has not completed.
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  const history = repo.conversationMessagesForContext(conversationId, 24);
  const contents = historyToContents(history);
  const systemInstruction = buildSystemInstruction(prefs, { voiceMode: body.voiceMode });
  let assistantText = '';

  try {
    const result = await runGemini({
      apiKey,
      model: prefs.ai.model,
      prefs: prefs.ai,
      contents,
      systemInstruction,
      userId,
      signal: controller.signal,
      enableTools: prefs.ai.enableTools,
      handlers: {
        onText(delta) {
          assistantText += delta;
          send(res, { t: 'text', v: delta });
        },
        onToolStart(name, args) {
          send(res, { t: 'tool_start', name, args });
        },
        onToolResult(record) {
          send(res, { t: 'tool_result', ...record });
        },
        async onConfirm(request) {
          const id = crypto.randomUUID();
          const decision = await new Promise<{ approved: boolean; reason?: string }>((resolve) => {
            const timer = setTimeout(() => {
              pendingConfirmations.delete(id);
              resolve({ approved: false, reason: 'Approval timed out.' });
            }, 90_000);
            pendingConfirmations.set(id, { resolve, timer, userId });
            send(res, { t: 'confirm', id, ...request });
          });
          return decision;
        },
      },
    });

    const finalText = result.text.trim();
    if (result.aborted) {
      const saved = finalText
        ? repo.appendMessage({
            conversationId,
            role: 'assistant',
            content: finalText,
            model: prefs.ai.model,
            toolCalls: result.toolCalls,
            interrupted: true,
          })
        : null;
      send(res, { t: 'done', interrupted: true, usage: result.usage, message: saved });
      res.end();
      return;
    }

    if (!finalText) {
      send(res, {
        t: 'error',
        code: 'empty_response',
        message: 'Gemini returned no text. The request may have been blocked; try rephrasing.',
      });
      res.end();
      return;
    }

    const saved = repo.appendMessage({
      conversationId,
      role: 'assistant',
      content: finalText,
      model: prefs.ai.model,
      toolCalls: result.toolCalls,
    });
    recordAiSuccess(userId);
    activity('chat', `Answered in conversation "${repo.getConversation(conversationId, userId)?.title ?? ''}"`, {
      conversationId,
      toolCalls: result.toolCalls.length,
    });
    send(res, { t: 'usage', ...result.usage });
    send(res, { t: 'done', message: saved, usage: result.usage });
    res.end();
  } catch (error) {
    const isGemini = error instanceof GeminiError;
    const message = isGemini ? error.message : `Unexpected error: ${redact((error as Error).message)}`;
    recordAiError(message, userId);
    activity('error', `Chat error: ${message.slice(0, 160)}`);
    if (assistantText.trim() && !truncated) {
      // Keep partial output so the user does not lose it, but flag the failure.
      repo.appendMessage({
        conversationId,
        role: 'assistant',
        content: assistantText.trim(),
        model: prefs.ai.model,
        interrupted: true,
        error: message.slice(0, 400),
      });
    }
    send(res, {
      t: 'error',
      code: isGemini ? error.code : 'internal',
      message,
    });
    res.end();
  } finally {
    for (const [id, pending] of pendingConfirmations) {
      if (pending.userId === userId) {
        clearTimeout(pending.timer);
        pendingConfirmations.delete(id);
      }
    }
  }
}

chatRouter.post('/chat', (req, res, next) => {
  handleStream(req, res, 'send').catch(next);
});

chatRouter.post('/conversations/:id/regenerate', (req, res, next) => {
  (async () => {
    if (!repo.getConversation(req.params.id, req.userId as string)) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    req.body = { ...(req.body ?? {}), conversationId: req.params.id };
    await handleStream(req, res, 'regenerate');
  })().catch(next);
});

chatRouter.post('/chat/confirm', (req, res) => {
  const schema = z.object({ id: z.string(), approved: z.boolean(), reason: z.string().max(300).optional() });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid confirmation payload.' });
    return;
  }
  const pending = pendingConfirmations.get(parsed.data.id);
  if (!pending || pending.userId !== req.userId) {
    res.status(404).json({ error: 'No pending approval with that id (it may have expired).' });
    return;
  }
  clearTimeout(pending.timer);
  pendingConfirmations.delete(parsed.data.id);
  pending.resolve({ approved: parsed.data.approved, reason: parsed.data.reason });
  res.json({ ok: true });
});
