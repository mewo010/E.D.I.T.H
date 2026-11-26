/**
 * Groq integration (server-only).
 *
 * Groq exposes an OpenAI-compatible REST API, so this client speaks plain
 * `/chat/completions` with SSE streaming, `tools` in OpenAI format and a
 * bounded multi-round tool loop. The API key never leaves this process.
 */
import { GROQ_BASE, RETRYABLE_STATUS, redact } from '../config.js';
import type { AiPrefs, ToolCallRecord } from '../../shared/types.js';
import { executeTool, getTool, logToolActivity, needsConfirmation, openAiToolDefinitions } from './tools.js';

export interface GroqToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface GroqMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: GroqToolCall[];
  tool_call_id?: string;
  name?: string;
}

export class GroqError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'GroqError';
    this.status = status;
    this.code = code;
  }
}

function friendlyError(status: number, raw: string, model: string): GroqError {
  let apiMessage = '';
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } | string };
    apiMessage = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message ?? '';
  } catch {
    apiMessage = raw.slice(0, 300);
  }
  const safe = redact(apiMessage).replace(/\s+/g, ' ').trim();
  switch (status) {
    case 400:
      return new GroqError(`Groq rejected the request: ${safe || 'invalid argument'}.`, 400, 'invalid_request');
    case 401:
      return new GroqError('Groq rejected the API key. Check Settings → AI.', 401, 'auth');
    case 403:
      return new GroqError('Groq denied access to this model for the current key.', 403, 'auth');
    case 404:
      return new GroqError(
        `Model "${model}" is not available to this Groq key. Choose a different model in Settings → AI.`,
        404,
        'model_not_found',
      );
    case 413:
      return new GroqError('This conversation is too large for the selected model. Start a new chat or pick a model with a larger context window.', 413, 'context_too_large');
    case 429:
      return new GroqError(
        `Groq rate limit reached${safe ? `: ${safe}` : '.'} Wait a moment and retry, or check your plan limits.`,
        429,
        'rate_limited',
      );
    case 500:
    case 502:
    case 503:
    case 504:
      return new GroqError('Groq is temporarily unavailable. Please retry shortly.', status, 'upstream_unavailable');
    default:
      return new GroqError(`Groq request failed (${status})${safe ? `: ${safe}` : ''}.`, status, 'upstream_error');
  }
}

function isAbortError(error: unknown): boolean {
  return (error as Error)?.name === 'AbortError';
}

const MAX_ATTEMPTS = 3;
const MAX_BACKOFF_MS = 8_000;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Retry only transient failures (429 / 500 / 502 / 503 / 504 and network
 * errors) with exponential backoff and jitter. A bad key or an unknown model
 * is returned immediately instead of being retried.
 */
async function fetchGroq(
  url: string,
  init: RequestInit,
  options: { signal?: AbortSignal; attempts?: number },
): Promise<Response> {
  const attempts = options.attempts ?? MAX_ATTEMPTS;
  let lastNetworkError: Error | null = null;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    let retryAfterMs: number | undefined;
    try {
      const response = await fetch(url, { ...init, signal: options.signal });
      if (!RETRYABLE_STATUS.has(response.status)) return response;
      if (attempt === attempts) return response;
      await response.text().catch(() => '');
      const header = Number(response.headers.get('retry-after'));
      if (Number.isFinite(header) && header > 0) retryAfterMs = Math.min(header * 1000, 10_000);
    } catch (error) {
      if (isAbortError(error)) throw error;
      lastNetworkError = error as Error;
      if (attempt === attempts) {
        throw new GroqError(`Network error contacting Groq: ${redact((error as Error).message)}`, 0, 'network');
      }
    }
    const backoff =
      retryAfterMs ?? Math.min(MAX_BACKOFF_MS, 700 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 250);
    console.warn(`[groq] request failed transiently; retrying in ${backoff}ms (attempt ${attempt + 1}/${attempts})`);
    await sleep(backoff, options.signal);
  }

  throw new GroqError(
    `Network error contacting Groq: ${redact(lastNetworkError?.message ?? 'unknown error')}`,
    0,
    'network',
  );
}

