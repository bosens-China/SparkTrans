import { EventType } from '@ag-ui/core';
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createThinkTagSplitter, type ChatFetch } from '@/src/core/chat-client';
import { buildChatSystemPrompt } from '@/src/core/chat-prompt';
import { cancelChatRun, getChatRunSnapshot, onChatEvent, startChatRun } from '@/src/core/chat-runner';
import {
  clearAllConversations,
  deleteConversation,
  getConversation,
  saveConversation,
} from '@/src/services/chat-store';
import { defaults, type Settings } from '@/src/services/config';
import { listUsage } from '@/src/services/usage';
import { applyAguiEvent, createInitialChatSnapshot } from '@/src/shared/chat-agui';
import type { ChatPushEvent } from '@/src/shared/chat-types';

function sseResponse(lines: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) controller.enqueue(encoder.encode(line));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

const testSettings: Settings = {
  ...defaults,
  activeProfileId: 'p1',
  profiles: [
    {
      id: 'p1',
      name: 'Test LLM',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      model: 'gpt-5',
      provider: 'openai',
      contextLength: 32000,
      temperature: 0.3,
      maxConcurrency: 4,
      requestTimeout: 30,
    },
  ],
};

describe('chat-runner & AG-UI 1.0', () => {
  beforeEach(async () => {
    await clearAllConversations();
  });

  it('saves a partial reply with an error if the stream closes before completion', async () => {
    const { runId, conversationId } = await startChatRun({
      pageContext: { url: 'https://example.com', domain: 'example.com', pageTitle: 'Page', markdown: 'Page text' },
      userText: 'Hello',
      settings: testSettings,
      fetchImpl: async () => sseResponse(['data: {"choices":[{"delta":{"content":"Partial"}}]}\n\n']),
      execDomTool: vi.fn(),
    });
    await vi.waitFor(() => expect(getChatRunSnapshot(runId)?.status).toBe('failed'));
    const saved = await getConversation(conversationId);
    expect(saved?.messages.at(-1)).toMatchObject({ content: 'Partial', error: expect.stringContaining('提前结束') });
  });

  it('builds system prompts with required Markdown context for live pages and cross-page snapshots', () => {
    const livePrompt = buildChatSystemPrompt(
      '简洁回答',
      {
        url: 'https://example.com/a',
        domain: 'example.com',
        pageTitle: '示例页',
        markdown: '# 标题\n正文内容',
        allowDomTools: true,
        translationSummary: '当前网页已处于一键翻译状态',
      },
      16000,
      true,
    );
    expect(livePrompt).toContain('get_dom_tree');
    expect(livePrompt).toContain('get_dom_html');
    expect(livePrompt).toContain('# 标题\n正文内容');
    expect(livePrompt).toContain('当前网页已处于一键翻译状态');

    const crossPagePrompt = buildChatSystemPrompt(
      '简洁回答',
      {
        url: 'https://example.com/old',
        domain: 'example.com',
        pageTitle: '旧页面',
        markdown: '# 旧正文快照',
        allowDomTools: false,
      },
      16000,
      true,
    );
    expect(crossPagePrompt).toContain('并非本对话对应的原页面');
    expect(crossPagePrompt).toContain('# 旧正文快照');
    expect(crossPagePrompt).toContain('明确提示用户');
    expect(crossPagePrompt).not.toContain('前往原页');
  });

  it('splits streamed <think>...</think> blocks cleanly even when tags are split across chunks', () => {
    const reasons: string[] = [];
    const texts: string[] = [];
    const splitter = createThinkTagSplitter({
      onReasoning: (d) => reasons.push(d),
      onText: (d) => texts.push(d),
    });
    for (const chunk of ['<thi', 'nk>先分析', '一下</th', 'ink>最终答', '案']) {
      splitter.push(chunk);
    }
    splitter.flush();
    expect(reasons.join('')).toBe('先分析一下');
    expect(texts.join('')).toBe('最终答案');
  });

  it('emits standard AG-UI 1.0 events across reasoning -> tool -> reasoning -> text and auto-seals reasoning on text start', async () => {
    let callCount = 0;
    const fetchMock = vi.fn<ChatFetch>(async () => {
      callCount++;
      if (callCount === 1) {
        return sseResponse([
          'data: {"choices":[{"delta":{"reasoning_content":"先查一下 DOM 结构"}}]}\n\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"get_dom_tree","arguments":"{\\"maxDepth\\":3}"}}]}}]}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":100,"completion_tokens":20}}\n\n',
          'data: [DONE]\n\n',
        ]);
      }
      if (callCount === 2) {
        return sseResponse([
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_2","type":"function","function":{"name":"get_dom_html","arguments":"{\\"nodeId\\":\\"n2\\"}"}}]}}]}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":150,"completion_tokens":25}}\n\n',
          'data: [DONE]\n\n',
        ]);
      }
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"<think>再核对链接数量</think>侧边栏包含 "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"3 个链接。"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":220,"completion_tokens":15}}\n\n',
        'data: [DONE]\n\n',
      ]);
    });

    const events: ChatPushEvent[] = [];
    const off = onChatEvent((ev) => events.push(ev));

    const { runId, conversationId } = await startChatRun({
      pageContext: {
        url: 'https://example.com/docs',
        domain: 'example.com',
        pageTitle: 'Docs',
        markdown: '# Docs\nBody text',
        allowDomTools: true,
      },
      userText: '侧边栏里有什么？',
      settings: testSettings,
      fetchImpl: fetchMock,
      execDomTool: async (req) =>
        req.name === 'get_dom_tree'
          ? { ok: true, content: '[n2] <aside>', summary: '已读取 body 层级树（2 个节点）' }
          : { ok: true, content: '<aside>HUGE_RAW_HTML_NOT_STORED</aside>', summary: '已读取 n2 的 HTML' },
    });

    await vi.waitFor(() => {
      const done = events.some(
        (e) => e.runId === runId && e.kind === 'ag-ui-event' && e.event.type === EventType.RUN_FINISHED,
      );
      expect(done).toBe(true);
    });
    off();

    const aguiTypes = events
      .filter(
        (e): e is Extract<ChatPushEvent, { kind: 'ag-ui-event' }> => e.runId === runId && e.kind === 'ag-ui-event',
      )
      .map((e) => e.event.type);

    expect(aguiTypes).toContain(EventType.RUN_STARTED);
    expect(aguiTypes).toContain(EventType.REASONING_START);
    expect(aguiTypes).toContain(EventType.REASONING_MESSAGE_CONTENT);
    expect(aguiTypes).toContain(EventType.REASONING_END);
    expect(aguiTypes).toContain(EventType.TOOL_CALL_START);
    expect(aguiTypes).toContain(EventType.TOOL_CALL_RESULT);
    expect(aguiTypes).toContain(EventType.TEXT_MESSAGE_START);
    expect(aguiTypes).toContain(EventType.TEXT_MESSAGE_CONTENT);
    expect(aguiTypes).toContain(EventType.RUN_FINISHED);

    // Verify reducer marks reasoning streaming first, then done once text begins
    let snap = createInitialChatSnapshot(runId, conversationId, 'a1');
    let sawStreamingReasoning = false;
    let sealedOnText = false;
    for (const item of events) {
      if (item.kind !== 'ag-ui-event' || item.runId !== runId) continue;
      snap = applyAguiEvent(snap, item.event);
      if (item.event.type === EventType.REASONING_MESSAGE_CONTENT) {
        if (snap.parts.some((p) => p.type === 'reasoning' && p.status === 'streaming')) sawStreamingReasoning = true;
      }
      if (item.event.type === EventType.TEXT_MESSAGE_START) {
        sealedOnText = snap.parts.filter((p) => p.type === 'reasoning').every((p) => p.status === 'done');
      }
    }
    expect(sawStreamingReasoning).toBe(true);
    expect(sealedOnText).toBe(true);
    expect(snap.parts.map((p) => p.type)).toEqual(['reasoning', 'tool', 'tool', 'reasoning', 'text']);

    const saved = await getConversation(conversationId);
    expect(saved?.messages[1]?.content).toBe('侧边栏包含 3 个链接。');
    expect(saved?.messages[1]?.parts?.map((p) => p.type)).toEqual(['reasoning', 'tool', 'tool', 'reasoning', 'text']);
    expect(JSON.stringify(saved)).not.toContain('HUGE_RAW_HTML_NOT_STORED');

    const usageRecords = await listUsage();
    expect(usageRecords.some((r) => r.source === 'chat' && r.input === 220)).toBe(true);
  });

  it('automatically degrades to plain chat when provider rejects tool definitions', async () => {
    let attempt = 0;
    const fetchMock = vi.fn<ChatFetch>(async (_input, init) => {
      attempt++;
      const body = JSON.parse(String(init?.body ?? '{}')) as { tools?: unknown[] };
      if (attempt === 1) {
        expect(body.tools?.length).toBe(2);
        return new Response(
          JSON.stringify({ error: { message: 'This model does not support tools', code: 'unsupported_capability' } }),
          { status: 400 },
        );
      }
      expect(body.tools).toBeUndefined();
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"降级纯文本回答成功"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ]);
    });

    const events: ChatPushEvent[] = [];
    const off = onChatEvent((ev) => events.push(ev));

    const { runId, conversationId } = await startChatRun({
      pageContext: {
        url: 'https://example.com/plain',
        domain: 'example.com',
        pageTitle: 'Plain',
        markdown: 'Hello world',
        allowDomTools: true,
      },
      userText: '总结一下',
      settings: testSettings,
      fetchImpl: fetchMock,
      execDomTool: async () => ({ ok: true, content: '', summary: '' }),
    });

    await vi.waitFor(() => {
      expect(
        events.some((e) => e.runId === runId && e.kind === 'ag-ui-event' && e.event.type === EventType.RUN_FINISHED),
      ).toBe(true);
    });
    off();

    const saved = await getConversation(conversationId);
    expect(saved?.messages[1]?.content).toBe('降级纯文本回答成功');
    expect(saved?.messages[1]?.degradedNoTools).toBe(true);
  });

  it('reserves an existing conversation before saving and leaves it deleted if removed during generation', async () => {
    const pageContext = {
      url: 'https://example.com/a',
      domain: 'example.com',
      pageTitle: 'A',
      markdown: 'Page A content',
      allowDomTools: true,
    };
    const { conversation } = await saveConversation({
      id: 'shared',
      title: 'Shared',
      pinned: false,
      messages: [],
      createdAt: 1,
      updatedAt: 1,
      accessedAt: 1,
      url: pageContext.url,
      domain: pageContext.domain,
    });
    let finish!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const input = {
      conversationId: conversation.id,
      settings: testSettings,
      userText: 'hello',
      pageContext,
      fetchImpl: () => response,
      execDomTool: vi.fn(),
    };
    const first = startChatRun(input);
    await expect(startChatRun(input)).rejects.toThrow('正在生成');
    const { runId } = await first;
    await deleteConversation(conversation.id);
    finish(
      Response.json({
        choices: [{ message: { content: 'JSON 回复' } }],
        usage: { prompt_tokens: 12, completion_tokens: 4 },
      }),
    );
    await vi.waitFor(() =>
      expect(getChatRunSnapshot(runId)).toMatchObject({ status: 'completed', content: 'JSON 回复' }),
    );
    expect(await getConversation(conversation.id)).toBeUndefined();
    expect(await listUsage()).toEqual(
      expect.arrayContaining([expect.objectContaining({ input: 12, output: 4, estimated: false })]),
    );
    await expect(startChatRun(input)).rejects.toThrow('已被删除');
    await expect(startChatRun(input)).rejects.toThrow('已被删除');
  });

  it('supports cancelling an active run via AG-UI events', async () => {
    const fetchMock = vi.fn<ChatFetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    );
    const events: ChatPushEvent[] = [];
    const off = onChatEvent((ev) => events.push(ev));

    const { runId } = await startChatRun({
      pageContext: {
        url: 'https://example.com/c',
        domain: 'example.com',
        pageTitle: 'C',
        markdown: 'Page C',
        allowDomTools: true,
      },
      userText: 'hi',
      settings: testSettings,
      fetchImpl: fetchMock,
      execDomTool: async () => ({ ok: true, content: '', summary: '' }),
    });

    expect(cancelChatRun(runId)).toBe(true);
    await vi.waitFor(() => {
      expect(
        events.some((e) => e.runId === runId && e.kind === 'ag-ui-event' && e.event.type === EventType.RUN_FINISHED),
      ).toBe(true);
    });
    off();
  });

  it('uses saved Markdown snapshot and returns an explicit tool error without touching current tab DOM when continuing a conversation from another URL', async () => {
    await saveConversation({
      id: 'old-page-conv',
      domain: 'example.com',
      url: 'https://example.com/page-old',
      title: '旧页对话',
      pinned: false,
      pageMarkdown: '# 旧页正文快照\n只属于旧页的信息',
      messages: [{ id: 'm1', role: 'user', content: '之前问过', createdAt: 1 }],
      createdAt: 1,
      updatedAt: 1,
      accessedAt: 1,
    });

    let callCount = 0;
    const fetchMock = vi.fn<ChatFetch>(async (_input, init) => {
      callCount++;
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        tools?: unknown[];
        messages: Array<{ role: string; content: string }>;
      };
      if (callCount === 1) {
        expect(body.messages[0]?.content).toContain('只属于旧页的信息');
        expect(body.messages[0]?.content).not.toContain('当前页无关内容');
        return sseResponse([
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_x","type":"function","function":{"name":"get_dom_tree","arguments":"{}"}}]}}]}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
          'data: [DONE]\n\n',
        ]);
      }
      const toolReply = body.messages.find((m) => m.role === 'tool');
      expect(toolReply?.content).toContain('工具调用受限');
      expect(toolReply?.content).toContain('https://example.com/page-old');
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"当前不在原页面，无法读取该区域的实时 DOM。"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ]);
    });

    const execDomTool = vi.fn();
    const events: ChatPushEvent[] = [];
    const off = onChatEvent((ev) => events.push(ev));

    const { runId, conversationId } = await startChatRun({
      conversationId: 'old-page-conv',
      pageContext: {
        url: 'https://example.com/page-new',
        domain: 'example.com',
        pageTitle: '新页面',
        markdown: '当前页无关内容',
        allowDomTools: true,
      },
      userText: '帮我看看旧页侧边栏具体有什么',
      settings: testSettings,
      fetchImpl: fetchMock,
      execDomTool,
    });

    await vi.waitFor(() => {
      expect(
        events.some((e) => e.runId === runId && e.kind === 'ag-ui-event' && e.event.type === EventType.RUN_FINISHED),
      ).toBe(true);
    });
    off();

    expect(execDomTool).not.toHaveBeenCalled();
    const saved = await getConversation(conversationId);
    const assistant = saved?.messages.at(-1);
    expect(assistant?.toolCalls?.[0]?.status).toBe('error');
    expect(assistant?.toolCalls?.[0]?.error).toContain('工具调用受限');
    expect(assistant?.content).toContain('无法读取');
  });
});
