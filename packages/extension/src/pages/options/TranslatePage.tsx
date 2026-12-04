import { useState } from 'react';
import { Button } from '@/src/components/ui/button';
import { ConfirmDialog } from '@/src/components/ui/confirm-dialog';
import { CodeIcon, LayersIcon, TrashIcon } from '@/src/components/ui/icons';
import { ListRow, SectionList, StatusDot } from '@/src/components/ui/list';
import { Switch } from '@/src/components/ui/switch';
import type { NotifyFn } from '@/src/components/ui/toast';
import { clearCache } from '@/src/services/cache';
import type { Settings } from '@/src/services/config';

interface TranslatePageProps {
  settings: Settings;
  saving: boolean;
  onUpdateCodeBlocks: (enabled: boolean) => Promise<boolean>;
  onNotify: NotifyFn;
}

export function TranslatePage({ settings, saving, onUpdateCodeBlocks, onNotify }: TranslatePageProps) {
  const [clearing, setClearing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const handleClear = async () => {
    setConfirmOpen(false);
    setClearing(true);
    try {
      await clearCache('one_click');
      onNotify('已清空一键翻译缓存。', 'success');
    } catch {
      onNotify('清空一键翻译缓存失败。', 'error');
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
        一键翻译在原网页上直接替换文本节点，保留链接、事件与代码高亮结构，支持随时还原原文。
      </p>

      <SectionList>
        <ListRow
          icon={<CodeIcon className="h-4 w-4" />}
          title="翻译代码块中的注释与字符串"
          description={
            <>
              <StatusDot active={settings.translateCodeBlocks} />
              <span>开启时翻译 &lt;pre&gt; 代码块内的自然语言，并在回填前校验代码语法结构安全。</span>
            </>
          }
          right={
            <Switch
              checked={settings.translateCodeBlocks}
              disabled={saving}
              ariaLabel="翻译代码块中的注释与字符串"
              onCheckedChange={(checked) =>
                void onUpdateCodeBlocks(checked).then((ok) => {
                  if (ok)
                    onNotify(checked ? '已开启代码块注释与字符串翻译。' : '已关闭代码块注释与字符串翻译。', 'success');
                })
              }
            />
          }
        />

        <ListRow
          icon={<LayersIcon className="h-4 w-4" />}
          title="整篇上下文调度策略"
          description="正文与代码块合并评估：不超过上下文长度一半时整篇一次发送；超出时按广度均分切段并发。"
        />

        <ListRow
          icon={<TrashIcon className="h-4 w-4" />}
          title="一键翻译本地缓存"
          description="已翻译过的网页片段保存在本地 IndexedDB，命中时零开销秒开显示。"
          right={
            <Button size="xs" variant="destructive" disabled={saving || clearing} onClick={() => setConfirmOpen(true)}>
              {clearing ? '清空中…' : '清空缓存'}
            </Button>
          }
        />
      </SectionList>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="清空一键翻译缓存"
        description="确定清空一键翻译的本地缓存？清空后再次翻译网页将重新请求模型。"
        confirmLabel="清空缓存"
        onConfirm={() => void handleClear()}
      />
    </div>
  );
}
