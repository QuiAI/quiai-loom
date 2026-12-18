import { AlertCircle, Inbox, Loader2 } from 'lucide-react';

export { Button, buttonVariants, type ButtonProps } from '@/components/ui/button';
export { Badge, badgeVariants, type BadgeProps } from '@/components/ui/badge';
export { Card } from '@/components/ui/card';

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
      <div className="flex items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--fg-muted)]">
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
    <div className="flex items-center gap-2 rounded-md border border-dashed border-[var(--border)] px-3 py-2.5 text-xs text-[var(--fg-muted)]">
      <Inbox className="h-3.5 w-3.5 shrink-0" />
      <span>{text}</span>
    </div>
  );
}
