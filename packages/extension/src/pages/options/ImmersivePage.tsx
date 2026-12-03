import { useState } from 'react';
import { Button } from '@/src/components/ui/button';
import { Select } from '@/src/components/ui/fields';
import { ColumnsIcon, ListTreeIcon, TrashIcon, TypeIcon } from '@/src/components/ui/icons';
import { ListRow, SectionList } from '@/src/components/ui/list';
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

  const handleClear = async () => {
    if (!confirm('确定清空沉浸翻译的本地缓存？')) return;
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
              aria-label="默认正文字号"
              className="w-36"
              value={reader.fontSize}
              disabled={saving}
              onChange={(e) => {
                const fontSize = e.target.value as ReaderSettings['fontSize'];
                const label = READER_OPTIONS.fontSizes.find(([val]) => val === fontSize)?.[1] ?? fontSize;
                void onUpdateReader({ fontSize }).then((ok) => {
                  if (ok) onNotify(`已保存默认正文字号（${label}）。`, 'success');
                });
              }}
            >
              {READER_OPTIONS.fontSizes.map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </Select>
          }
        />

        <ListRow
          icon={<ColumnsIcon className="h-4 w-4" />}
          title="默认版心宽度"
          description="调整正文栏的最大宽度，适配不同屏幕尺寸。"
          right={
            <Select
              aria-label="默认版心宽度"
              className="w-36"
              value={reader.width}
              disabled={saving}
              onChange={(e) => {
                const width = e.target.value as ReaderSettings['width'];
                const label = READER_OPTIONS.widths.find(([val]) => val === width)?.[1] ?? width;
                void onUpdateReader({ width }).then((ok) => {
                  if (ok) onNotify(`已保存默认版心宽度（${label}）。`, 'success');
                });
              }}
            >
              {READER_OPTIONS.widths.map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </Select>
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
            <Button size="xs" variant="destructive" disabled={saving || clearing} onClick={() => void handleClear()}>
              {clearing ? '清空中…' : '清空缓存'}
            </Button>
          }
        />
      </SectionList>
    </div>
  );
}
