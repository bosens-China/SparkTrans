import { BRIDGE_DEFAULTS, readSseData } from '@sparktrans/shared';
import type { Profile } from '@/src/services/config';
import { normalizeBaseUrl } from '@/src/shared/urls';
import type { OpenAIChatTool } from './chat-prompt';

export type OpenAIChatMessage =
  | { role: 'system' | 'user'; content: string }
  | {
      role: 'assistant';
      content: string | null;
      tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
    }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface StreamedToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface StreamChatResult {
  content: string;
  reasoning: string;
  toolCalls: StreamedToolCall[];
  usage?: { input_tokens: number; output_tokens: number };
}

export class ChatStreamInterruptedError extends Error {
  constructor() {
    super('回复连接提前结束，已保留收到的内容，请重试。');
  }
}

export class ChatHttpError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly rawBody: string;

  constructor(status: number, message: string, rawBody: string, code?: string) {
    super(message);
    this.name = 'ChatHttpError';
    this.status = status;
    this.code = code;
    this.rawBody = rawBody;
  }
}

export function isToolsUnsupportedError(error: unknown): boolean {
  if (error instanceof ChatHttpError) {
    if ([400, 404, 422, 501].includes(error.status)) {
      const haystack = `${error.code ?? ''} ${error.message} ${error.rawBody}`;
      if (
        /unsupported_capability|does not support tools|tool[_\s-]?use.*not support|tools?.*not supported|function[_\s-]?call.*not support|unrecognized.*tools|unknown.*field.*tools/i.test(
          haystack,
        )
      ) {
        return true;
      }
    }
  }
  if (error instanceof Error) {
    return /does not support tools|tools?.*not supported|function[_\s-]?call.*not support|unsupported_capability/i.test(
      error.message,
    );
  }
  return false;
}

function parseErrorBody(status: number, rawBody: string): { message: string; code?: string } {
  try {
    const parsed = JSON.parse(rawBody) as { error?: { message?: string; code?: string }; message?: string };
    const message = parsed.error?.message || parsed.message || rawBody.trim().slice(0, 240) || `HTTP ${status}`;
    return { message, code: parsed.error?.code };
  } catch {
    return { message: rawBody.trim().slice(0, 240) || `HTTP ${status}` };
  }
}

export type ChatFetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface StreamChatParams {
  profile: Profile;
  messages: OpenAIChatMessage[];
  tools?: OpenAIChatTool[];
  signal: AbortSignal;
  onTextDelta?: (fullText: string, delta: string) => void;
  onReasoningDelta?: (delta: string) => void;
  fetchImpl?: ChatFetch;
}

const OPEN_THINK = '<think>';
const CLOSE_THINK = '</think>';

function trailingPartialTagLength(buffer: string, tag: string): number {
  const max = Math.min(buffer.length, tag.length - 1);
  for (let len = max; len > 0; len--) {
    if (buffer.endsWith(tag.slice(0, len))) return len;
  }
  return 0;
}

/** Compatible servers can put one reasoning block at the very start of an unstructured reply. */
export function createThinkTagSplitter(handlers: {
  onText: (delta: string) => void;
  onReasoning: (delta: string) => void;
}) {
  let phase: 'start' | 'reasoning' | 'text' = 'start';
  let pending = '';

  function switchToText() {
    phase = 'text';
    if (pending) handlers.onText(pending);
    pending = '';
  }

  return {
    switchToText,
    push(chunk: string) {
      if (!chunk) return;
      if (phase === 'text') {
        handlers.onText(chunk);
        return;
      }
      pending += chunk;
      if (phase === 'start') {
        if (OPEN_THINK.startsWith(pending) && pending !== OPEN_THINK) return;
        if (!pending.startsWith(OPEN_THINK)) {
          switchToText();
          return;
        }
        pending = pending.slice(OPEN_THINK.length);
        phase = 'reasoning';
      }
      const end = pending.indexOf(CLOSE_THINK);
      if (end >= 0) {
        if (end) handlers.onReasoning(pending.slice(0, end));
        pending = pending.slice(end + CLOSE_THINK.length);
        switchToText();
      } else {
        const boundary = pending.length - trailingPartialTagLength(pending, CLOSE_THINK);
        if (boundary) handlers.onReasoning(pending.slice(0, boundary));
        pending = pending.slice(boundary);
      }
    },
    flush() {
      if (phase === 'reasoning' && pending) handlers.onReasoning(pending);
      else if (pending) handlers.onText(pending);
      pending = '';
    },
  };
}

