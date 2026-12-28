import { describe, expect, it } from 'vitest';
import { game, pflCard, ufcCard } from '../../test/fixtures';
import { cardLine, leagueTag } from './copy';

describe('the line under a fight card', () => {
  const NOW = new Date(2026, 11, 26, 12).getTime();

  it.each([
    ['hidden', { reason: '', rest: '' }],
    ['round', { reason: 'Main card', rest: 'Bout 8 of 10' }],
    ['gap', { reason: '', rest: 'Intermission · back when the next bout starts' }],
    ['title', { reason: 'Title fight · Championship rounds', rest: 'Bout 10 of 10' }],
    ['final', { reason: '', rest: 'Final · highlights in News' }],
  ] as const)('%s: why to watch it and how far along it is, never how close it is', (moment, line) => {
    expect(cardLine(ufcCard(moment, {}, NOW), NOW)).toEqual(line);
  });

  it('has its start before that, and its promotion on the art', () => {
    expect(cardLine(ufcCard('soon', {}, NOW), NOW)).toMatchObject({ reason: '', time: expect.any(String) });
    expect([ufcCard('round'), pflCard()].map((g) => leagueTag(g, true))).toEqual(['UFC', 'PFL']);
  });

  it('other sports are as they were', () => {
    expect(cardLine(game('g'), NOW)).toEqual({ reason: 'One score · No. 9', rest: '' });
    expect(cardLine(game('g', { status: 'intermission' }), NOW).rest).not.toContain('bout');
  });
});

describe('the league on a card', () => {
  it('a league with no name of its own is shorter on a card, and one the feed names stays', () => {
    const cfb = game('g1', { sport: 'college_football' });
    expect(leagueTag(cfb, true)).toBe('NCAAF');
    expect(leagueTag(cfb)).not.toBe('NCAAF');
    expect(leagueTag({ ...cfb, league: 'FCS' }, true)).toBe('FCS');
    expect(leagueTag({ ...cfb, league: 'FCS' })).toBe('FCS');
  });
});
