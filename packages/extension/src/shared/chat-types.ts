import type { AGUIEvent } from '@ag-ui/core';

export type ChatToolName = 'get_dom_tree' | 'get_dom_html';

export interface ChatToolCallRecord {
  id: string;
  name: ChatToolName;
  argsSummary: string;
  status: 'running' | 'done' | 'error';
  resultSummary?: string;
  error?: string;
}

export interface ChatReasoningPart {
  type: 'reasoning';
  id: string;
  content: string;
  status: 'streaming' | 'done';
  startedAt: number;
  durationMs?: number;
}

export interface ChatToolPart extends ChatToolCallRecord {
  type: 'tool';
}

export interface ChatTextPart {
  type: 'text';
  id: string;
  content: string;
}

export type ChatMessagePart = ChatReasoningPart | ChatToolPart | ChatTextPart;

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  completedAt?: number;
  parts?: ChatMessagePart[];
  toolCalls?: ChatToolCallRecord[];
  error?: string;
  degradedNoTools?: boolean;
}

export interface ChatConversation {
  id: string;
  domain: string;
  url: string;
  title: string;
  pinned: boolean;
  pageMarkdown?: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
  accessedAt: number;
  size: number;
}

export interface ChatConversationSummary {
  id: string;
  domain: string;
  url: string;
  title: string;
  pinned: boolean;
  messageCount: number;
  preview: string;
  createdAt: number;
  updatedAt: number;
  accessedAt: number;
  size: number;
}

export interface ChatStorageStats {
  totalBytes: number;
  limitBytes: number;
  nearLimit: boolean;
  conversationCount: number;
}

export interface ChatPageContext {
  url: string;
  domain: string;
  pageTitle: string;
  markdown: string;
  allowDomTools?: boolean;
  translationSummary?: string;
}

export type ChatRunStatus = 'running' | 'completed' | 'failed' | 'cancelled';

export interface ChatRunSnapshot {
  runId: string;
  conversationId: string;
  assistantMessageId: string;
  status: ChatRunStatus;
  content: string;
  parts: ChatMessagePart[];
  toolCalls: ChatToolCallRecord[];
  error?: string;
  degradedNoTools?: boolean;
  storageWarning?: boolean;
}

export type ChatPushEvent =
  | { kind: 'ag-ui-event'; runId: string; event: AGUIEvent }
  | { kind: 'ag-ui-snapshot'; runId: string; snapshot: ChatRunSnapshot }
  | { kind: 'ag-ui-missing'; runId: string };

export interface DomToolRequest {
  name: ChatToolName;
  args: Record<string, unknown>;
}

export interface DomToolResult {
  ok: boolean;
  content: string;
  summary: string;
  error?: string;
}
