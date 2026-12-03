import type { ComponentProps, ReactNode } from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function SectionList({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={twMerge(
        clsx(
          'overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] divide-y divide-[var(--border)]',
          className,
        ),
      )}
      {...props}
    />
  );
}

interface ListRowProps {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  right?: ReactNode;
  className?: string;
}

export function ListRow({ icon, title, description, right, className }: ListRowProps) {
  return (
    <div
      className={twMerge(
        clsx(
          'flex items-center justify-between gap-4 px-4 py-4 transition-colors hover:bg-[var(--surface-hover)]/60',
          className,
        ),
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3.5">
        {icon && (
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text)]">
            {icon}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--text)]">{title}</div>
          {description && (
            <div className="mt-1 flex items-center gap-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
              {description}
            </div>
          )}
        </div>
      </div>
      {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
    </div>
  );
}

export function StatusDot({ active, color }: { active?: boolean; color?: 'green' | 'amber' | 'red' | 'gray' }) {
  const tone = color ?? (active ? 'green' : 'gray');
  const bg =
    tone === 'green'
      ? 'bg-emerald-500'
      : tone === 'amber'
        ? 'bg-amber-500'
        : tone === 'red'
          ? 'bg-rose-500'
          : 'bg-zinc-400 dark:bg-zinc-500';
  return <span className={clsx('inline-block h-1.5 w-1.5 shrink-0 rounded-full', bg)} />;
}
