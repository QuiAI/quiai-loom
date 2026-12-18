import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

export const badgeVariants = cva(
  'inline-flex items-center whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] font-medium transition-colors',
  {
    variants: {
      tone: {
        neutral: 'border-[var(--border)] bg-[var(--surface)] text-[var(--fg-muted)]',
        ok: 'border-[var(--border)] bg-[var(--surface)] text-[var(--ok-fg)]',
        success: 'border-[var(--border)] bg-[var(--surface)] text-[var(--ok-fg)]',
        warning: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
        danger: 'border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-fg)]',
      },
    },
    defaultVariants: {
      tone: 'neutral',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
