import type { Sport } from '../types';

/** A picture URL only when it is the shell's local `ezimg:` cache; anything else is not loaded. */
export function localImage(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith('ezimg:') || url.startsWith('http://ezimg.localhost')) return url;
  return null;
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
  college_football: 'CFB',
  pro_football: 'FB',
  hockey: 'HKY',
  basketball: 'BB',
  baseball: 'BSB',
  college_basketball: 'CBB',
  soccer: 'SOC',
};

export function sportGlyph(sport: Sport | null): string {
  if (!sport) return 'NEWS';
  return SPORT_GLYPH[sport];
}
