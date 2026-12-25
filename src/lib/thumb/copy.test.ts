import { describe, expect, it } from 'vitest';
import { game } from '../../test/fixtures';
import { clockParts, leagueTag } from './copy';

describe('the lines on a phone card (ez-033)', () => {
  it.each([
    ['Q3 4:21', 'Q3', '4:21'],
    ['Q4 0:38.2', 'Q4', '0:38.2'],
    ['OT 12:00', 'OT', '12:00'],
    ['3rd 7:05', '3rd', '7:05'],
    // Nothing runs, or the feed sends the minute alone: the label stays whole.
    ['Bot 8th', 'Bot 8th', null],
    ['Halftime', 'Halftime', null],
    ["67'", "67'", null],
    ['PENS', 'PENS', null],
    ['11:02', '11:02', null],
    ['', '', null],
  ])('%s: the period, and the clock beside it', (label, period, time) => {
    expect(clockParts(label)).toEqual({ period, time });
  });

  it('a league with no name of its own is shorter on the phone, and one the feed names stays', () => {
    const cfb = game('g1', { sport: 'college_football' });
    expect(leagueTag(cfb, true)).toBe('NCAAF');
    expect(leagueTag(cfb)).not.toBe('NCAAF');
    expect(leagueTag({ ...cfb, league: 'FCS' }, true)).toBe('FCS');
    expect(leagueTag({ ...cfb, league: 'FCS' })).toBe('FCS');
  });
});
