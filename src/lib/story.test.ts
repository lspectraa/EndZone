import { describe, expect, it } from 'vitest';
import { baseballGame, game, ufcCard } from '../test/fixtures';
import { clkShort, storyFor } from './story';

const STAT_ONLY = /^(Tied \d+–\d+|([A-Z0-9]+) leads \d+–\d+|([A-Z0-9]+) \d+–\d+, Final|.+)$/;
const BANNED = /thrilling|amazing|dominant|crushing|unbelievable|heartbreaking/i;

describe('story lines', () => {
  it('states a lead, a tie, a final and a pending score as numbers only', () => {
    const lead = storyFor(game('a', { awayScore: 20, homeScore: 17, period: 4 }));
    expect(lead.head).toBe('CWT leads 20–17, 4th qtr');
    expect(lead.line).toBe('1st & Goal · IWS 4');
    const tied = storyFor(game('b', { awayScore: 14, homeScore: 14 }));
    expect(tied.head).toBe('Tied 14–14, 4th qtr');
    const done = storyFor(game('c', { status: 'final', awayScore: 31, homeScore: 24 }));
    expect(done.head).toBe('CWT 31–24, Final');
    const pending = storyFor(game('d', { scorePending: true, clockLabel: 'Q4 2:11' }));
    expect(pending.head).toBe('Q4 2:11');
    expect(pending.head).not.toMatch(/\d+–\d+/);
  });

  it('uses the first stat row and stays on the allow-list', () => {
    const hoops = game('h', {
      sport: 'basketball',
      clockLabel: 'Q4 3:12',
      period: 4,
      teamStats: [['yds', '412', '356']],
    });
    const s = storyFor(hoops);
    expect(s.head).toContain('Q4 3:12');
    expect(s.stat).toBe('CWT 412 yds · IWS 356');
    const hockey = storyFor(game('k', { sport: 'hockey', period: 3, awayScore: 2, homeScore: 2 }));
    expect(hockey.head).toBe('Tied 2–2, 3rd period');
    for (const line of [s, hockey, storyFor(baseballGame('bb'))]) {
      expect(line.head).toMatch(STAT_ONLY);
      expect(`${line.head} ${line.line} ${line.stat ?? ''}`).not.toMatch(BANNED);
    }
  });

  it('tells college basketball by the half and soccer by the minute', () => {
    const cbb = storyFor(
      game('c', {
        sport: 'college_basketball',
        period: 2,
        clockLabel: '2nd half 13:20',
        awayScore: 47,
        homeScore: 51,
        teamStats: [['Field goal %', '41.9', '45.5']],
      }),
    );
    expect(cbb.head).toBe('IWS leads 51–47, 2nd half 13:20');
    expect(cbb.stat).toBe('CWT 41.9 Field goal % · IWS 45.5');
    const pitch = game('s', {
      sport: 'soccer',
      period: 2,
      clockLabel: "67'",
      awayScore: 1,
      homeScore: 1,
      situationLabel: '',
    });
    const s = storyFor(pitch);
    expect(s.head).toBe("Tied 1–1, 67'");
    expect(s.line).toBe("67'");
    expect(clkShort({ ...pitch, status: 'intermission' })).toBe('before extra time');
    expect(clkShort({ ...pitch, status: 'halftime' })).toBe('halftime');
    expect(storyFor(pitch).stat).toBeNull();
  });

  it('tells a fight card by its bout, how far along it is and the last result', () => {
    expect(storyFor(ufcCard('gap'))).toEqual({
      head: 'Up next · Lindqvist vs. Papadimitriou',
      line: 'Bout 9 of 10 · Co-main event · Middleweight',
      stat: 'Draw or no contest · Decision',
    });
    expect(storyFor(ufcCard('final'))).toEqual({
      head: 'Alder won · KO/TKO · R4 3:41',
      line: 'UFC 900: Alder vs. Marchetti',
      stat: null,
    });
    // The stream is behind the feed: that it is on, and no more.
    expect(storyFor(ufcCard('hidden'))).toEqual({
      head: 'Live',
      line: 'The bouts show here once your stream catches up.',
      stat: null,
    });
  });
});
