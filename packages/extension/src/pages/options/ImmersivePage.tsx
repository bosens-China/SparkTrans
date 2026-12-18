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
      onNotify('已清空沉浸阅读缓存。', 'success');
    } catch {
      onNotify('清空沉浸阅读缓存失败。', 'error');
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
        沉浸阅读通过 mdream 将网页转为 Markdown，由模型直出流式翻译并在全屏阅读层中渲染译文，适合技术长文与 SSG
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
          description="设置沉浸阅读层的默认配色模式，可分别自定义浅色纸张与深色配色。"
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
          icon={
            <span
              className="inline-block h-4 w-4 rounded-full border border-black/15 dark:border-white/20"
              style={{
                backgroundColor:
                  READER_OPTIONS.lightThemes.find(([val]) => val === reader.lightTheme)?.[2] ?? '#f6f4ef',
              }}
              aria-hidden="true"
            />
          }
          title="浅色纸张配色"
          description={
            reader.theme === 'dark'
              ? '当前固定为深色模式；切换为「跟随系统」或「浅色」时生效。'
              : '针对技术长文与新闻排版调校的浅色纸张，阅读时也可在顶栏随时切换。'
          }
          right={
            <div className="flex flex-wrap items-center justify-end gap-1.5" role="group" aria-label="浅色纸张配色">
              {READER_OPTIONS.lightThemes.map(([val, label, bg, ink]) => {
                const active = reader.lightTheme === val;
                const disabled = saving || reader.theme === 'dark';
                return (
                  <button
                    key={val}
                    type="button"
                    disabled={disabled}
                    aria-pressed={active}
                    onClick={() => {
                      void onUpdateReader({ lightTheme: val }).then((ok) => {
                        if (ok) onNotify(`已保存浅色纸张配色（${label}）。`, 'success');
                      });
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
                        : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)] enabled:hover:bg-[var(--surface-hover)]'
                    } ${disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'}`}
                  >
                    <span
                      className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-black/20"
                      style={{ backgroundColor: bg }}
                      aria-hidden="true"
                    >
                      <span className="h-1.5 w-1.5 rounded-full opacity-75" style={{ backgroundColor: ink }} />
                    </span>
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          }
        />

        <ListRow
          icon={
            <span
              className="inline-block h-4 w-4 rounded-full border border-black/15 dark:border-white/20"
              style={{
                backgroundColor: READER_OPTIONS.darkThemes.find(([val]) => val === reader.darkTheme)?.[2] ?? '#16171a',
              }}
              aria-hidden="true"
            />
          }
          title="深色阅读配色"
          description={
            reader.theme === 'light'
              ? '当前固定为浅色模式；切换为「跟随系统」或「深色」时生效。'
              : '夜间低眩光深色配色，阅读时也可在顶栏随时切换。'
          }
          right={
            <div className="flex flex-wrap items-center justify-end gap-1.5" role="group" aria-label="深色阅读配色">
              {READER_OPTIONS.darkThemes.map(([val, label, bg, ink]) => {
                const active = reader.darkTheme === val;
                const disabled = saving || reader.theme === 'light';
                return (
                  <button
                    key={val}
                    type="button"
                    disabled={disabled}
                    aria-pressed={active}
                    onClick={() => {
                      void onUpdateReader({ darkTheme: val }).then((ok) => {
                        if (ok) onNotify(`已保存深色阅读配色（${label}）。`, 'success');
                      });
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
                        : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)] enabled:hover:bg-[var(--surface-hover)]'
                    } ${disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'}`}
                  >
                    <span
                      className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-white/25"
                      style={{ backgroundColor: bg }}
                      aria-hidden="true"
                    >
                      <span className="h-1.5 w-1.5 rounded-full opacity-80" style={{ backgroundColor: ink }} />
                    </span>
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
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
          title="沉浸阅读本地缓存"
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
        title="清空沉浸阅读缓存"
        description="确定清空沉浸阅读的本地缓存？清空后再次阅读将重新请求模型。"
        confirmLabel="清空缓存"
        onConfirm={() => void handleClear()}
      />
    </div>
  );
}
