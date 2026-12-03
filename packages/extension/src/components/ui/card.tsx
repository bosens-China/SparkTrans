import type { ComponentProps } from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function Card({ className, ...props }: ComponentProps<'section'>) {
  return (
    <section
      className={twMerge(clsx('rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5', className))}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div className={twMerge(clsx('mb-4 flex items-start justify-between gap-3', className))} {...props} />;
}

export function CardTitle({ className, ...props }: ComponentProps<'h2'>) {
  return <h2 className={twMerge(clsx('text-sm font-semibold text-[var(--text)]', className))} {...props} />;
}

export function CardDescription({ className, ...props }: ComponentProps<'p'>) {
  return <p className={twMerge(clsx('mt-1 text-xs leading-relaxed text-[var(--text-muted)]', className))} {...props} />;
}
