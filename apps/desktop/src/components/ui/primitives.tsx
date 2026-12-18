import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';
import { AlertCircle, Inbox, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export function Button({
  className,
  variant = 'default',
  size = 'md',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'primary' | 'outline' | 'ghost';
  size?: 'sm' | 'md';
}) {
  return (
    <button
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer disabled:opacity-50',
        size === 'sm' ? 'h-7 px-2.5' : 'h-8 px-3',
        (variant === 'default' || variant === 'primary') && 'bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90',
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
  tone?: 'neutral' | 'ok' | 'success' | 'warning' | 'danger';
}) {
  const normalized = tone === 'success' ? 'ok' : tone;
  return (
    <span
      className={cn(
        'inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium',
        normalized === 'neutral' && 'border-[var(--border)] text-[var(--fg-muted)]',
        normalized === 'warning' && 'border-[var(--border)] text-[var(--fg-muted)]',
        normalized === 'ok' && 'border-[var(--border)] text-[var(--ok-fg)]',
        normalized === 'danger' && 'border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-fg)]',
      )}
    >
      {children}
    </span>
  );
}

export function StateBanner({
  kind,
  message,
  title,
  description,
}: {
  kind: 'loading' | 'empty' | 'error';
  message?: string;
  title?: string;
  description?: string;
}) {
  const text = message ?? [title, description].filter(Boolean).join('：');
  if (kind === 'loading') {
    return (
      <div className="flex items-center gap-2 rounded-md border border-[var(--border)] px-3 py-2 text-xs text-[var(--fg-muted)]">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span>{text}</span>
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
        <span>{text}</span>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 rounded-md border border-[var(--border)] px-3 py-2 text-xs text-[var(--fg-muted)]">
      <Inbox className="h-3.5 w-3.5 shrink-0" />
      <span>{text}</span>
    </div>
  );
}
