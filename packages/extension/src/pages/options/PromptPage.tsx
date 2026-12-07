import { useState } from 'react';
import { Button } from '@/src/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/src/components/ui/card';
import { CollapsiblePanel } from '@/src/components/ui/collapsible';
import { Textarea } from '@/src/components/ui/fields';
import { PromptIcon, SparkIcon } from '@/src/components/ui/icons';
import type { NotifyFn } from '@/src/components/ui/toast';
import { buildChatSystemPrompt } from '@/src/core/chat-prompt';
import { translationPrompt } from '@/src/core/prompt';
import { DEFAULT_CHAT_PROMPT, DEFAULT_TRANSLATION_PROMPT, LIMITS } from '@/src/shared/constants';

interface PromptPageProps {
  value: string;
  chatValue: string;
  saving: boolean;
  onSave: (value: string) => Promise<boolean>;
  onSaveChat: (value: string) => Promise<boolean>;
  onNotify: NotifyFn;
}

export function PromptPage({ value, chatValue, saving, onSave, onSaveChat, onNotify }: PromptPageProps) {
  const [editedDraft, setEditedDraft] = useState<string | null>(null);
  const [editedChatDraft, setEditedChatDraft] = useState<string | null>(null);
  const draft = editedDraft ?? value;
  const chatDraft = editedChatDraft ?? chatValue;

  const handleSave = async (next = draft, restored = false) => {
    if (next.length > LIMITS.translationPromptMaxLength) {
      onNotify(`翻译提示词不能超过 ${LIMITS.translationPromptMaxLength} 个字符。`, 'error');
      return;
    }
    if (!(await onSave(next))) return;
    setEditedDraft(null);
    onNotify(restored ? '已恢复默认翻译提示词并保存。' : '翻译提示词已保存。', 'success');
  };

  const handleSaveChat = async (next = chatDraft, restored = false) => {
    if (next.length > LIMITS.chatPromptMaxLength) {
      onNotify(`聊天提示词不能超过 ${LIMITS.chatPromptMaxLength} 个字符。`, 'error');
      return;
    }
    if (!(await onSaveChat(next))) return;
    setEditedChatDraft(null);
    onNotify(restored ? '已恢复默认聊天提示词并保存。' : 'AI 聊天提示词已保存。', 'success');
  };

  return (
    <div className="flex flex-col gap-5">
      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
        分别配置网页翻译提示词（供一键翻译与沉浸阅读共用）与 AI 聊天专属提示词。
      </p>

      <Card className="flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text)]">
            <PromptIcon className="h-4 w-4" />
          </div>
          <div>
            <CardTitle>用户翻译提示词</CardTitle>
            <CardDescription>
              将通过 &lt;user&gt; XML 标签安全注入中文内置系统提示词，不破坏输出格式协议。
            </CardDescription>
          </div>
        </div>

        <div className="pt-1">
          <Textarea
            aria-label="翻译提示词"
            value={draft}
            maxLength={LIMITS.translationPromptMaxLength}
            rows={4}
            placeholder={DEFAULT_TRANSLATION_PROMPT}
            onChange={(e) => setEditedDraft(e.target.value)}
          />
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-[11px] text-[var(--text-muted)]">
            {draft.length} / {LIMITS.translationPromptMaxLength} 字符
          </span>
          <div className="flex gap-2">
            <Button disabled={saving} onClick={() => void handleSave(DEFAULT_TRANSLATION_PROMPT, true)}>
              恢复默认
            </Button>
            <Button variant="primary" disabled={saving} onClick={() => void handleSave()}>
              {saving ? '保存中…' : '保存提示词'}
            </Button>
          </div>
        </div>
      </Card>

      <Card className="flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text)]">
            <SparkIcon className="h-4 w-4" />
          </div>
          <div>
            <CardTitle>AI 聊天专属提示词</CardTitle>
            <CardDescription>
              用于定制网页 AI 抽屉的回答风格、译文解读方式与语言偏好，自动配合页面正文和 DOM 工具使用。
            </CardDescription>
          </div>
        </div>

        <div className="pt-1">
          <Textarea
            aria-label="AI 聊天提示词"
            value={chatDraft}
            maxLength={LIMITS.chatPromptMaxLength}
            rows={4}
            placeholder={DEFAULT_CHAT_PROMPT}
            onChange={(e) => setEditedChatDraft(e.target.value)}
          />
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-[11px] text-[var(--text-muted)]">
            {chatDraft.length} / {LIMITS.chatPromptMaxLength} 字符
          </span>
          <div className="flex gap-2">
            <Button disabled={saving} onClick={() => void handleSaveChat(DEFAULT_CHAT_PROMPT, true)}>
              恢复默认
            </Button>
            <Button variant="primary" disabled={saving} onClick={() => void handleSaveChat()}>
              {saving ? '保存中…' : '保存提示词'}
            </Button>
          </div>
        </div>
      </Card>

      <CollapsiblePanel title="查看注入后的完整系统提示词预览" className="rounded-xl bg-[var(--surface)] px-4 py-3.5">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <div className="text-[11px] font-medium text-[var(--text-muted)]">一键翻译模式（简化 HTML → JSONL）</div>
            <pre className="overflow-x-auto rounded-lg bg-[var(--surface-muted)] p-3.5 font-mono text-[11px] leading-relaxed text-[var(--text)] whitespace-pre-wrap">
              {translationPrompt('one_click', draft)}
            </pre>
          </div>
          <div className="flex flex-col gap-2">
            <div className="text-[11px] font-medium text-[var(--text-muted)]">沉浸阅读模式（Markdown 直出流式）</div>
            <pre className="overflow-x-auto rounded-lg bg-[var(--surface-muted)] p-3.5 font-mono text-[11px] leading-relaxed text-[var(--text)] whitespace-pre-wrap">
              {translationPrompt('immersive', draft)}
            </pre>
          </div>
          <div className="flex flex-col gap-2">
            <div className="text-[11px] font-medium text-[var(--text-muted)]">
              网页 AI 聊天模式（正文注入 + 双 DOM 工具）
            </div>
            <pre className="overflow-x-auto rounded-lg bg-[var(--surface-muted)] p-3.5 font-mono text-[11px] leading-relaxed text-[var(--text)] whitespace-pre-wrap">
              {buildChatSystemPrompt(
                chatDraft,
                {
                  url: 'https://example.com/article',
                  domain: 'example.com',
                  pageTitle: '示例网页',
                  markdown: '（此处为当前页面清理后的 Markdown 正文）',
                  allowDomTools: true,
                },
                32_000,
                true,
              )}
            </pre>
          </div>
        </div>
      </CollapsiblePanel>
    </div>
  );
}
