import { describe, expect, it } from 'vitest';
import { game, pflCard, ufcCard } from '../../test/fixtures';
import type { GameStatus, Sport } from '../../types';

import { cardLine, clockLines, finalText, leagueTag, startLines, widest } from './copy';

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

describe('what a finished game says (ez-092)', () => {
  it.each<[Sport, number, string]>([
    ['college_football', 4, 'Final'],
    ['college_football', 5, 'Final / OT'],
    ['pro_football', 5, 'Final / OT'],
    ['basketball', 4, 'Final'],
    ['basketball', 6, 'Final / OT'],
    ['college_basketball', 2, 'Final'],
    ['college_basketball', 3, 'Final / OT'],
    ['hockey', 3, 'Final'],
    ['hockey', 4, 'Final / OT'],
    ['soccer', 2, 'Final'],
    ['baseball', 9, 'Final'],
    ['baseball', 8, 'Final'],
    ['baseball', 11, 'Final / 11'],
  ])('%s after period %i: %s', (sport, period, words) => {
    expect(finalText(game('g', { sport, period, status: 'final' }))).toBe(words);
  });

  it.each<GameStatus>(['scheduled', 'in_progress', 'halftime', 'intermission', 'delayed', 'postponed'])(
    'nothing for a game that is %s, overtime or not',
    (status) => {
      expect(finalText(game('g', { status, period: 5, clockLabel: 'FINAL' }))).toBe('');
    },
  );
});

describe('the time in the middle of a card', () => {
  const texts = (lines: { text: string }[]) => lines.map((l) => l.text);

  it.each([
    ['Q4 14:38', ['Q4', '14:38']],
    ['2nd half 13:20', ['2nd half', '13:20']],
    ['Bot 8th', ['Bot', '8th']],
    ["90+3'", ["90+3'"]],
    ['Final / OT', ['Final', 'OT']],
    ['Game 2 · Bot 8th', ['Game 2', 'Bot', '8th']],
    ['', []],
  ])('sets the clock "%s" in short lines', (clock, lines) => {
    const got = clockLines(clock);
    expect(texts(got)).toEqual(lines);
    expect(got.map((l) => l.sep + l.text).join('')).toBe(clock);
  });

  it('keeps a start time whole, under its day', () => {
    expect(texts(startLines('7:30 PM'))).toEqual(['7:30 PM']);
    expect(texts(startLines('Sat, Jan 16 · 3:00 PM'))).toEqual(['Sat, Jan 16', '3:00 PM']);
    expect(widest(startLines('Sat, Jan 16 · 3:00 PM'))).toBe(11);
  });
});
