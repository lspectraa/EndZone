import type { FeedStatusView } from '../types';
import {
  afterCursor,
  ageFrom,
  attribution,
  dayGroup,
  feedStatusLine,
  feedStatusShort,
  newestFirst,
} from './newsFormat';

describe('newsFormat', () => {
  it('pages past stories that share the cursor time (Dec 10 audit E5)', () => {
    const items = [
      { id: 'b', at: 100 },
      { id: 'old', at: 50 },
      { id: 'a', at: 100 },
      { id: 'c', at: 100 },
    ].sort(newestFirst);
    expect(items.map((i) => i.id)).toEqual(['a', 'b', 'c', 'old']);
    const next = items.filter((i) => afterCursor(i, 100, 'a')).map((i) => i.id);
    expect(next).toEqual(['b', 'c', 'old']);
    expect(items.filter((i) => afterCursor(i, 100)).map((i) => i.id)).toEqual(['old']);
  });

  it('ages and day groups from snap.now', () => {
    const now = new Date(2026, 11, 11, 15, 0, 0).getTime();
    expect(ageFrom(now, now - 30_000)).toBe('just now');
    expect(ageFrom(now, now - 4 * 60_000)).toBe('4 min ago');
    expect(ageFrom(now, now - 2 * 3_600_000)).toBe('2 hours ago');
    expect(ageFrom(now, now - 26 * 3_600_000)).toBe('1 day ago');
    expect(dayGroup(now, new Date(2026, 11, 11, 9, 0, 0).getTime())).toBe('Today');
    expect(dayGroup(now, new Date(2026, 11, 10, 21, 0, 0).getTime())).toBe('Yesterday');
    expect(dayGroup(now, new Date(2026, 11, 8, 12, 0, 0).getTime())).toBe('Earlier');
    expect(attribution({ builtin: true, source: 'ESPN College Football' })).toBe('Provided by ESPN.');
    expect(attribution({ builtin: true, source: 'Yahoo College Football' })).toBe('Provided by Yahoo.');
    expect(attribution({ builtin: false, source: 'My feed' })).toBe('Added by you.');
  });

  it('words feed status for the aside and the Manage feeds row', () => {
    const now = 10_000_000;
    const base: FeedStatusView = {
      id: 'f',
      label: 'Cedar notes',
      host: 'cedar.example',
      builtin: false,
      enabled: true,
      sport: null,
      team: null,
      order: 0,
      state: 'working',
      reason: null,
      lastOkAt: now - 4 * 60_000,
      items: 26,
      hasImages: true,
    };
    expect(feedStatusShort(base, now)).toBe('Updated 4 min ago');
    expect(feedStatusLine(base, now)).toBe('Working · checked 4 min ago · 26 stories');
    expect(feedStatusLine({ ...base, items: 1, lastOkAt: null }, now)).toBe('Working · 1 story');
    const failing = { ...base, state: 'failing' as const };
    expect(feedStatusShort(failing, now)).toBe('Not working');
    expect(feedStatusLine(failing, now)).toBe("Failing · cedar.example didn't answer");
    expect(feedStatusLine({ ...failing, reason: 'That link opens a web page, not a feed.' }, now)).toBe(
      'Failing · That link opens a web page, not a feed.',
    );
    expect(feedStatusShort({ ...base, state: 'paused' }, now)).toBe('Paused');
    expect(feedStatusLine({ ...base, state: 'new' }, now)).toBe('Not checked yet');
  });
});
