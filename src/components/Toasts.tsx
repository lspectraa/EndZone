import { useEffect, useRef, useState } from 'react';

export interface ToastItem {
  id: string;
  text: string;
}

const SHOW_MS = 3500;
/** One toast at a time (01 Control Room): a stack would cover the clip strip. */
const MAX_VISIBLE = 1;

/**
 * Polite live region for director switches, suggestions and confirmations. `items` is newest
 * first. Toasts already in the first snapshot are history (the app just opened), so they are
 * never shown; after that each new toast shows for SHOW_MS, newest on top of the queue.
 */
export function Toasts({ items, ready = true }: { items: ToastItem[]; ready?: boolean }) {
  const seen = useRef<Map<string, number> | null>(null);
  const [, force] = useState(0);
  const now = Date.now();
  let visible: ToastItem[] = [];
  // Before the first snapshot nothing is shown; the live region stays mounted so screen readers
  // pick up later announcements.
  if (ready) {
    if (seen.current === null) seen.current = new Map(items.map((t) => [t.id, -Infinity]));
    const shown = seen.current;
    for (const t of items) if (!shown.has(t.id)) shown.set(t.id, now);
    visible = items.filter((t) => now - (shown.get(t.id) ?? -Infinity) < SHOW_MS).slice(0, MAX_VISIBLE);
  }

  useEffect(() => {
    if (!visible.length) return;
    const id = setTimeout(() => force((x) => x + 1), 500);
    return () => clearTimeout(id);
  });

  return (
    <div className="toasts" role="status" aria-live="polite">
      {visible.map((t) => (
        <div key={t.id} className="toast">
          {t.text}
        </div>
      ))}
    </div>
  );
}
