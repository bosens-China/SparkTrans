import { useState } from 'react';
import { Button } from '@/src/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/src/components/ui/card';
import { Textarea } from '@/src/components/ui/fields';
import { PromptIcon } from '@/src/components/ui/icons';
import type { NotifyFn } from '@/src/components/ui/toast';
import { translationPrompt } from '@/src/core/prompt';
import { DEFAULT_TRANSLATION_PROMPT, LIMITS } from '@/src/shared/constants';

interface PromptPageProps {
  value: string;
  saving: boolean;
  onSave: (value: string) => Promise<boolean>;
  onNotify: NotifyFn;
}

export function PromptPage({ value, saving, onSave, onNotify }: PromptPageProps) {
  const [editedDraft, setEditedDraft] = useState<string | null>(null);
  const draft = editedDraft ?? value;

  const handleSave = async (next = draft, restored = false) => {
    if (next.length > LIMITS.translationPromptMaxLength) {
      onNotify(`翻译提示词不能超过 ${LIMITS.translationPromptMaxLength} 个字符。`, 'error');
      return;
    }
    if (!(await onSave(next))) return;
    setEditedDraft(null);
    onNotify(restored ? '已恢复默认翻译提示词并保存。' : '翻译提示词已保存。', 'success');
  };

  return (
    <div className="flex flex-col gap-5">
      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
        两种翻译模式共用这一份用户提示词。请直接在此指定目标语言、语气风格与术语处理要求。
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
            rows={5}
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

      <details className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
        <summary className="cursor-pointer text-xs font-medium text-[var(--text)] select-none">
          查看注入后的完整系统提示词预览
        </summary>
        <div className="mt-4 flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <div className="text-[11px] font-medium text-[var(--text-muted)]">一键翻译模式（JSONL + 节点标记保护）</div>
            <pre className="overflow-x-auto rounded-lg bg-[var(--surface-muted)] p-3.5 font-mono text-[11px] leading-relaxed text-[var(--text)] whitespace-pre-wrap">
              {translationPrompt('one_click', draft)}
            </pre>
          </div>
          <div className="flex flex-col gap-2">
            <div className="text-[11px] font-medium text-[var(--text-muted)]">沉浸翻译模式（Markdown 直出流式）</div>
            <pre className="overflow-x-auto rounded-lg bg-[var(--surface-muted)] p-3.5 font-mono text-[11px] leading-relaxed text-[var(--text)] whitespace-pre-wrap">
              {translationPrompt('immersive', draft)}
            </pre>
          </div>
        </div>
      </details>
    </div>
  );
}
