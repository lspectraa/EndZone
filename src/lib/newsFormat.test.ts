import { ageFrom, attribution, dayGroup } from './newsFormat';

describe('newsFormat', () => {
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
});
