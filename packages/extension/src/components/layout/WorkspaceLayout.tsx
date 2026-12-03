import type { ReactNode } from 'react';
import { clsx } from 'clsx';
import { SparkIcon } from '@/src/components/ui/icons';
import { StatusDot } from '@/src/components/ui/list';

export interface NavItem {
  id: string;
  label: string;
  group: string;
  icon: ReactNode;
}

interface WorkspaceLayoutProps {
  navItems: NavItem[];
  activeId: string;
  onSelect: (id: string) => void;
  breadcrumb: string;
  headerRight?: ReactNode;
  activeModelLabel?: string;
  modelStatusColor?: 'green' | 'amber' | 'red' | 'gray';
  onOpenProviders?: () => void;
  topBanner?: ReactNode;
  statusMessage?: string;
  children: ReactNode;
}

export function WorkspaceLayout({
  navItems,
  activeId,
  onSelect,
  breadcrumb,
  headerRight,
  activeModelLabel,
  modelStatusColor,
  onOpenProviders,
  topBanner,
  statusMessage,
  children,
}: WorkspaceLayoutProps) {
  const groups = Array.from(new Set(navItems.map((item) => item.group)));
  const currentItem = navItems.find((item) => item.id === activeId);
  const dotColor = modelStatusColor ?? (activeModelLabel ? 'green' : 'gray');

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg)] text-[var(--text)] md:flex-row">
      {/* 左侧导航栏（桌面端左右分栏，窄屏顶部折叠） */}
      <aside className="flex shrink-0 flex-col border-b border-[var(--border)] bg-[var(--sidebar)] md:w-[220px] md:border-r md:border-b-0">
        <div className="flex h-12 items-center justify-between gap-2.5 px-4 md:h-13">
          <div className="flex items-center gap-2.5">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">
              <SparkIcon className="h-3.5 w-3.5" />
            </div>
            <span className="text-[14px] font-semibold tracking-tight whitespace-nowrap">SparkTrans</span>
          </div>
          {onOpenProviders && (
            <button
              type="button"
              onClick={onOpenProviders}
              className="flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-xs text-[var(--text-muted)] hover:text-[var(--text)] md:hidden"
            >
              <StatusDot color={dotColor} />
              <span className="max-w-[140px] truncate">{activeModelLabel || '未配置模型'}</span>
            </button>
          )}
        </div>

        {/* 窄屏横向导航 */}
        <nav className="flex gap-1 overflow-x-auto px-3 pb-2.5 md:hidden">
          {navItems.map((item) => {
            const selected = item.id === activeId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                className={clsx(
                  'flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs whitespace-nowrap transition-colors',
                  selected
                    ? 'border-[var(--border)] bg-[var(--surface)] font-medium text-[var(--text)] shadow-2xs'
                    : 'border-transparent bg-transparent text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]',
                )}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* 桌面端分组侧边栏 */}
        <nav className="hidden flex-1 space-y-5 overflow-y-auto px-2.5 py-2 md:block">
          {groups.map((group) => (
            <div key={group}>
              <div className="mb-1 px-2.5 text-[11px] font-medium text-[var(--text-muted)]">{group}</div>
              <div className="space-y-0.5">
                {navItems
                  .filter((item) => item.group === group)
                  .map((item) => {
                    const selected = item.id === activeId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelect(item.id)}
                        className={clsx(
                          'flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-1.5 text-left text-[13px] whitespace-nowrap transition-colors',
                          selected
                            ? 'border-[var(--border)] bg-[var(--surface)] font-medium text-[var(--text)] shadow-2xs'
                            : 'border-transparent bg-transparent text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]',
                        )}
                      >
                        <span className={selected ? 'text-[var(--text)]' : 'text-[var(--text-muted)]'}>
                          {item.icon}
                        </span>
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
              </div>
            </div>
          ))}
        </nav>

        {/* 侧栏底部模型状态指示 */}
        <div className="hidden border-t border-[var(--border)] px-3.5 py-2.5 md:block">
          <button
            type="button"
            onClick={onOpenProviders}
            className="flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left text-xs text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <StatusDot color={dotColor} />
            <span className="truncate">{activeModelLabel || '未配置激活模型（点击配置）'}</span>
          </button>
        </div>
      </aside>

      {/* 右侧纯白主工作区 */}
      <div className="flex min-w-0 flex-1 flex-col bg-[var(--surface-workspace)]">
        <header className="sticky top-0 z-10 flex h-12 items-center justify-between gap-4 border-b border-[var(--border)] bg-[var(--surface-workspace)]/90 px-5 backdrop-blur-sm md:h-13 md:px-6">
          <div className="flex items-center gap-1.5 text-[13px] whitespace-nowrap">
            <span className="text-[var(--text-muted)]">{breadcrumb}</span>
            <span className="text-[var(--text-muted)]">/</span>
            <span className="font-medium text-[var(--text)]">{currentItem?.label}</span>
          </div>
          {headerRight && <div className="flex items-center gap-2">{headerRight}</div>}
        </header>

        <main className="mx-auto w-full max-w-3xl flex-1 px-5 py-5 md:px-6 md:py-6">
          {topBanner && <div className="mb-4">{topBanner}</div>}
          {statusMessage && (
            <div
              role="status"
              className="mb-4 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2 text-[13px] text-[var(--text)]"
            >
              {statusMessage}
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
