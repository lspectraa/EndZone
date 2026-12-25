import type { SourceEntry, SourcesState } from '../types';

/* Small text helpers for Settings › Sources (kept out of the component file for fast refresh). */

/** Menu summary: "4 · 1 failing". */
export function sourcesSummary(entries: readonly SourceEntry[]): string {
  if (entries.length === 0) return 'none yet';
  const failing = entries.filter((e) => e.status === 'failing').length;
  return `${entries.length}${failing ? ` · ${failing} failing` : ''}`;
}

/**
 * The phone's Sources card: "2 connected · 14 channels", or "2 connected · 1 failing". Only what
 * EndZone uses counts: sources that are on, and channels that are not hidden. A single stream link is
 * not a channel list.
 */
export function sourcesLine({ sources, entries = [] }: Pick<SourcesState, 'sources' | 'entries'>): string {
  const added = entries.length || sources.length;
  if (added === 0) return 'None added · EndZone ships with none';
  const on = entries.filter((e) => e.enabled);
  const working = on.filter((e) => e.status === 'working').length;
  const failing = on.filter((e) => e.status === 'failing').length;
  const channels = on
    .filter((e) => e.kind !== 'stream_link')
    .reduce((n, e) => n + Math.max(0, e.channelCount - e.hiddenCount), 0);
  const first = working > 0 ? `${working} connected` : `${added} added`;
  if (failing > 0) return `${first} · ${failing} failing`;
  return channels > 0 ? `${first} · ${channels} ${channels === 1 ? 'channel' : 'channels'}` : first;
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
