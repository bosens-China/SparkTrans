import { EventType, type AGUIEvent } from '@ag-ui/core';
import { deriveConversationTitle, saveConversation, updateConversation } from '@/src/services/chat-store';
import { pairedProfile, resolveReadyProfile, type Settings } from '@/src/services/config';
import { recordUsage } from '@/src/services/usage';
import { AGUI_CUSTOM_EVENTS, applyAguiEvent, createInitialChatSnapshot } from '@/src/shared/chat-agui';
import type {
  ChatConversation,
  ChatMessage,
  ChatPageContext,
  ChatPushEvent,
  ChatRunSnapshot,
  DomToolRequest,
  DomToolResult,
} from '@/src/shared/chat-types';
import { LIMITS } from '@/src/shared/constants';
import { connectionError } from '@/src/shared/errors';
import { buildChatMessages, ChatBudgetError, fitToolResults } from './chat-budget';
import {
  ChatStreamInterruptedError,
  isToolsUnsupportedError,
  streamChatCompletion,
  type ChatFetch,
} from './chat-client';
import { CHAT_TOOLS, parseToolArgs, summarizeToolArgs } from './chat-prompt';

interface ActiveChatRun {
  snapshot: ChatRunSnapshot;
  controller: AbortController;
}

const activeRuns = new Map<string, ActiveChatRun>();
const runByConversation = new Map<string, string>();
const listeners = new Set<(event: ChatPushEvent) => void>();

