import { useState } from 'react';
import { Button } from '@/src/components/ui/button';
import { ConfirmDialog } from '@/src/components/ui/confirm-dialog';
import { ColumnsIcon, ListTreeIcon, SunMoonIcon, TrashIcon, TypeIcon } from '@/src/components/ui/icons';
import { ListRow, SectionList } from '@/src/components/ui/list';
import { Select } from '@/src/components/ui/select';
import { Switch } from '@/src/components/ui/switch';
import type { NotifyFn } from '@/src/components/ui/toast';
import { clearCache } from '@/src/services/cache';
import type { ReaderSettings, Settings } from '@/src/services/config';
import { READER_OPTIONS } from '@/src/shared/constants';

interface ImmersivePageProps {
  settings: Settings;
  saving: boolean;
  onUpdateReader: (patch: Partial<ReaderSettings>) => Promise<boolean>;
  onNotify: NotifyFn;
}

export function ImmersivePage({ settings, saving, onUpdateReader, onNotify }: ImmersivePageProps) {
  const reader = settings.readerSettings;
  const [clearing, setClearing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const handleClear = async () => {
    setConfirmOpen(false);
    setClearing(true);
    try {
      await clearCache('immersive');
      onNotify('已清空沉浸翻译缓存。', 'success');
    } catch {
      onNotify('清空沉浸翻译缓存失败。', 'error');
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
        沉浸翻译通过 Readability 提取网页正文并转为 Markdown，直出流式翻译后在全屏阅读层中渲染译文，适合技术长文与 SSG
        文档阅读。
      </p>

      <SectionList>
        <ListRow
          icon={<TypeIcon className="h-4 w-4" />}
          title="默认正文字号"
          description="控制沉浸阅读层中文章正文的默认字体大小。"
          right={
            <Select
              ariaLabel="默认正文字号"
              className="w-36"
              value={reader.fontSize}
              disabled={saving}
              onValueChange={(value) => {
                const fontSize = value as ReaderSettings['fontSize'];
                const label = READER_OPTIONS.fontSizes.find(([val]) => val === fontSize)?.[1] ?? fontSize;
                void onUpdateReader({ fontSize }).then((ok) => {
                  if (ok) onNotify(`已保存默认正文字号（${label}）。`, 'success');
                });
              }}
              options={READER_OPTIONS.fontSizes.map(([val, label]) => ({ value: val, label }))}
            />
          }
        />

        <ListRow
          icon={<ColumnsIcon className="h-4 w-4" />}
          title="默认版心宽度"
          description="调整正文栏的最大宽度，适配不同屏幕尺寸。"
          right={
            <Select
              ariaLabel="默认版心宽度"
              className="w-36"
              value={reader.width}
              disabled={saving}
              onValueChange={(value) => {
                const width = value as ReaderSettings['width'];
                const label = READER_OPTIONS.widths.find(([val]) => val === width)?.[1] ?? width;
                void onUpdateReader({ width }).then((ok) => {
                  if (ok) onNotify(`已保存默认版心宽度（${label}）。`, 'success');
                });
              }}
              options={READER_OPTIONS.widths.map(([val, label]) => ({ value: val, label }))}
            />
          }
        />

        <ListRow
          icon={<SunMoonIcon className="h-4 w-4" />}
          title="默认阅读主题"
          description="设置沉浸阅读层的默认配色模式，阅读时也可在顶栏随时切换。"
          right={
            <Select
              ariaLabel="默认阅读主题"
              className="w-36"
              value={reader.theme}
              disabled={saving}
              onValueChange={(value) => {
                const theme = value as ReaderSettings['theme'];
                const label = READER_OPTIONS.themes.find(([val]) => val === theme)?.[1] ?? theme;
                void onUpdateReader({ theme }).then((ok) => {
                  if (ok) onNotify(`已保存默认阅读主题（${label}）。`, 'success');
                });
              }}
              options={READER_OPTIONS.themes.map(([val, label]) => ({ value: val, label }))}
            />
          }
        />

        <ListRow
          icon={<ListTreeIcon className="h-4 w-4" />}
          title="默认展开侧边目录"
          description="宽屏设备打开阅读层时自动展开文章 H1–H3 导航大纲。"
          right={
            <Switch
              checked={reader.defaultTocOpen}
              disabled={saving}
              ariaLabel="默认展开侧边目录"
              onCheckedChange={(checked) =>
                void onUpdateReader({ defaultTocOpen: checked }).then((ok) => {
                  if (ok) onNotify(checked ? '已开启默认展开侧边目录。' : '已关闭默认展开侧边目录。', 'success');
                })
              }
            />
          }
        />

        <ListRow
          icon={<TrashIcon className="h-4 w-4" />}
          title="沉浸翻译本地缓存"
          description="整篇 Markdown 译文保存在本地 IndexedDB，再次阅读秒开。"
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
        title="清空沉浸翻译缓存"
        description="确定清空沉浸翻译的本地缓存？清空后再次阅读将重新请求模型。"
        confirmLabel="清空缓存"
        onConfirm={() => void handleClear()}
      />
    </div>
  );
}
