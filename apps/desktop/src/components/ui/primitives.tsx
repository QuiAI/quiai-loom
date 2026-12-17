import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';
import { AlertCircle, Inbox, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export function Button({
  className,
  variant = 'default',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'outline' | 'ghost';
}) {
  return (
    <button
      className={cn(
        'inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50',
        variant === 'default' && 'bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90',
        variant === 'outline' && 'border border-[var(--border)] bg-transparent text-[var(--fg)] hover:bg-[var(--surface)]',
        variant === 'ghost' && 'bg-transparent text-[var(--fg-muted)] hover:bg-[var(--surface)] hover:text-[var(--fg)]',
        className,
      )}
      {...props}
    />
  );
}

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-4',
        className,
      )}
      {...props}
    />
  );
}

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'ok' | 'danger';
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium',
        tone === 'neutral' && 'border-[var(--border)] text-[var(--fg-muted)]',
        tone === 'ok' && 'border-[var(--border)] text-[var(--ok-fg)]',
        tone === 'danger' && 'border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-fg)]',
      )}
    >
      {children}
    </span>
  );
}

export function StateBanner({
  kind,
  message,
}: {
  kind: 'loading' | 'empty' | 'error';
  message: string;
}) {
  if (kind === 'loading') {
    return (
      <div className="flex items-center gap-2 rounded-md border border-[var(--border)] px-3 py-2 text-xs text-[var(--fg-muted)]">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span>{message}</span>
      </div>
    );
  }
  if (kind === 'error') {
    return (
      <div
        role="alert"
        className="flex items-center gap-2 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger-fg)]"
      >
        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
        <span>{message}</span>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 rounded-md border border-[var(--border)] px-3 py-2 text-xs text-[var(--fg-muted)]">
      <Inbox className="h-3.5 w-3.5 shrink-0" />
      <span>{message}</span>
    </div>
  );
}
