// Adapted from React Bits SpotlightCard by David Haz. See public/react-bits-license.md.
// https://github.com/DavidHDev/react-bits/tree/main/src/ts-default/Components/SpotlightCard
import type { HTMLAttributes, PointerEvent } from 'react';
import { cn } from '@/lib/utils';
import './SpotlightCard.css';

// Track only the card under the pointer. A plugin list needs no per-card window listeners.
function track(event: PointerEvent<HTMLDivElement>) {
  if (event.pointerType === 'touch') return;
  const card = event.currentTarget;
  const rect = card.getBoundingClientRect();
  card.style.setProperty('--spot-x', (event.clientX - rect.left) + 'px');
  card.style.setProperty('--spot-y', (event.clientY - rect.top) + 'px');
}

export function SpotlightCard({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('spotlight-card rounded-xl border border-[var(--border)] p-4 shadow-[var(--card-shadow)]', className)}
      onPointerMove={track} {...props}>
      {children}
    </div>
  );
}