async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop() ?? '';
    for (const event of events) {
      const dataLines = event
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim());
      if (dataLines.length) yield dataLines.join('\n');
    }
  }
  if (buffer.trim().startsWith('data:')) yield buffer.trim().slice(5).trim();
}

export interface GroqRunResult {
  text: string;
  toolCalls: ToolCallRecord[];
  usage: { promptTokens: number; outputTokens: number };
  aborted: boolean;
}

export interface GroqHandlers {
  onText: (delta: string) => void;
  onToolStart: (name: string, args: Record<string, unknown>) => void;
  onToolResult: (record: ToolCallRecord) => void;
  /** Must resolve user approval for confirmation-gated tools. */
  onConfirm: (request: {
    tool: string;
    args: Record<string, unknown>;
    description: string;
  }) => Promise<{ approved: boolean; reason?: string }>;
}

export interface GroqRunOptions {
  apiKey: string;
  model: string;
  prefs: AiPrefs;
  messages: GroqMessage[];
  systemInstruction: string;
  userId: string;
  signal?: AbortSignal;
  handlers: GroqHandlers;
  enableTools?: boolean;
}

interface StreamedToolCall {
  index: number;
  id?: string;
  name?: string;
  arguments: string;
}

function buildRequestBody(opts: GroqRunOptions, messages: GroqMessage[]) {
  const tools = opts.enableTools === false ? [] : openAiToolDefinitions({ userId: opts.userId });
  const body: Record<string, unknown> = {
    model: opts.model,
    messages: [{ role: 'system', content: opts.systemInstruction }, ...messages],
    temperature: opts.prefs.temperature,
    top_p: opts.prefs.topP,
    max_completion_tokens: opts.prefs.maxOutputTokens,
    stream: true,
    stream_options: { include_usage: true },
  };
  if (tools.length) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }
  return body;
}

