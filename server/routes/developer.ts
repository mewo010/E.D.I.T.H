/**
 * Developer workspace stream: code generation, explanation, debugging and review.
 * Generated code is never executed by the server.
 */
import { Router } from 'express';
import { z } from 'zod';
import { getPrefs, resolveApiKey, recordAiError, recordAiSuccess } from '../settings.js';
import { buildDeveloperInstruction } from '../ai/prompt.js';
import { GeminiError, runGemini } from '../ai/gemini.js';
import { historyToContents } from './chat.js';
import * as repo from '../repo.js';
import { activity } from '../security.js';

export const developerRouter = Router();

const schema = z.object({
  mode: z.enum(['generate', 'explain', 'debug', 'review', 'architecture']),
  language: z.string().max(40).default('typescript'),
  code: z.string().max(20000).optional(),
  prompt: z.string().min(1).max(6000),
});

const MODE_INSTRUCTIONS: Record<string, string> = {
  generate: 'Write complete, runnable code for the request.',
  explain: 'Explain the provided code: purpose, structure, key decisions and pitfalls.',
  debug: 'Diagnose the problem. Give the most likely root cause, the minimal fix, and how to verify it.',
  review: 'Review the code for correctness, security, performance and readability. Prioritise issues by severity.',
  architecture: 'Propose a concrete architecture with components, data flow, trade-offs and a staged implementation plan.',
};

developerRouter.post('/developer/stream', async (req, res) => {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a prompt (and code where relevant).' });
    return;
  }
  const apiKey = resolveApiKey('gemini_api_key', req.userId as string);
  if (!apiKey) {
    res.status(400).json({ error: 'Gemini is not configured. Add your API key in Settings → AI.' });
    return;
  }
  const prefs = getPrefs(req.userId as string);
  const { mode, language, code, prompt } = parsed.data;

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const controller = new AbortController();
  // See chat.ts: `req` 'close' fires as soon as the body is read, so abort only
  // when the response itself closes before completing.
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  const userText = [
    `Task: ${MODE_INSTRUCTIONS[mode]}`,
    `Language: ${language}`,
    code ? `\n\`\`\`${language}\n${code}\n\`\`\`\n` : '',
    prompt,
  ].join('\n');

  let text = '';
  try {
    const result = await runGemini({
      apiKey,
      model: prefs.ai.model,
      prefs: prefs.ai,
      contents: [{ role: 'user', parts: [{ text: userText }] }],
      systemInstruction: buildDeveloperInstruction(prefs, language),
      userId: req.userId as string,
      signal: controller.signal,
      enableTools: false,
      handlers: {
        onText: (delta) => {
          text += delta;
          res.write(`data: ${JSON.stringify({ t: 'text', v: delta })}\n\n`);
        },
        onToolStart: () => undefined,
        onToolResult: () => undefined,
        onConfirm: async () => ({ approved: false, reason: 'Developer mode does not run tools.' }),
      },
    });
    if (result.aborted) {
      res.write(`data: ${JSON.stringify({ t: 'done', interrupted: true })}\n\n`);
      res.end();
      return;
    }
    recordAiSuccess(req.userId as string);
    activity('developer', `Developer assist: ${mode} (${language})`);
    res.write(`data: ${JSON.stringify({ t: 'done', text })}\n\n`);
    res.end();
  } catch (error) {
    const message = error instanceof GeminiError ? error.message : `Unexpected error: ${(error as Error).message}`;
    recordAiError(message, req.userId as string);
    res.write(`data: ${JSON.stringify({ t: 'error', code: 'ai', message })}\n\n`);
    res.end();
  }
});

// Keep the import of historyToContents meaningful for future multi-turn dev sessions.
void historyToContents;
void repo;
