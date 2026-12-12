import { getTabbableEdges } from '@vean/aria/shared';

// Non-modal popovers are portalled outside the toolbar's tab order.
// Vean handles navigation inside the panel and restores focus on Escape.
export function enterPopover(event: KeyboardEvent) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const trigger = event.currentTarget as HTMLElement;
  const id = trigger.getAttribute('aria-controls');
  const panel = id && trigger.ownerDocument.getElementById(id);
  if (!panel || trigger.getAttribute('aria-expanded') !== 'true') return;
  const [first, last] = getTabbableEdges(panel);
  const target = event.shiftKey ? last : first;
  if (!target) return;
  event.preventDefault();
  target.focus();
}
