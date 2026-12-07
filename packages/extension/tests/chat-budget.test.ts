import { expect, it } from 'vitest';
import { buildChatMessages, ChatBudgetError, fitToolResults } from '@/src/core/chat-budget';
import type { OpenAIChatMessage } from '@/src/core/chat-client';
import { CHAT_TOOLS } from '@/src/core/chat-prompt';

it('fits successive DOM reads alongside page text and the current question', () => {
  const length = 8192;
  const page = {
    url: 'https://example.com',
    domain: 'example.com',
    pageTitle: 'Article',
    markdown: '正文'.repeat(12000),
  };
  const question = { id: 'q', role: 'user' as const, content: '请查看页面结构', createdAt: 1 };
  const messages: OpenAIChatMessage[] = buildChatMessages([question], '', page, length, true);
  for (const id of ['first', 'second']) {
    messages.push({
      role: 'assistant',
      content: null,
      tool_calls: [{ id, type: 'function', function: { name: 'get_dom_html', arguments: '{}' } }],
    });
    messages.push({ role: 'tool', tool_call_id: id, content: id + '"正文"'.repeat(4200) });
  }
  const fitted = fitToolResults(messages, length);
  expect(fitted[1]?.content).toBe(question.content);
  expect(fitted.filter((m) => m.role === 'tool').map((m) => m.tool_call_id)).toEqual(['first', 'second']);
  expect(fitted.at(-1)?.content).toContain('second');
  expect(fitted.at(-1)?.content).toContain('maxChars');
  expect(JSON.stringify(fitted).length + JSON.stringify(CHAT_TOOLS).length).toBeLessThanOrEqual(
    Math.floor(length * 0.8),
  );
  expect(() => buildChatMessages([{ ...question, content: '问'.repeat(10000) }], '', page, length, true)).toThrow(
    ChatBudgetError,
  );
});
