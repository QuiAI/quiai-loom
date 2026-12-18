import * as React from 'react';
import { cn } from '@/lib/utils';

export const Card = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      style={{ backgroundImage: 'var(--card-bg)' }}
      className={cn(
        'rounded-xl border border-[var(--border)] p-4 text-[var(--fg)] shadow-[var(--card-shadow)] backdrop-blur-md transition-[border-color,box-shadow,transform] duration-200 hover:border-[var(--border-strong)]',
        className,
      )}
      {...props}
    />
  ),
);
Card.displayName = 'Card';
