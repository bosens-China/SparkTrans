import { useEffect, useRef } from 'react';
import type { ChatMessage } from '@/src/shared/chat-types';
import { BrandLogo } from './ChatIcons';
import { ChatMessageItem } from './ChatMessageItem';

const STARTER_PROMPTS = [
  '帮我总结这个网页的核心要点',
  '解释页面里比较关键的专业术语',
  '结合当前译文，帮我核对并解释重点段落',
];

interface ChatMessageListProps {
  messages: ChatMessage[];
  streamingMessageId?: string;
  canSend: boolean;
  onQuickPrompt: (text: string) => void;
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
}

export function ChatMessageList({
  messages,
  streamingMessageId,
  canSend,
  onQuickPrompt,
  onNotify,
}: ChatMessageListProps) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const lastMsg = messages.at(-1);
  const lastContentLen = lastMsg?.content.length ?? 0;
  const lastParts = lastMsg?.parts ?? [];
  const lastPartLen = lastParts.reduce(
    (sum, part) => sum + (part.type === 'tool' ? part.status.length : part.content.length),
    0,
  );

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, lastContentLen, lastParts.length, lastPartLen]);

  if (messages.length === 0) {
    return (
      <div className="messages">
        <div className="empty">
          <div className="empty-emblem" aria-hidden="true">
            <BrandLogo size={42} />
          </div>
          <div className="empty-title">有什么可以帮你的？</div>
          <div className="empty-desc">
            已自动读取当前网页清理后的正文 Markdown，也可按需通过 DOM 工具查看任意层级的完整 HTML。
          </div>
          <div className="starters">
            {STARTER_PROMPTS.map((promptText) => (
              <button
                key={promptText}
                type="button"
                className="starter-btn"
                disabled={!canSend}
                onClick={() => onQuickPrompt(promptText)}
              >
                {promptText}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="messages">
      {messages.map((msg) => (
        <ChatMessageItem
          key={msg.id}
          message={msg}
          streaming={Boolean(streamingMessageId && msg.id === streamingMessageId)}
          onNotify={onNotify}
        />
      ))}
      <div ref={endRef} />
    </div>
  );
}
