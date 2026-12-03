import type { ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

const badgeVariants = cva('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium', {
  variants: {
    variant: {
      neutral: 'bg-[var(--surface-muted)] text-[var(--text-muted)]',
      success: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
      warning: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
      danger: 'bg-rose-500/12 text-rose-700 dark:text-rose-300',
      info: 'bg-blue-500/12 text-blue-700 dark:text-blue-300',
    },
  },
  defaultVariants: { variant: 'neutral' },
});

export function Badge({ className, variant, ...props }: ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return <span className={twMerge(clsx(badgeVariants({ variant }), className))} {...props} />;
}