export async function runGroq(opts: GroqRunOptions): Promise<GroqRunResult> {
  const messages: GroqMessage[] = [...opts.messages];
  const toolCalls: ToolCallRecord[] = [];
  const usage = { promptTokens: 0, outputTokens: 0 };
  let fullText = '';
  const maxRounds = 5;

  for (let round = 0; round < maxRounds; round++) {
    let response: Response;
    try {
      response = await fetchGroq(
        `${GROQ_BASE}/chat/completions`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${opts.apiKey}`,
          },
          body: JSON.stringify(buildRequestBody(opts, messages)),
        },
        { signal: opts.signal },
      );
    } catch (error) {
      if (isAbortError(error)) return { text: fullText, toolCalls, usage, aborted: true };
      throw error;
    }

    if (!response.ok || !response.body) {
      const raw = await response.text().catch(() => '');
      throw friendlyError(response.status, raw, opts.model);
    }

    let roundText = '';
    let finishReason: string | undefined;
    const streamedCalls = new Map<number, StreamedToolCall>();

    try {
      for await (const data of readSse(response.body)) {
        if (data === '[DONE]') break;
        let payload: {
          choices?: {
            delta?: {
              content?: string | null;
              tool_calls?: {
                index?: number;
                id?: string;
                function?: { name?: string; arguments?: string };
              }[];
            };
            finish_reason?: string | null;
          }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
          error?: { message?: string };
        };
        try {
          payload = JSON.parse(data);
        } catch {
          continue;
        }
        if (payload.error) {
          throw new GroqError(redact(payload.error.message ?? 'Groq error'), 400, 'upstream_error');
        }
        if (payload.usage) {
          usage.promptTokens = payload.usage.prompt_tokens ?? usage.promptTokens;
          usage.outputTokens = payload.usage.completion_tokens ?? usage.outputTokens;
        }
        const choice = payload.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) finishReason = choice.finish_reason;
        const delta = choice.delta;
        if (!delta) continue;
        if (typeof delta.content === 'string' && delta.content) {
          roundText += delta.content;
          opts.handlers.onText(delta.content);
        }
        for (const piece of delta.tool_calls ?? []) {
          const index = piece.index ?? 0;
          const current = streamedCalls.get(index) ?? { index, arguments: '' };
          if (piece.id) current.id = piece.id;
          if (piece.function?.name) current.name = piece.function.name;
          if (piece.function?.arguments) current.arguments += piece.function.arguments;
          streamedCalls.set(index, current);
        }
      }
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        return { text: fullText, toolCalls, usage, aborted: true };
      }
      throw error;
    }

    fullText += roundText;

    if (finishReason === 'content_filter') {
      throw new GroqError('Groq filtered this response. Try rephrasing.', 400, 'blocked');
    }

    const calls = [...streamedCalls.values()].filter((call) => call.name);
    if (!calls.length) break;

    const assistantCalls: GroqToolCall[] = calls.map((call, position) => ({
      id: call.id ?? `call_${round}_${position}`,
      type: 'function',
      function: { name: call.name as string, arguments: call.arguments || '{}' },
    }));

    messages.push({
      role: 'assistant',
      content: roundText || null,
      tool_calls: assistantCalls,
    });

    for (const call of assistantCalls) {
      const name = call.function.name;
      let args: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(call.function.arguments || '{}');
        args = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
      } catch {
        args = {};
      }

      const tool = getTool(name);
      opts.handlers.onToolStart(name, args);
      const requiresConfirmation = tool ? needsConfirmation(tool, { userId: opts.userId }, args) : false;

      let record: ToolCallRecord;
      if (!tool) {
        record = { name, args, ok: false, summary: `Unknown tool "${name}".` };
      } else if (requiresConfirmation) {
        const decision = await opts.handlers.onConfirm({
          tool: name,
          args,
          description: `E.D.I.T.H. wants to use "${tool.name}" — ${tool.description.split('.')[0]}.`,
        });
        if (!decision.approved) {
          record = {
            name,
            args,
            ok: false,
            summary: `The user declined this action${decision.reason ? `: ${decision.reason}` : '.'}`,
          };
        } else {
          const result = await executeTool(name, args, { userId: opts.userId });
          record = { name, args, ok: result.ok, summary: result.summary, sources: result.sources };
        }
      } else {
        const result = await executeTool(name, args, { userId: opts.userId });
        record = { name, args, ok: result.ok, summary: result.summary, sources: result.sources };
      }

      toolCalls.push(record);
      opts.handlers.onToolResult(record);
      logToolActivity(record.name, record.summary);

      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        name,
        content: JSON.stringify({
          result: record.ok ? record.summary : `ERROR: ${record.summary}`,
          success: record.ok,
        }),
      });
    }
  }

  return { text: fullText, toolCalls, usage, aborted: false };
}

/** Validate a key against the authenticated models endpoint. */
export async function testGroqConnection(
  apiKey: string,
  model: string,
): Promise<{ ok: boolean; message: string; models?: string[]; latencyMs: number }> {
  const started = Date.now();
  try {
    const res = await fetchGroq(
      `${GROQ_BASE}/models`,
      { headers: { Authorization: `Bearer ${apiKey}` } },
      { signal: AbortSignal.timeout(15000), attempts: 1 },
    );
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      const err = friendlyError(res.status, await res.text().catch(() => ''), model);
      return { ok: false, message: err.message, latencyMs };
    }
    const data = (await res.json()) as { data?: { id?: string }[] };
    const models = (data.data ?? [])
      .map((m) => m.id ?? '')
      .filter(Boolean)
      .sort();
    const match = models.find((m) => m === model);
    if (!match) {
      return {
        ok: false,
        message: `Key is valid, but "${model}" is not in your Groq model list. Available: ${models.slice(0, 8).join(', ') || 'none'}.`,
        models,
        latencyMs,
      };
    }
    return { ok: true, message: `Connected to ${match}.`, models, latencyMs };
  } catch (error) {
    return {
      ok: false,
      message: `Connection failed: ${redact((error as Error).message)}`,
      latencyMs: Date.now() - started,
    };
  }
}

export async function listGroqModels(apiKey: string): Promise<string[]> {
  const res = await fetchGroq(
    `${GROQ_BASE}/models`,
    { headers: { Authorization: `Bearer ${apiKey}` } },
    { signal: AbortSignal.timeout(15000), attempts: 1 },
  );
  if (!res.ok) throw friendlyError(res.status, await res.text().catch(() => ''), '');
  const data = (await res.json()) as { data?: { id?: string }[] };
  return (data.data ?? [])
    .map((m) => m.id ?? '')
    .filter(Boolean)
    .sort();
}
