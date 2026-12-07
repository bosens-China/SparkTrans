import type { OpenAIChatMessage } from './chat-client';
import { buildChatSystemPrompt, CHAT_TOOLS, trimHistoryForBudget } from './chat-prompt';
import type { ChatMessage, ChatPageContext } from '@/src/shared/chat-types';

export class ChatBudgetError extends Error {
  constructor() {
    super('模型上下文不足以容纳本轮对话，请缩短问题、新建对话或在插件选项中调整模型。');
  }
}

// The estimates include JSON escaping and reserve space for the model's reply.
function inputLimit(contextLength: number, tools: boolean): number {
  return Math.floor(contextLength * 0.8) - (tools ? JSON.stringify(CHAT_TOOLS).length : 0);
}

export function buildChatMessages(
  history: ChatMessage[],
  userPrompt: string,
  page: ChatPageContext,
  contextLength: number,
  tools: boolean,
): OpenAIChatMessage[] {
  const limit = inputLimit(contextLength, tools);
  const prompt = (chars: number) => buildChatSystemPrompt(userPrompt, page, contextLength, tools, chars);
  const latest = trimHistoryForBudget(history, 0);
  const cost = (system: string) => JSON.stringify([{ role: 'system', content: system }, ...latest]).length;
  const available = limit - cost(prompt(0));
  if (available < 0) throw new ChatBudgetError();
  // Leave space for a tool call and its result before filling the request with page text and history.
  const spare = tools ? Math.min(2048, Math.floor(available * 0.25)) : 0;
  let chars = Math.min(page.markdown.length, 48_000, Math.floor((available - spare) * 0.65));
  let system = prompt(chars);
  while (chars > 0 && cost(system) > limit - spare) {
    chars = Math.floor(chars / 2);
    system = prompt(chars);
  }
  const historyBudget = Math.min(32_000, limit - spare - JSON.stringify([{ role: 'system', content: system }]).length);
  return [{ role: 'system', content: system }, ...trimHistoryForBudget(history, historyBudget)];
}

// Estimate one character per token, with room left for the reply and message framing.
export function fitToolResults(messages: OpenAIChatMessage[], contextLength: number): OpenAIChatMessage[] {
  if (!messages.some((message) => message.role === 'tool')) return messages;
  const result = messages.map((message) => (message.role === 'tool' ? { ...message, content: '' } : message));
  let remaining = inputLimit(contextLength, true) - JSON.stringify(result).length;
  const omitted = '工具结果已因上下文限制省略。';
  const toolCount = result.filter((message) => message.role === 'tool').length;
  remaining -= omitted.length * toolCount;
  if (remaining < 1) throw new ChatBudgetError();

  // Keep the latest observation first. Preserve every tool_call_id even when older output is omitted.
  for (let i = result.length - 1; i >= 0; i--) {
    const message = result[i]!;
    if (message.role !== 'tool') continue;
    const content = messages[i]!.content ?? '';
    const allowance = remaining + omitted.length;
    const hint = '\n[工具结果已截断。HTML 请从本次 offset 用较小的 maxChars 重新分片读取，层级树请指定子节点。]';
    let fitted = content;
    if (JSON.stringify(content).length - 2 > allowance) {
      const prefixBudget = allowance - (JSON.stringify(hint).length - 2);
      let end = Math.max(0, prefixBudget);
      while (end > 0 && JSON.stringify(content.slice(0, end)).length - 2 > prefixBudget) {
        end = Math.floor(end * 0.8);
      }
      fitted = end ? content.slice(0, end) + hint : omitted;
    }
    message.content = fitted;
    remaining += omitted.length - (JSON.stringify(fitted).length - 2);
  }
  return result;
}
