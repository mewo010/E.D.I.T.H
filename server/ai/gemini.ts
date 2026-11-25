/**
 * Gemini integration (server-only).
 *
 * Uses the REST v1beta API directly: no SDK dependency, streaming SSE,
 * system instructions, function calling with a bounded multi-round loop and
 * explicit handling of rate limits, missing models and configuration errors.
 * The API key never leaves this process.
 */
import { GEMINI_BASE, redact } from '../config.js';
import type { AiPrefs, ToolCallRecord } from '../../shared/types.js';
import { executeTool, functionDeclarations, getTool, logToolActivity } from './tools.js';

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string };
  functionResponse?: { name: string; response: Record<string, unknown>; id?: string };
}

export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

export class GeminiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'GeminiError';
    this.status = status;
    this.code = code;
  }
}

function friendlyError(status: number, raw: string, model: string): GeminiError {
  let apiMessage = '';
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string; status?: string } };
    apiMessage = parsed.error?.message ?? '';
  } catch {
    apiMessage = raw.slice(0, 300);
  }
  const safe = redact(apiMessage).replace(/\s+/g, ' ').trim();
  switch (status) {
    case 400:
      return new GeminiError(
        safe.includes('API key') || /key not valid/i.test(safe)
          ? 'Gemini rejected the API key. Check Settings → AI.'
          : `Gemini rejected the request: ${safe || 'invalid argument'}`,
        400,
        'invalid_request',
      );
    case 401:
    case 403:
      return new GeminiError('Gemini denied access. The API key may be invalid, restricted or lack access to this model.', status, 'auth');
    case 404:
      return new GeminiError(`Model "${model}" is not available to this API key. Choose a different model in Settings → AI.`, 404, 'model_not_found');
    case 429:
      return new GeminiError('Gemini rate limit reached. Wait a moment and retry, or check your API quota.', 429, 'rate_limited');
    case 500:
    case 502:
    case 503:
    case 504:
      return new GeminiError('Gemini is temporarily unavailable. Please retry shortly.', status, 'upstream_unavailable');
    default:
      return new GeminiError(`Gemini request failed (${status})${safe ? `: ${safe}` : ''}.`, status, 'upstream_error');
  }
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
  if (buffer.trim().startsWith('data:')) {
    yield buffer.trim().slice(5).trim();
  }
}

export interface GeminiRunResult {
  text: string;
  toolCalls: ToolCallRecord[];
  usage: { promptTokens: number; outputTokens: number };
  aborted: boolean;
}

