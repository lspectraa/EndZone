import { describe, expect, it } from 'vitest';
import { game, pflCard, ufcCard } from '../../test/fixtures';
import { cardLine, clockParts, leagueTag } from './copy';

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
