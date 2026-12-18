import * as React from 'react';
import { cn } from '@/lib/utils';

export const Card = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        'rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 text-[var(--fg)] shadow-[var(--card-shadow)] transition-[border-color,box-shadow] duration-150',
        className,
      )}
      {...props}
    />
  ),
);
Card.displayName = 'Card';
