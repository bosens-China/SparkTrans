import type { ReactNode } from 'react';
import * as CollapsiblePrimitive from '@radix-ui/react-collapsible';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { ChevronDownIcon } from './icons';

interface CollapsiblePanelProps {
  title: string;
  defaultOpen?: boolean;
  className?: string;
  children: ReactNode;
}

export function CollapsiblePanel({ title, defaultOpen = false, className, children }: CollapsiblePanelProps) {
  return (
    <CollapsiblePrimitive.Root
      defaultOpen={defaultOpen}
      className={twMerge(
        clsx('rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/50 px-4 py-3', className),
      )}
    >
      <CollapsiblePrimitive.Trigger className="group flex w-full cursor-pointer items-center justify-between gap-2 text-left text-xs font-medium text-[var(--text-muted)] select-none hover:text-[var(--text)]">
        <span>{title}</span>
        <ChevronDownIcon className="h-3.5 w-3.5 shrink-0 transition-transform duration-150 group-data-[state=open]:rotate-180" />
      </CollapsiblePrimitive.Trigger>
      <CollapsiblePrimitive.Content className="pt-4">{children}</CollapsiblePrimitive.Content>
    </CollapsiblePrimitive.Root>
  );
}
