import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

export const badgeVariants = cva(
  'inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium tracking-tight transition-colors',
  {
    variants: {
      tone: {
        neutral: 'border-[var(--border)] bg-[var(--surface)] text-[var(--fg-muted)]',
        ok: 'border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-fg)]',
        success: 'border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-fg)]',
        warning: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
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
