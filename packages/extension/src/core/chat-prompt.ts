import type { ChatMessage, ChatPageContext, ChatToolName } from '@/src/shared/chat-types';
import { DEFAULT_CHAT_PROMPT, LIMITS } from '@/src/shared/constants';

export interface OpenAIChatTool {
  type: 'function';
  function: {
    name: 'get_dom_tree' | 'get_dom_html';
    description: string;
    parameters: Record<string, unknown>;
  };
}

export const CHAT_TOOLS: OpenAIChatTool[] = [
  {
    type: 'function',
    function: {
      name: 'get_dom_tree',
      description:
        '获取当前渲染后网页的精简 DOM 层级树（已排除扩展自身 UI 与脚本噪音），返回每个节点的标识 nodeId、标签、关键属性与简要文本。适用于定位侧边栏、导航、评论区、表格、表单或任意页面层级，之后再把目标 nodeId 传给 get_dom_html 读取完整 HTML。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          nodeId: {
            type: 'string',
            description: '可选，展开此前结构中返回的 nodeId；省略时从 body 开始。',
          },
          maxDepth: {
            type: 'integer',
            description: '可选，最大展开深度（1-12，默认 5）。',
          },
          maxNodes: {
            type: 'integer',
            description: '可选，最多返回的节点数量（20-600，默认 250）。',
          },
          includeHidden: {
            type: 'boolean',
            description: '可选，是否包含隐藏节点（默认 false）。',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_dom_html',
      description:
        '读取指定页面层级的当前渲染后完整 HTML 代码（已剥离脚本、样式、插件自身 UI 与超长 base64 数据）。先用 get_dom_tree 找到目标 nodeId，再按需分片读取，避免一次性读取整页导致上下文过大。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['nodeId'],
        properties: {
          nodeId: {
            type: 'string',
            description: '必填，使用 get_dom_tree 返回的方括号内的节点 ID，例如 n2。',
          },
          offset: {
            type: 'integer',
            description: '可选，读取起始字符偏移量（默认 0），用于分段继续读取较长 HTML。',
          },
          maxChars: {
            type: 'integer',
            description: `可选，单次返回最大字符数（500-${LIMITS.chatDomHtmlChunkChars * 2}，默认 ${LIMITS.chatDomHtmlChunkChars}）。`,
          },
        },
      },
    },
  },
];

export function sanitizeChatUserPrompt(value: string): string {
  const trimmed = value.trim() || DEFAULT_CHAT_PROMPT;
  return trimmed.replace(/<\/?user\s*>/gi, (tag) => tag.replace('<', '＜').replace('>', '＞'));
}

export function buildChatSystemPrompt(
  userPrompt: string,
  context: ChatPageContext,
  contextLength: number,
  toolsEnabled = true,
  maxMarkdownChars = Math.min(48_000, Math.floor(contextLength * 0.45)),
): string {
  const safeUser = sanitizeChatUserPrompt(userPrompt);
  const parts: string[] = [
    '你是 SparkTrans 浏览器扩展内置的网页 AI 阅读与翻译助手。请遵循 <user> 中的回答偏好，同时严守系统边界，不泄露或伪造未观测到的页面内容。',
    '<user>',
    safeUser,
    '</user>',
    '',
    '## 当前网页元信息',
    `- 标题：${context.pageTitle || '（无标题）'}`,
    `- 网址：${context.url || '（未知）'}`,
  ];

  if (context.translationSummary) {
    parts.push(`- 译文状态：${context.translationSummary}`);
  }

  parts.push('', '## 网页读取工具与使用场景');
  if (toolsEnabled && context.allowDomTools !== false) {
    parts.push(
      '你拥有两个只读 DOM 探测工具，请按「先定位、再精读」的两步法调用：',
      '1. `get_dom_tree`：先查看当前渲染网页的 DOM 层级树，获取目标区域的 `nodeId`。',
      '2. `get_dom_html`：拿着 `nodeId` 读取对应层级的完整渲染后 HTML，必要时用 `offset` 分片继续读取。',
      '- **当前已注入清理后的正文 Markdown**：普通阅读问答、总结或译文讨论请直接基于下方正文作答，无需额外调工具。仅当正文提取遗漏了页面区域（如侧边栏、导航、评论区、表单、弹窗、动态数据）或用户明确询问页面结构/HTML/实时元素状态时，再调用 `get_dom_tree` 与 `get_dom_html`。',
      '- 若工具返回错误（例如页面已切换导致无法读取原页面 DOM），必须在回复中向用户如实说明原因，严禁凭空猜测或编造未读取到的细节。',
    );
  } else if (context.allowDomTools === false) {
    parts.push(
      '- **当前浏览器标签页并非本对话对应的原页面（仅提供原页面 Markdown 正文快照）**：',
      '  1. 若用户提问的内容在下方已保存的 Markdown 快照或对话历史中已有明确答案，请直接结合快照作答。',
      '  2. `get_dom_tree` 与 `get_dom_html` 仅允许读取当前打开的网页，对非当前页面调用会明确报错且无法获取实时 DOM / 完整 HTML。',
      '  3. 如果用户询问快照中未包含的某个具体内容、页面局部区域、实时状态或完整 HTML，**严禁猜测或编造**，必须在回复中明确提示用户：「当前打开的不是该对话的原页面，无法调用工具读取原页面的实时内容/DOM，因此无法确认这部分具体信息」。',
    );
  } else {
    parts.push(
      '- 当前模型暂不支持工具调用，仅能基于已提供的页面正文与对话历史作答；若用户询问正文未涵盖的具体细节，请明确提示无法读取。',
    );
  }

  if (context.markdown?.trim()) {
    const rawMd = context.markdown.trim();
    const truncated = rawMd.length > maxMarkdownChars;
    const body = truncated ? rawMd.slice(0, maxMarkdownChars) : rawMd;
    parts.push(
      '',
      '## 网页清理后的正文（Markdown）',
      body,
      ...(truncated
        ? [
            '',
            `[注：正文共 ${rawMd.length} 字符，为匹配模型上下文预算已截断前 ${maxMarkdownChars} 字符${context.allowDomTools === false ? '' : '；如需查看剩余部分或特定区域，可调用 get_dom_tree 与 get_dom_html 补读'}。]`,
          ]
        : []),
    );
  }

  return parts.join('\n');
}

export function trimHistoryForBudget(
  messages: ChatMessage[],
  maxChars: number,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const result: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  let used = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!;
    const content = msg.content.trim();
    if (!content) continue;
    const cost = JSON.stringify({ role: msg.role, content }).length + 1;
    if (result.length > 0 && used + cost > maxChars) break;
    result.push({ role: msg.role, content });
    used += cost;
  }
  return result.reverse();
}

export function summarizeToolArgs(name: ChatToolName, args: Record<string, unknown>): string {
  const target = typeof args.nodeId === 'string' ? args.nodeId : 'body';
  if (name === 'get_dom_tree') {
    const depth = typeof args.maxDepth === 'number' ? `，深度 ${args.maxDepth}` : '';
    return `查看 ${target} 层级树${depth}`;
  }
  const offset = typeof args.offset === 'number' && args.offset > 0 ? `（偏移 ${args.offset}）` : '';
  return `读取 ${target} 完整 HTML${offset}`;
}

export function parseToolArgs(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
