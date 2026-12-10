import type { SourceEntry } from '../types';

/* Small text helpers for Settings › Sources (kept out of the component file for fast refresh). */

/** Menu summary: "4 · 1 failing". */
export function sourcesSummary(entries: readonly SourceEntry[]): string {
  if (entries.length === 0) return 'none yet';
  const failing = entries.filter((e) => e.status === 'failing').length;
  return `${entries.length}${failing ? ` · ${failing} failing` : ''}`;
}

/** "checked 2 min ago" (UI clock; the core never reads one). */
export function checkedAgo(at: number | null, now: number): string {
  if (at == null) return 'not checked yet';
  const min = Math.max(0, Math.round((now - at) / 60_000));
  if (min < 1) return 'checked just now';
  if (min < 60) return `checked ${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `checked ${h} hr ago`;
  return `checked ${Math.round(h / 24)} d ago`;
}
