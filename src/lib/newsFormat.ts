import type { FeedStatusView, NewsFeedPref, Sport } from '../types';

/**
 * A feed address reduced the way the core's `feed_key` does (host without `www.`, no scheme, no
 * trailing `/` or `.xml`), keeping the query so `?team=a` and `?team=b` stay two feeds.
 */
export function feedAddressKey(url: string): string | null {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = u.host.startsWith('www.') ? u.host.slice(4) : u.host;
    let path = u.pathname.replace(/\/+$/, '');
    if (path.endsWith('.xml')) path = path.slice(0, -4);
    return `${host}${path || '/'}${u.search}`;
  } catch {
    return null;
  }
}

/** The saved feed at this address, if any. Ids can't be compared: the core makes its own. */
export function feedAtAddress(feeds: NewsFeedPref[], url: string): NewsFeedPref | undefined {
  const key = feedAddressKey(url);
  if (key == null) return undefined;
  return feeds.find((feed) => feedAddressKey(feed.url) === key);
}

/** `ezimg://localhost/<key>` (`http://ezimg.localhost/<key>` on Windows and Android). */
const CACHED_IMAGE = /^(?:ezimg:\/\/localhost|http:\/\/ezimg\.localhost)\/[0-9a-f]{32}$/;

/** A picture URL only when it is the shell's local `ezimg:` cache; anything else is not loaded. */
export function localImage(url: string | null | undefined): string | null {
  return url && CACHED_IMAGE.test(url) ? url : null;
}

/** The News page order, as the core sorts it: newest first, then by id. */
export function newestFirst(a: { at: number; id: string }, b: { at: number; id: string }): number {
  if (a.at !== b.at) return b.at - a.at;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * True when a story comes after the "Show more" cursor in {@link newestFirst} order. Without an
 * id the cursor is a plain time: only older stories follow it.
 */
export function afterCursor(
  item: { at: number; id: string },
  before: number,
  beforeId?: string | null,
): boolean {
  return item.at < before || (item.at === before && beforeId != null && item.id > beforeId);
}

/** Relative age from the snapshot clock. Never reads the system clock. */
export function ageFrom(now: number, at: number): string {
  const ms = Math.max(0, now - at);
  if (ms < 60_000) return 'just now';
  const min = Math.floor(ms / 60_000);
  if (min < 60) return min === 1 ? '1 min ago' : `${min} min ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return hr === 1 ? '1 hour ago' : `${hr} hours ago`;
  const day = Math.floor(hr / 24);
  return day === 1 ? '1 day ago' : `${day} days ago`;
}

export type DayGroup = 'Today' | 'Yesterday' | 'Earlier';

/** Local civil day of `now` versus `at`. */
export function dayGroup(now: number, at: number): DayGroup {
  const start = (ms: number) => {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const diff = Math.round((start(now) - start(at)) / 86_400_000);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return 'Earlier';
}

/** "Provided by ESPN." for a built-in publisher, "Added by you." for a feed the user added. */
export function attribution(item: { builtin: boolean; source: string }): string {
  if (!item.builtin) return 'Added by you.';
  const src = item.source.toLowerCase();
  if (src.includes('yahoo')) return 'Provided by Yahoo.';
  if (src.includes('espn')) return 'Provided by ESPN.';
  return `Provided by ${item.source}.`;
}

const SPORT_GLYPH: Record<Sport, string> = {
  college_football: 'NCAAF',
  pro_football: 'NFL',
  hockey: 'NHL',
  basketball: 'NBA',
  baseball: 'MLB',
  college_basketball: 'NCAAB',
  soccer: 'EPL',
  mma: 'MMA',
};

export function sportGlyph(sport: Sport | null): string {
  if (!sport) return 'NEWS';
  return SPORT_GLYPH[sport];
}

/** The short feed status in the News aside: "Updated 4 min ago", "Not working", "Paused". */
export function feedStatusShort(feed: FeedStatusView, now: number): string {
  switch (feed.state) {
    case 'working':
      return feed.lastOkAt != null ? `Updated ${ageFrom(now, feed.lastOkAt)}` : 'Working';
    case 'failing':
      return 'Not working';
    case 'paused':
      return 'Paused';
    case 'checking':
      return 'Checking…';
    case 'new':
      return 'Not checked yet';
    default: {
      const never: never = feed.state;
      return never;
    }
  }
}

/** The status line on a Manage feeds row: "Working · checked 4 min ago · 26 stories". */
export function feedStatusLine(feed: FeedStatusView, now: number): string {
  switch (feed.state) {
    case 'working': {
      const parts = ['Working'];
      if (feed.lastOkAt != null) parts.push(`checked ${ageFrom(now, feed.lastOkAt)}`);
      parts.push(feed.items === 1 ? '1 story' : `${feed.items} stories`);
      return parts.join(' · ');
    }
    case 'failing':
      return `Failing · ${feed.reason ?? `${feed.host} didn't answer`}`;
    case 'paused':
      return 'Paused';
    case 'checking':
      return 'Checking…';
    case 'new':
      return 'Not checked yet';
    default: {
      const never: never = feed.state;
      return never;
    }
  }
}
