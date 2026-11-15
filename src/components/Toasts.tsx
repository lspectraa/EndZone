import { useEffect, useRef, useState } from 'react';

export interface ToastItem {
  id: string;
  text: string;
}

const SHOW_MS = 3500;

/** Polite live region for director switches, suggestions and confirmations. */
export function Toasts({ items }: { items: ToastItem[] }) {
  const seen = useRef(new Map<string, number>());
  const [, force] = useState(0);
  const now = Date.now();
  for (const t of items) if (!seen.current.has(t.id)) seen.current.set(t.id, now);
  const visible = items.filter((t) => now - (seen.current.get(t.id) ?? now) < SHOW_MS).slice(0, 3);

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