export interface GeminiHandlers {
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

export interface GeminiRunOptions {
  apiKey: string;
  model: string;
  prefs: AiPrefs;
  contents: GeminiContent[];
  systemInstruction: string;
  userId: string;
  signal?: AbortSignal;
  handlers: GeminiHandlers;
  enableTools?: boolean;
}

function buildRequestBody(opts: GeminiRunOptions, contents: GeminiContent[]) {
  const declarations = opts.enableTools === false ? [] : functionDeclarations({ userId: opts.userId }, true);
  const body: Record<string, unknown> = {
    contents,
    systemInstruction: { parts: [{ text: opts.systemInstruction }] },
    generationConfig: {
      temperature: opts.prefs.temperature,
      maxOutputTokens: opts.prefs.maxOutputTokens,
      topP: opts.prefs.topP,
      ...(opts.prefs.thinkingBudget !== null && opts.prefs.thinkingBudget !== undefined
        ? { thinkingConfig: { thinkingBudget: opts.prefs.thinkingBudget } }
        : {}),
    },
    safetySettings: [
      { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' },
      { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_ONLY_HIGH' },
      { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_ONLY_HIGH' },
      { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' },
    ],
  };
  if (declarations.length) {
    body.tools = [{ functionDeclarations: declarations }];
    body.toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
  }
  return body;
}

/** Merge streamed parts into echo-able content, preserving thought signatures. */
function mergeParts(target: GeminiPart[], incoming: GeminiPart[]): void {
  for (const part of incoming) {
    if (typeof part.text === 'string' && !part.functionCall) {
      const prev = target[target.length - 1];
      if (
        prev &&
        typeof prev.text === 'string' &&
        !prev.functionCall &&
        !!prev.thought === !!part.thought &&
        !prev.thoughtSignature
      ) {
        prev.text += part.text;
        continue;
      }
      target.push({ ...part });
      continue;
    }
    // Keep signatures / function calls intact and never duplicate empty parts.
    target.push({ ...part });
  }
}

export async function runGemini(opts: GeminiRunOptions): Promise<GeminiRunResult> {
  const contents: GeminiContent[] = [...opts.contents];
  const toolCalls: ToolCallRecord[] = [];
  const usage = { promptTokens: 0, outputTokens: 0 };
  let fullText = '';
  let aborted = false;
  const maxRounds = 5;

  for (let round = 0; round < maxRounds; round++) {
    const url = `${GEMINI_BASE}/models/${encodeURIComponent(opts.model)}:streamGenerateContent?alt=sse`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': opts.apiKey,
        },
        body: JSON.stringify(buildRequestBody(opts, contents)),
        signal: opts.signal,
      });
    } catch (error) {
      if ((error as Error).name === 'AbortError') return { text: fullText, toolCalls, usage, aborted: true };
      throw new GeminiError(`Network error contacting Gemini: ${(error as Error).message}`, 0, 'network');
    }

    if (!response.ok || !response.body) {
      const raw = await response.text().catch(() => '');
      throw friendlyError(response.status, raw, opts.model);
    }

    const echoParts: GeminiPart[] = [];
    const calls: { name: string; args: Record<string, unknown>; id?: string }[] = [];
    let roundText = '';
    let finishReason: string | undefined;

    try {
      for await (const data of readSse(response.body)) {
        if (data === '[DONE]') break;
        let payload: {
          candidates?: {
            content?: { parts?: GeminiPart[] };
            finishReason?: string;
          }[];
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
          promptFeedback?: { blockReason?: string };
          error?: { message?: string; status?: string };
        };
        try {
          payload = JSON.parse(data);
        } catch {
          continue;
        }
        if (payload.error) {
          throw new GeminiError(redact(payload.error.message ?? 'Gemini error'), 400, 'upstream_error');
        }
        if (payload.promptFeedback?.blockReason) {
          throw new GeminiError(
            `Gemini blocked this request (${payload.promptFeedback.blockReason}). Rephrase and try again.`,
            400,
            'blocked',
          );
        }
        if (payload.usageMetadata) {
          usage.promptTokens = payload.usageMetadata.promptTokenCount ?? usage.promptTokens;
          usage.outputTokens = payload.usageMetadata.candidatesTokenCount ?? usage.outputTokens;
        }
        const candidate = payload.candidates?.[0];
        if (!candidate) continue;
        if (candidate.finishReason) finishReason = candidate.finishReason;
        const parts = candidate.content?.parts ?? [];
        mergeParts(echoParts, parts);
        for (const part of parts) {
          if (part.functionCall) {
            calls.push({
              name: part.functionCall.name,
              args: (part.functionCall.args as Record<string, unknown>) ?? {},
              id: part.functionCall.id,
            });
          } else if (typeof part.text === 'string' && !part.thought) {
            roundText += part.text;
            opts.handlers.onText(part.text);
          }
        }
      }
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        return { text: fullText, toolCalls, usage, aborted: true };
      }
      throw error;
    }

    fullText += roundText;

    if (finishReason === 'SAFETY' || finishReason === 'PROHIBITED_CONTENT') {
      throw new GeminiError('Gemini stopped this response for safety reasons. Try rephrasing.', 400, 'blocked');
    }

    if (!calls.length) {
      break;
    }

    // Echo the model turn (including signatures) then answer each function call.
    contents.push({ role: 'model', parts: echoParts.length ? echoParts : [{ text: '' }] });
    const responseParts: GeminiPart[] = [];

    for (const call of calls) {
      const tool = getTool(call.name);
      opts.handlers.onToolStart(call.name, call.args);

      let record: ToolCallRecord;
      if (!tool) {
        record = { name: call.name, args: call.args, ok: false, summary: `Unknown tool "${call.name}".` };
      } else if (tool.requiresConfirmation) {
        const decision = await opts.handlers.onConfirm({
          tool: call.name,
          args: call.args,
          description: `E.D.I.T.H. wants to use "${tool.name}" — ${tool.description.split('.')[0]}.`,
        });
        if (!decision.approved) {
          record = {
            name: call.name,
            args: call.args,
            ok: false,
            summary: `The user declined this action${decision.reason ? `: ${decision.reason}` : '.'}`,
          };
        } else {
          const result = await executeTool(call.name, call.args, { userId: opts.userId });
          record = { name: call.name, args: call.args, ok: result.ok, summary: result.summary, sources: result.sources };
        }
      } else {
        const result = await executeTool(call.name, call.args, { userId: opts.userId });
        record = { name: call.name, args: call.args, ok: result.ok, summary: result.summary, sources: result.sources };
      }

      toolCalls.push(record);
      opts.handlers.onToolResult(record);
      logToolActivity(record.name, record.summary);

      responseParts.push({
        functionResponse: {
          name: call.name,
          response: { result: record.ok ? record.summary : `ERROR: ${record.summary}`, success: record.ok },
          ...(call.id ? { id: call.id } : {}),
        },
      });
    }

    contents.push({ role: 'user', parts: responseParts });
  }

  return { text: fullText, toolCalls, usage, aborted };
}

/** Validate a key + model with a cheap authenticated metadata read. */
export async function testGeminiConnection(
  apiKey: string,
  model: string,
): Promise<{ ok: boolean; message: string; models?: string[]; latencyMs: number }> {
  const started = Date.now();
  try {
    const res = await fetch(`${GEMINI_BASE}/models?pageSize=200`, {
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(15000),
    });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      const err = friendlyError(res.status, await res.text().catch(() => ''), model);
      return { ok: false, message: err.message, latencyMs };
    }
    const data = (await res.json()) as {
      models?: { name?: string; supportedGenerationMethods?: string[] }[];
    };
    const models = (data.models ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => (m.name ?? '').replace(/^models\//, ''))
      .filter(Boolean)
      .sort();
    const normalized = model.replace(/^models\//, '');
    const match = models.find((m) => m === normalized);
    if (!match) {
      return {
        ok: false,
        message: `Key is valid, but "${model}" cannot generate content. Available: ${models.slice(0, 8).join(', ') || 'none'}.`,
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

export async function listGeminiModels(apiKey: string): Promise<string[]> {
  const res = await fetch(`${GEMINI_BASE}/models?pageSize=200`, {
    headers: { 'x-goog-api-key': apiKey },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw friendlyError(res.status, await res.text().catch(() => ''), '');
  const data = (await res.json()) as { models?: { name?: string; supportedGenerationMethods?: string[] }[] };
  return (data.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => (m.name ?? '').replace(/^models\//, ''))
    .filter(Boolean)
    .sort();
}