export async function streamChatCompletion({
  profile,
  messages,
  tools,
  signal,
  onTextDelta,
  onReasoningDelta,
  fetchImpl = fetch,
}: StreamChatParams): Promise<StreamChatResult> {
  const endpoint = `${normalizeBaseUrl(profile.baseUrl)}/chat/completions`;
  const structuredProvider =
    profile.provider === BRIDGE_DEFAULTS.providerId || new URL(endpoint).hostname === 'api.openai.com';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  if (profile.apiKey) headers.Authorization = `Bearer ${profile.apiKey}`;

  for (const includeUsage of [true, false]) {
    let receivedAny = false;
    const idle = new AbortController();
    const attemptSignal = AbortSignal.any([signal, idle.signal]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const resetIdleTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        idle.abort(new DOMException(`模型服务连续 ${profile.requestTimeout} 秒未响应，请重试。`, 'TimeoutError'));
      }, profile.requestTimeout * 1000);
    };
    resetIdleTimer();

    try {
      const payload: Record<string, unknown> = {
        model: profile.model,
        messages,
        stream: true,
        ...(profile.temperature === null ? {} : { temperature: profile.temperature }),
        ...(includeUsage ? { stream_options: { include_usage: true } } : {}),
        ...(tools?.length ? { tools, tool_choice: 'auto' } : {}),
      };
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: attemptSignal,
      });

      if (!response.ok) {
        const rawBody = await response.text().catch(() => '');
        const { message, code } = parseErrorBody(response.status, rawBody);
        if (includeUsage && /stream_options|include_usage/i.test(`${message} ${rawBody}`)) {
          continue;
        }
        throw new ChatHttpError(response.status, message, rawBody, code);
      }

      if (response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
        const rawJson = await response.json().catch(() => null);
        if (rawJson?.choices?.[0]?.message) {
          const choice = (
            rawJson as {
              choices?: Array<{
                message?: {
                  content?: string;
                  reasoning_content?: string;
                  reasoning?: string;
                  tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
                };
              }>;
            }
          ).choices?.[0];
          let content = '';
          let reasoning = choice?.message?.reasoning_content || choice?.message?.reasoning || '';
          if (reasoning) onReasoningDelta?.(reasoning);
          const splitter = createThinkTagSplitter({
            onText: (d) => {
              content += d;
              onTextDelta?.(content, d);
            },
            onReasoning: (d) => {
              reasoning += d;
              onReasoningDelta?.(d);
            },
          });
          if (
            structuredProvider ||
            typeof choice?.message?.reasoning_content === 'string' ||
            typeof choice?.message?.reasoning === 'string'
          )
            splitter.switchToText();
          splitter.push(choice?.message?.content ?? '');
          splitter.flush();
          const toolCalls = (choice?.message?.tool_calls ?? []).map((tc, i) => ({
            id: tc.id || `call_${i}`,
            name: tc.function.name,
            arguments: tc.function.arguments ?? '',
          }));
          const counts = rawJson.usage;
          const usage =
            typeof counts?.prompt_tokens === 'number' && typeof counts?.completion_tokens === 'number'
              ? { input_tokens: counts.prompt_tokens, output_tokens: counts.completion_tokens }
              : undefined;
          return { content, reasoning, toolCalls, usage };
        }
        throw new Error('模型服务未返回有效响应流。');
      }

      if (!response.body) throw new Error('模型服务未返回有效响应流。');
      let content = '';
      let reasoning = '';
      let usage: { input_tokens: number; output_tokens: number } | undefined;
      const toolCallMap = new Map<number, StreamedToolCall>();

      const emitReasoning = (delta: string) => {
        if (!delta) return;
        reasoning += delta;
        onReasoningDelta?.(delta);
      };
      const emitText = (delta: string) => {
        if (!delta) return;
        content += delta;
        onTextDelta?.(content, delta);
      };
      const thinkSplitter = createThinkTagSplitter({ onText: emitText, onReasoning: emitReasoning });

      if (structuredProvider) thinkSplitter.switchToText();

      let doneFrame = false;
      let finishedChoice = false;
      const processData = (data: string) => {
        const raw = data.trim();
        if (raw === '[DONE]') {
          doneFrame = true;
          return;
        }
        if (!raw) return;

        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          return;
        }

        if (parsed.error && typeof parsed.error === 'object') {
          const errObj = parsed.error as { message?: string; code?: string };
          throw new ChatHttpError(502, errObj.message || '模型流式响应错误。', raw, errObj.code);
        }

        const usageObj = parsed.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
        if (typeof usageObj?.prompt_tokens === 'number' && typeof usageObj?.completion_tokens === 'number') {
          usage = { input_tokens: usageObj.prompt_tokens, output_tokens: usageObj.completion_tokens };
        }

        const choices = parsed.choices as
          Array<{ delta?: Record<string, unknown>; finish_reason?: string | null }> | undefined;
        if (choices?.[0]?.finish_reason) finishedChoice = true;
        const delta = choices?.[0]?.delta;
        if (!delta) return;

        const reasoningDelta =
          typeof delta.reasoning_content === 'string'
            ? delta.reasoning_content
            : typeof delta.reasoning === 'string'
              ? delta.reasoning
              : undefined;
        if (reasoningDelta !== undefined) {
          thinkSplitter.switchToText();
          emitReasoning(reasoningDelta);
        }

        if (typeof delta.content === 'string' && delta.content) {
          thinkSplitter.push(delta.content);
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const rawTc of delta.tool_calls as Array<{
            index?: number;
            id?: string;
            function?: { name?: string; arguments?: string };
          }>) {
            const idx = typeof rawTc.index === 'number' ? rawTc.index : toolCallMap.size;
            const current = toolCallMap.get(idx) ?? { id: rawTc.id || `call_${idx}`, name: '', arguments: '' };
            if (rawTc.id) current.id = rawTc.id;
            if (rawTc.function?.name) current.name += rawTc.function.name;
            if (rawTc.function?.arguments) current.arguments += rawTc.function.arguments;
            toolCallMap.set(idx, current);
          }
        }
      };

      await readSseData(
        response.body,
        processData,
        () => doneFrame,
        () => {
          receivedAny = true;
          resetIdleTimer();
        },
      );
      thinkSplitter.flush();

      attemptSignal.throwIfAborted();
      if (!doneFrame && !finishedChoice) throw new ChatStreamInterruptedError();
      const toolCalls = [...toolCallMap.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, call]) => call)
        .filter((call) => Boolean(call.name));
      return { content, reasoning, toolCalls, usage };
    } catch (error) {
      attemptSignal.throwIfAborted();
      if (
        includeUsage &&
        !receivedAny &&
        error instanceof Error &&
        /stream_options|include_usage/i.test(error.message)
      ) {
        continue;
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('无法建立聊天流式请求。');
}
