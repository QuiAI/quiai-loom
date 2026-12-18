import { Cpu, GitBranch, Terminal } from 'lucide-react';
import { callerDisplayName, callerLogoSrc } from '@/lib/telemetryDisplay';
import { cn } from '@/lib/utils';

export function CallerLogo({
  caller,
  size = 'sm',
  className,
}: {
  caller: string;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const src = callerLogoSrc(caller);
  const key = caller.trim().toLowerCase();
  const dim = size === 'md' ? 'h-6 w-6' : 'h-4 w-4';
  const imgDim = size === 'md' ? 'h-4 w-4' : 'h-3.5 w-3.5';

  if (src) {
    return (
      <span
        className={cn(
          'inline-flex shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--bg)]',
          dim,
          className,
        )}
        title={callerDisplayName(caller)}
      >
        <img src={src} alt={callerDisplayName(caller)} className={cn('object-contain', imgDim)} />
      </span>
    );
  }

  const Icon = key === 'hook-cli' ? GitBranch : key === 'cli' ? Terminal : Cpu;
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--bg)] text-[var(--fg-muted)]',
        dim,
        className,
      )}
      title={callerDisplayName(caller)}
    >
      <Icon className={size === 'md' ? 'h-3.5 w-3.5' : 'h-3 w-3'} />
    </span>
  );
}