export function onChatEvent(listener: (event: ChatPushEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function broadcast(envelope: ChatPushEvent): void {
  for (const listener of listeners) listener(envelope);
}

export function getChatRunSnapshot(runId: string): ChatRunSnapshot | undefined {
  return activeRuns.get(runId)?.snapshot;
}

export function getActiveRunForConversation(conversationId: string): ChatRunSnapshot | undefined {
  const runId = runByConversation.get(conversationId);
  return runId ? activeRuns.get(runId)?.snapshot : undefined;
}

export function cancelChatRun(runId: string): boolean {
  const active = activeRuns.get(runId);
  if (!active) return false;
  active.controller.abort();
  return true;
}

export interface StartChatRunInput {
  conversationId?: string;
  pageContext: ChatPageContext;
  userText: string;
  settings: Settings;
  execDomTool: (request: DomToolRequest) => Promise<DomToolResult>;
  fetchImpl?: ChatFetch;
}

export async function startChatRun(
  input: StartChatRunInput,
): Promise<{ runId: string; conversationId: string; conversation: ChatConversation }> {
  const userText = input.userText.trim();
  if (!userText) throw new Error('请输入聊天内容。');

  const resolved = resolveReadyProfile(input.settings);
  if (!resolved) {
    throw new Error('请先配置有效的模型供应商并填写上下文长度。');
  }
  const profile = pairedProfile(resolved, input.settings);

  const now = Date.now();
  const conversationId = input.conversationId ?? crypto.randomUUID();
  if (runByConversation.has(conversationId)) {
    throw new Error('当前对话正在生成回复，请等待完成或先停止生成。');
  }

  const userMessage: ChatMessage = {
    id: crypto.randomUUID(),
    role: 'user',
    content: userText,
    createdAt: now,
  };
  const assistantMessageId = crypto.randomUUID();
  const assistantMessage: ChatMessage = {
    id: assistantMessageId,
    role: 'assistant',
    content: '',
    parts: [],
    createdAt: now + 1,
  };

  let effectiveContext: ChatPageContext = {
    ...input.pageContext,
    allowDomTools: input.pageContext.allowDomTools !== false,
  };
  const appendMessages = (existing?: ChatConversation) => {
    const messages = [...(existing?.messages ?? []), userMessage, assistantMessage];
    const isSamePage = !existing || existing.url === input.pageContext.url;
    effectiveContext = isSamePage
      ? { ...input.pageContext, allowDomTools: input.pageContext.allowDomTools !== false }
      : {
          url: existing.url,
          domain: existing.domain,
          pageTitle: existing.title,
          markdown: existing.pageMarkdown ?? '',
          allowDomTools: false,
        };
    const nextPageMarkdown = isSamePage ? input.pageContext.markdown || existing?.pageMarkdown : existing?.pageMarkdown;
    return {
      id: conversationId,
      domain: existing?.domain || input.pageContext.domain,
      url: existing?.url || input.pageContext.url,
      title: existing?.title || deriveConversationTitle(messages, input.pageContext.pageTitle || '新对话'),
      pinned: existing?.pinned ?? false,
      ...(nextPageMarkdown ? { pageMarkdown: nextPageMarkdown } : {}),
      messages,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      accessedAt: now,
    };
  };

  const runId = crypto.randomUUID();
  runByConversation.set(conversationId, runId);
  let initialSave;
  try {
    initialSave = input.conversationId
      ? await updateConversation(conversationId, appendMessages)
      : await saveConversation(appendMessages());
    if (!initialSave) throw new Error('对话已被删除，请新建对话。');
  } catch (error) {
    runByConversation.delete(conversationId);
    throw error;
  }
  const historyMessages = initialSave.conversation.messages.slice(0, -1);
  const controller = new AbortController();
  const active: ActiveChatRun = {
    snapshot: createInitialChatSnapshot(runId, conversationId, assistantMessageId, initialSave.stats.nearLimit),
    controller,
  };
  activeRuns.set(runId, active);

  const emitAgui = (event: AGUIEvent) => {
    const stamped: AGUIEvent = { ...event, timestamp: event.timestamp ?? Date.now() };
    active.snapshot = applyAguiEvent(active.snapshot, stamped);
    broadcast({ kind: 'ag-ui-event', runId, event: stamped });
  };

  const persistSnapshot = async () => {
    const snap = active.snapshot;
    const finishedAt = Date.now();
    const saved = await updateConversation(conversationId, (latest) => ({
      ...latest,
      messages: latest.messages.map((msg) =>
        msg.id === assistantMessageId
          ? {
              ...msg,
              content: snap.content,
              completedAt: finishedAt,
              parts: snap.parts,
              ...(snap.toolCalls.length ? { toolCalls: snap.toolCalls } : {}),
              ...(snap.error ? { error: snap.error } : {}),
              ...(snap.degradedNoTools ? { degradedNoTools: true } : {}),
            }
          : msg,
      ),
      updatedAt: finishedAt,
      accessedAt: finishedAt,
    }));
    if (saved?.stats.nearLimit) {
      emitAgui({ type: EventType.CUSTOM, name: AGUI_CUSTOM_EVENTS.storageWarning, value: true });
    }
  };

  void (async () => {
    let toolsEnabled = true;
    const buildBaseMessages = (tools: boolean) =>
      buildChatMessages(
        historyMessages,
        input.settings.chatSettings.prompt,
        effectiveContext,
        resolved.contextLength,
        tools,
      );
    let step = 0;

    emitAgui({ type: EventType.RUN_STARTED, threadId: conversationId, runId });

    try {
      let llmMessages = buildBaseMessages(true);
      while (step < LIMITS.chatMaxToolSteps) {
        step++;
        const requestMessages = fitToolResults(llmMessages, resolved.contextLength);
        const inputChars = requestMessages.reduce((sum, msg) => sum + (msg.content?.length ?? 0), 0);
        const reasoningMsgId = `${assistantMessageId}:r:${step}`;
        const textMsgId = `${assistantMessageId}:t:${step}`;
        let reasoningOpened = false;
        let reasoningClosed = false;
        let textOpened = false;

        const closeReasoningIfOpen = () => {
          if (reasoningOpened && !reasoningClosed) {
            reasoningClosed = true;
            emitAgui({ type: EventType.REASONING_MESSAGE_END, messageId: reasoningMsgId });
            emitAgui({ type: EventType.REASONING_END, messageId: reasoningMsgId });
          }
        };

        let stepResult;
        try {
          stepResult = await streamChatCompletion({
            profile,
            messages: requestMessages,
            tools: toolsEnabled ? CHAT_TOOLS : undefined,
            signal: controller.signal,
            fetchImpl: input.fetchImpl,
            onReasoningDelta: (delta) => {
              if (!reasoningOpened) {
                reasoningOpened = true;
                emitAgui({ type: EventType.REASONING_START, messageId: reasoningMsgId });
                emitAgui({
                  type: EventType.REASONING_MESSAGE_START,
                  messageId: reasoningMsgId,
                  role: 'reasoning',
                });
              }
              emitAgui({ type: EventType.REASONING_MESSAGE_CONTENT, messageId: reasoningMsgId, delta });
            },
            onTextDelta: (_fullText, delta) => {
              closeReasoningIfOpen();
              if (!textOpened) {
                textOpened = true;
                emitAgui({ type: EventType.TEXT_MESSAGE_START, messageId: textMsgId, role: 'assistant' });
              }
              emitAgui({ type: EventType.TEXT_MESSAGE_CONTENT, messageId: textMsgId, delta });
            },
          });
        } catch (error) {
          if (toolsEnabled && step === 1 && !reasoningOpened && !textOpened && isToolsUnsupportedError(error)) {
            toolsEnabled = false;
            emitAgui({ type: EventType.CUSTOM, name: AGUI_CUSTOM_EVENTS.degradedNoTools, value: true });
            llmMessages = buildBaseMessages(false);
            step = 0;
            continue;
          }
          throw error;
        } finally {
          closeReasoningIfOpen();
          if (textOpened) emitAgui({ type: EventType.TEXT_MESSAGE_END, messageId: textMsgId });
        }

        const outputChars =
          stepResult.content.length +
          stepResult.reasoning.length +
          stepResult.toolCalls.reduce((sum, tc) => sum + tc.name.length + tc.arguments.length, 0);
        await recordUsage(
          profile.model,
          stepResult.usage?.input_tokens ?? inputChars,
          stepResult.usage?.output_tokens ?? outputChars,
          !stepResult.usage,
          false,
          'chat',
        ).catch(() => {});

        if (!stepResult.toolCalls.length) break;

        llmMessages.push({
          role: 'assistant',
          content: stepResult.content || null,
          tool_calls: stepResult.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: tc.arguments },
          })),
        });

        for (const call of stepResult.toolCalls) {
          if (controller.signal.aborted) break;
          if (call.name !== 'get_dom_tree' && call.name !== 'get_dom_html') {
            llmMessages.push({ role: 'tool', tool_call_id: call.id, content: '未知工具，请使用已提供的 DOM 工具。' });
            continue;
          }
          const toolName = call.name;
          const parsedArgs = parseToolArgs(call.arguments);
          const argsSummary = summarizeToolArgs(toolName, parsedArgs);

          emitAgui({
            type: EventType.TOOL_CALL_START,
            toolCallId: call.id,
            toolCallName: toolName,
            parentMessageId: assistantMessageId,
            metadata: { argsSummary },
          });
          if (call.arguments) {
            emitAgui({
              type: EventType.TOOL_CALL_ARGS,
              toolCallId: call.id,
              delta: call.arguments,
              metadata: { argsSummary },
            });
          }
          emitAgui({ type: EventType.TOOL_CALL_END, toolCallId: call.id });

          let toolResult: DomToolResult;
          if (effectiveContext.allowDomTools === false) {
            const mismatchMsg = `工具调用受限：当前打开的是其他页面，无法读取该对话原页面（${effectiveContext.url}）的实时 DOM 或完整 HTML。请在回复中明确告知用户当前无法读取原页面内容。`;
            toolResult = {
              ok: false,
              content: mismatchMsg,
              summary: '当前不在对话原页面，无法读取实时 DOM',
              error: mismatchMsg,
            };
          } else {
            try {
              toolResult = await input.execDomTool({ name: toolName, args: parsedArgs });
            } catch (toolError) {
              const msg = toolError instanceof Error ? toolError.message : '读取网页 DOM 失败。';
              toolResult = { ok: false, content: msg, summary: '读取失败', error: msg };
            }
          }

          emitAgui({
            type: EventType.TOOL_CALL_RESULT,
            messageId: `${assistantMessageId}:tr:${call.id}`,
            toolCallId: call.id,
            content: toolResult.summary,
            role: 'tool',
            metadata: {
              ok: toolResult.ok,
              summary: toolResult.summary,
              ...(toolResult.error ? { error: toolResult.error } : {}),
            },
          });

          llmMessages.push({ role: 'tool', tool_call_id: call.id, content: toolResult.content });
        }

        if (step >= LIMITS.chatMaxToolSteps && !active.snapshot.content) {
          const fallbackMsgId = `${assistantMessageId}:limit`;
          emitAgui({ type: EventType.TEXT_MESSAGE_START, messageId: fallbackMsgId, role: 'assistant' });
          emitAgui({
            type: EventType.TEXT_MESSAGE_CONTENT,
            messageId: fallbackMsgId,
            delta: '已达到单轮工具调用上限，请缩小问题范围或继续追问。',
          });
          emitAgui({ type: EventType.TEXT_MESSAGE_END, messageId: fallbackMsgId });
          break;
        }
      }

      if (controller.signal.aborted) {
        emitAgui({ type: EventType.CUSTOM, name: AGUI_CUSTOM_EVENTS.runCancelled, value: true });
      }
      await persistSnapshot();
      emitAgui({ type: EventType.RUN_FINISHED, threadId: conversationId, runId });
    } catch (error) {
      if (controller.signal.aborted) {
        emitAgui({ type: EventType.CUSTOM, name: AGUI_CUSTOM_EVENTS.runCancelled, value: true });
      } else {
        active.snapshot = {
          ...active.snapshot,
          error:
            error instanceof ChatStreamInterruptedError || error instanceof ChatBudgetError
              ? error.message
              : connectionError(error),
        };
      }
      await persistSnapshot().catch(() => {});
      if (controller.signal.aborted) {
        emitAgui({ type: EventType.RUN_FINISHED, threadId: conversationId, runId });
      } else {
        emitAgui({ type: EventType.RUN_ERROR, message: active.snapshot.error || connectionError(error) });
      }
    } finally {
      if (runByConversation.get(conversationId) === runId) {
        runByConversation.delete(conversationId);
      }
      setTimeout(() => activeRuns.delete(runId), 30_000);
    }
  })();

  return { runId, conversationId, conversation: initialSave.conversation };
}
