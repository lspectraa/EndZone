import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

/** Roving focus inside a radiogroup: arrows move focus, Enter/Space/click picks. */
export function onRadioKeys(e: ReactKeyboardEvent<HTMLElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
  const group = e.currentTarget;
  const items = [...group.querySelectorAll<HTMLElement>('[role="radio"]')];
  const at = items.indexOf(document.activeElement as HTMLElement);
  let next = at;
  if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = items.length - 1;
  else next = (at + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
  e.preventDefault();
  e.stopPropagation();
  items.forEach((b, j) => (b.tabIndex = j === next ? 0 : -1));
  items[next]?.focus();
}
