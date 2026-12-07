import { EventType, type AGUIEvent } from '@ag-ui/core';
import type {
  ChatMessage,
  ChatMessagePart,
  ChatReasoningPart,
  ChatRunSnapshot,
  ChatToolCallRecord,
  ChatToolName,
  ChatToolPart,
} from './chat-types';

export const AGUI_CUSTOM_EVENTS = {
  degradedNoTools: 'sparktrans:degraded_no_tools',
  storageWarning: 'sparktrans:storage_warning',
  runCancelled: 'sparktrans:run_cancelled',
} as const;

export function createInitialChatSnapshot(
  runId: string,
  conversationId: string,
  assistantMessageId: string,
  storageWarning = false,
): ChatRunSnapshot {
  return {
    runId,
    conversationId,
    assistantMessageId,
    status: 'running',
    content: '',
    parts: [],
    toolCalls: [],
    storageWarning,
  };
}

function cloneParts(parts: ChatMessagePart[]): ChatMessagePart[] {
  return parts.map((part) => ({ ...part }));
}

function closeActiveReasoningParts(parts: ChatMessagePart[], now: number): ChatMessagePart[] {
  return parts.map((part) => {
    if (part.type !== 'reasoning' || part.status === 'done') return part;
    return {
      ...part,
      status: 'done',
      durationMs: Math.max(0, now - part.startedAt),
    };
  });
}

function syncDerivedFields(snapshot: ChatRunSnapshot): ChatRunSnapshot {
  const content = snapshot.parts
    .filter((p): p is Extract<ChatMessagePart, { type: 'text' }> => p.type === 'text')
    .map((p) => p.content)
    .join('\n\n')
    .trim();
  const toolCalls: ChatToolCallRecord[] = snapshot.parts
    .filter((p): p is ChatToolPart => p.type === 'tool')
    .map(({ id, name, argsSummary, status, resultSummary, error }) => ({
      id,
      name,
      argsSummary,
      status,
      ...(resultSummary !== undefined ? { resultSummary } : {}),
      ...(error !== undefined ? { error } : {}),
    }));
  return { ...snapshot, content, toolCalls };
}

/**
 * Pure AG-UI 1.0 reducer shared by the background chat runner and the drawer UI.
 * Transforms standard `@ag-ui/core` events into an ordered multi-stage timeline (`parts`).
 */
