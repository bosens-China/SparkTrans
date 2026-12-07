import { useRef, useState } from 'react';
import type { Profile } from '@/src/services/config';
import { SendArrowIcon, StopSquareIcon } from './ChatIcons';

interface ChatComposerProps {
  effectiveProfile: (Profile & { contextLength: number }) | undefined;
  isRunning: boolean;
  onSend: (text: string) => Promise<boolean>;
  onStop: () => void;
  onOpenProviders: () => void;
}

export function ChatComposer({ effectiveProfile, isRunning, onSend, onStop, onOpenProviders }: ChatComposerProps) {
  const [draft, setDraft] = useState('');
  const composingRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const adjustHeight = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(168, Math.max(44, el.scrollHeight))}px`;
  };

  const submit = async () => {
    const text = draft.trim();
    if (!text || isRunning) return;
    setDraft('');
    if (textareaRef.current) textareaRef.current.style.height = '44px';
    const ok = await onSend(text);
    if (!ok) {
      setDraft(text);
      requestAnimationFrame(() => adjustHeight(textareaRef.current));
    }
  };

  if (!effectiveProfile) {
    return (
      <div className="composer-wrap">
        <div className="provider-alert" role="alert">
          <span>尚未配置有效模型供应商（或缺少上下文长度），暂无法发送消息，历史记录仍可浏览。</span>
          <button type="button" className="primary-pill-btn" onClick={onOpenProviders}>
            前往配置供应商
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="composer-wrap">
      <div className="composer">
        <textarea
          ref={textareaRef}
          rows={1}
          placeholder="给 SparkTrans 发送消息…"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            adjustHeight(e.target);
          }}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !composingRef.current) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <div className="composer-bar">
          {isRunning ? (
            <button
              type="button"
              className="send-circle stop"
              onClick={onStop}
              aria-label="停止生成"
              data-tip="停止生成"
            >
              <StopSquareIcon size={13} fill="currentColor" strokeWidth={0} />
            </button>
          ) : (
            <button
              type="button"
              className="send-circle"
              disabled={!draft.trim()}
              onClick={() => void submit()}
              aria-label="发送消息"
              data-tip={draft.trim() ? '发送消息 (Enter)' : '输入消息后发送'}
            >
              <SendArrowIcon size={16} strokeWidth={2.2} />
            </button>
          )}
        </div>
      </div>
      <div className="composer-footnote">
        <span>内容由 AI 生成，请仔细甄别</span>
      </div>
    </div>
  );
}
