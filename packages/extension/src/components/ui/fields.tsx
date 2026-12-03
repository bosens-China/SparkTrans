import type { ComponentProps } from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

const fieldClasses =
  'w-full rounded-lg border border-[var(--border)] bg-[var(--surface-input)] px-3 py-2 text-[13px] text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400/20 disabled:opacity-50 dark:focus:border-zinc-500';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input className={twMerge(clsx('h-9', fieldClasses, className))} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      className={twMerge(clsx(fieldClasses, 'min-h-[132px] px-3.5 py-2.5 leading-relaxed resize-y', className))}
      {...props}
    />
  );
}

export function Select({ className, ...props }: ComponentProps<'select'>) {
  return <select className={twMerge(clsx('h-9 cursor-pointer', fieldClasses, className))} {...props} />;
}
