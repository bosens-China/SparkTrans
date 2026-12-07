import { useState } from 'react';
import { copyTextToClipboard } from '@/src/dom/clipboard';
import { resolveMessageParts } from '@/src/shared/chat-agui';
import type { ChatMessage, ChatReasoningPart, ChatToolPart } from '@/src/shared/chat-types';
import { AlertIcon, CheckIcon, ChevronIcon, CopyIcon, ThinkIcon, ToolCodeIcon, ToolTreeIcon } from './ChatIcons';
import { ChatMarkdown } from './ChatMarkdown';

interface ChatMessageItemProps {
  message: ChatMessage;
  streaming: boolean;
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
}

function formatDuration(ms?: number): string {
  if (!ms || ms < 100) return '';
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function formatMessageTime(timestamp: number): string {
  const target = new Date(timestamp);
  const now = new Date();
  const hh = String(target.getHours()).padStart(2, '0');
  const mm = String(target.getMinutes()).padStart(2, '0');
  const sameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  if (sameDay) return `${hh}:${mm}`;
  const month = String(target.getMonth() + 1).padStart(2, '0');
  const day = String(target.getDate()).padStart(2, '0');
  if (target.getFullYear() === now.getFullYear()) return `${month}-${day} ${hh}:${mm}`;
  return `${target.getFullYear()}-${month}-${day} ${hh}:${mm}`;
}

function ReasoningBlock({ part, defaultExpanded }: { part: ChatReasoningPart; defaultExpanded: boolean }) {
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const isOpen = manualOpen ?? defaultExpanded;
  const durationLabel = formatDuration(part.durationMs);

  return (
    <div className="reasoning-block" data-streaming={part.status === 'streaming'}>
      <button
        type="button"
        className="reasoning-toggle"
        aria-expanded={isOpen}
        data-tip={isOpen ? '收起思考过程' : '展开思考过程'}
        onClick={() => setManualOpen(!isOpen)}
      >
        <ThinkIcon size={13} strokeWidth={1.85} className={part.status === 'streaming' ? 'spin-soft' : undefined} />
        <span>
          {part.status === 'streaming'
            ? '正在深度思考…'
            : durationLabel
              ? `已深度思考（用时 ${durationLabel}）`
              : '已深度思考'}
        </span>
        <ChevronIcon size={13} strokeWidth={1.85} className="reasoning-chevron" data-open={isOpen} />
      </button>
      <div className="collapsible-box" data-open={isOpen} aria-hidden={!isOpen}>
        <div className="collapsible-inner">
          <div className="reasoning-body">{part.content || '…'}</div>
        </div>
      </div>
    </div>
  );
}

function ToolCallBlock({ part }: { part: ChatToolPart }) {
  const [expanded, setExpanded] = useState(false);
  const Icon = part.name === 'get_dom_html' ? ToolCodeIcon : ToolTreeIcon;
  const hasMeta = Boolean(part.resultSummary || part.error);

  return (
    <div className="tool-block" data-status={part.status}>
      <button
        type="button"
        className="tool-summary"
        disabled={!hasMeta}
        aria-expanded={hasMeta ? expanded : undefined}
        data-tip={hasMeta ? (expanded ? '收起工具返回摘要' : '展开工具返回摘要') : undefined}
        onClick={() => {
          if (hasMeta) setExpanded((v) => !v);
        }}
      >
        <span className="tool-icon">
          <Icon size={13} strokeWidth={1.85} />
        </span>
        <span className="tool-label">{part.argsSummary}</span>
        <span className="tool-state">
          {part.status === 'running' ? (
            <span className="pulse-dot" />
          ) : part.status === 'done' ? (
            <CheckIcon size={12} strokeWidth={2.2} />
          ) : (
            <AlertIcon size={12} strokeWidth={2} />
          )}
        </span>
        {hasMeta && <ChevronIcon size={12} strokeWidth={1.85} className="reasoning-chevron" data-open={expanded} />}
      </button>
      {hasMeta && (
        <div className="collapsible-box" data-open={expanded} aria-hidden={!expanded}>
          <div className="collapsible-inner">
            <div className="tool-meta">{part.error ? `错误：${part.error}` : part.resultSummary}</div>
          </div>
        </div>
      )}
    </div>
  );
}

export function ChatMessageItem({ message, streaming, onNotify }: ChatMessageItemProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void copyTextToClipboard(document, message.content)
      .then(() => {
        setCopied(true);
        onNotify('已复制到剪贴板', 'success');
        setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => onNotify('复制失败，请重试', 'error'));
  };

  if (message.role === 'user') {
    return (
      <div className="msg-row user">
        <div className="user-bubble">{message.content}</div>
        <div className="msg-actions user-actions">
          <button
            type="button"
            className="action-icon-btn"
            onClick={handleCopy}
            aria-label="复制问题"
            data-tip={copied ? '已复制' : '复制问题'}
          >
            {copied ? <CheckIcon size={14} strokeWidth={2} /> : <CopyIcon size={14} strokeWidth={1.85} />}
          </button>
        </div>
      </div>
    );
  }

  const parts = resolveMessageParts(message);
  let lastTextPartIndex = -1;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i]?.type === 'text') {
      lastTextPartIndex = i;
      break;
    }
  }

  return (
    <div className="msg-row assistant">
      <div className="assistant-wrap">
        {message.degradedNoTools && (
          <div className="degrade-note">当前模型暂不支持工具调用，已自动切换为纯文本模式回答。</div>
        )}

        {parts.length > 0 ? (
          parts.map((part, idx) => {
            if (part.type === 'reasoning') {
              return (
                <ReasoningBlock key={part.id} part={part} defaultExpanded={streaming && part.status === 'streaming'} />
              );
            }
            if (part.type === 'tool') {
              return <ToolCallBlock key={part.id} part={part} />;
            }
            return (
              <ChatMarkdown
                key={part.id}
                content={part.content}
                streaming={streaming && idx === lastTextPartIndex}
                onNotify={onNotify}
              />
            );
          })
        ) : streaming ? (
          <div className="typing">
            <span className="pulse-dot" />
            <span>正在生成回复…</span>
          </div>
        ) : null}

        {message.error && <div className="error-note">{message.error}</div>}

        {!streaming && message.content && (
          <div className="msg-actions">
            <button
              type="button"
              className="action-icon-btn"
              onClick={handleCopy}
              aria-label="复制回复"
              data-tip={copied ? '已复制' : '复制 Markdown'}
            >
              {copied ? <CheckIcon size={14} strokeWidth={2} /> : <CopyIcon size={14} strokeWidth={1.85} />}
            </button>
            <span className="msg-time" data-tip={new Date(message.completedAt ?? message.createdAt).toLocaleString()}>
              {formatMessageTime(message.completedAt ?? message.createdAt)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
