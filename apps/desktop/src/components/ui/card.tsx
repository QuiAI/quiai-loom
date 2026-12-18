import * as React from 'react';
import { cn } from '@/lib/utils';

export const Card = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        'rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-4 text-[var(--fg)] shadow-xs',
        className,
      )}
      {...props}
    />
  ),
);
Card.displayName = 'Card';