export function applyAguiEvent(current: ChatRunSnapshot, event: AGUIEvent): ChatRunSnapshot {
  const now = typeof event.timestamp === 'number' ? event.timestamp : Date.now();
  let parts = cloneParts(current.parts);

  switch (event.type) {
    case EventType.RUN_STARTED:
      return { ...current, status: 'running', parts };

    case EventType.REASONING_START:
    case EventType.REASONING_MESSAGE_START: {
      const id = event.messageId;
      if (!parts.some((p) => p.type === 'reasoning' && p.id === id)) {
        const next: ChatReasoningPart = {
          type: 'reasoning',
          id,
          content: '',
          status: 'streaming',
          startedAt: now,
        };
        parts.push(next);
      }
      return { ...current, parts };
    }

    case EventType.REASONING_MESSAGE_CONTENT: {
      const id = event.messageId;
      const idx = parts.findIndex((p) => p.type === 'reasoning' && p.id === id);
      if (idx === -1) {
        parts.push({
          type: 'reasoning',
          id,
          content: event.delta,
          status: 'streaming',
          startedAt: now,
        });
      } else {
        const existing = parts[idx] as ChatReasoningPart;
        parts[idx] = { ...existing, content: existing.content + event.delta };
      }
      return { ...current, parts };
    }

    case EventType.REASONING_MESSAGE_END:
    case EventType.REASONING_END: {
      const id = event.messageId;
      parts = parts.map((p) => {
        if (p.type !== 'reasoning' || p.id !== id) return p;
        return {
          ...p,
          status: 'done',
          durationMs: p.durationMs ?? Math.max(0, now - p.startedAt),
        };
      });
      return { ...current, parts };
    }

    case EventType.TOOL_CALL_START: {
      parts = closeActiveReasoningParts(parts, now);
      const name: ChatToolName = event.toolCallName === 'get_dom_html' ? 'get_dom_html' : 'get_dom_tree';
      const meta = (event.metadata ?? {}) as { argsSummary?: string };
      if (!parts.some((p) => p.type === 'tool' && p.id === event.toolCallId)) {
        parts.push({
          type: 'tool',
          id: event.toolCallId,
          name,
          argsSummary: meta.argsSummary || (name === 'get_dom_html' ? '读取页面 HTML' : '查看页面 DOM 层级树'),
          status: 'running',
        });
      }
      return syncDerivedFields({ ...current, parts });
    }

    case EventType.TOOL_CALL_ARGS: {
      const meta = (event.metadata ?? {}) as { argsSummary?: string };
      if (meta.argsSummary) {
        parts = parts.map((p) =>
          p.type === 'tool' && p.id === event.toolCallId ? { ...p, argsSummary: meta.argsSummary! } : p,
        );
      }
      return syncDerivedFields({ ...current, parts });
    }

    case EventType.TOOL_CALL_END:
      return { ...current, parts };

    case EventType.TOOL_CALL_RESULT: {
      const meta = (event.metadata ?? {}) as { ok?: boolean; summary?: string; error?: string };
      const ok = meta.ok !== false;
      const summary = meta.summary || (typeof event.content === 'string' ? event.content.slice(0, 80) : '');
      parts = parts.map((p) =>
        p.type === 'tool' && p.id === event.toolCallId
          ? {
              ...p,
              status: ok ? 'done' : 'error',
              resultSummary: summary,
              ...(meta.error ? { error: meta.error } : {}),
            }
          : p,
      );
      return syncDerivedFields({ ...current, parts });
    }

    case EventType.TEXT_MESSAGE_START: {
      // Entering text output automatically seals any still-open reasoning block so the UI collapses it.
      parts = closeActiveReasoningParts(parts, now);
      if (!parts.some((p) => p.type === 'text' && p.id === event.messageId)) {
        parts.push({ type: 'text', id: event.messageId, content: '' });
      }
      return syncDerivedFields({ ...current, parts });
    }

    case EventType.TEXT_MESSAGE_CONTENT: {
      parts = closeActiveReasoningParts(parts, now);
      const idx = parts.findIndex((p) => p.type === 'text' && p.id === event.messageId);
      if (idx === -1) {
        parts.push({ type: 'text', id: event.messageId, content: event.delta });
      } else {
        const existing = parts[idx] as Extract<ChatMessagePart, { type: 'text' }>;
        parts[idx] = { ...existing, content: existing.content + event.delta };
      }
      return syncDerivedFields({ ...current, parts });
    }

    case EventType.TEXT_MESSAGE_END:
      return syncDerivedFields({ ...current, parts });

    case EventType.CUSTOM: {
      if (event.name === AGUI_CUSTOM_EVENTS.degradedNoTools) {
        return { ...current, degradedNoTools: true, parts };
      }
      if (event.name === AGUI_CUSTOM_EVENTS.storageWarning) {
        return { ...current, storageWarning: Boolean(event.value), parts };
      }
      if (event.name === AGUI_CUSTOM_EVENTS.runCancelled) {
        parts = closeActiveReasoningParts(parts, now);
        return syncDerivedFields({ ...current, status: 'cancelled', parts });
      }
      return { ...current, parts };
    }

    case EventType.RUN_FINISHED: {
      parts = closeActiveReasoningParts(parts, now);
      return syncDerivedFields({
        ...current,
        status: current.status === 'cancelled' ? 'cancelled' : 'completed',
        parts,
      });
    }

    case EventType.RUN_ERROR: {
      parts = closeActiveReasoningParts(parts, now);
      return syncDerivedFields({
        ...current,
        status: 'failed',
        error: event.message,
        parts,
      });
    }

    default:
      return current;
  }
}

/** Converts legacy stored messages (without `parts`) into ordered parts for seamless UI rendering. */
export function resolveMessageParts(message: ChatMessage): ChatMessagePart[] {
  if (message.parts && message.parts.length > 0) return message.parts;
  const fallback: ChatMessagePart[] = [];
  if (message.toolCalls?.length) {
    for (const tc of message.toolCalls) {
      fallback.push({ type: 'tool', ...tc });
    }
  }
  if (message.content) {
    fallback.push({ type: 'text', id: `${message.id}:text`, content: message.content });
  }
  return fallback;
}
