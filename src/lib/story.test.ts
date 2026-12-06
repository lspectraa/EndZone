import { describe, expect, it } from 'vitest';
import { baseballGame, game } from '../test/fixtures';
import { storyFor } from './story';

const STAT_ONLY = /^(Tied \d+–\d+|([A-Z0-9]+) leads \d+–\d+|([A-Z0-9]+) \d+–\d+, Final|Spoiler-free is on|.+)$/;
const BANNED = /thrilling|amazing|dominant|crushing|unbelievable|heartbreaking/i;

describe('story lines', () => {
  it('states a lead, a tie, a final and a pending score as numbers only', () => {
    const lead = storyFor(game('a', { awayScore: 20, homeScore: 17, period: 4 }), { spoilerFree: false });
    expect(lead.head).toBe('CWT leads 20–17, 4th qtr');
    expect(lead.line).toBe('1st & Goal · IWS 4');
    const tied = storyFor(game('b', { awayScore: 14, homeScore: 14 }), { spoilerFree: false });
    expect(tied.head).toBe('Tied 14–14, 4th qtr');
    const done = storyFor(game('c', { status: 'final', awayScore: 31, homeScore: 24 }), { spoilerFree: false });
    expect(done.head).toBe('CWT 31–24, Final');
    const pending = storyFor(game('d', { scorePending: true, clockLabel: 'Q4 2:11' }), { spoilerFree: false });
    expect(pending.head).toBe('Q4 2:11');
    expect(pending.head).not.toMatch(/\d+–\d+/);
  });

  it('hides the line when spoiler-free is on', () => {
    const s = storyFor(game('a'), { spoilerFree: true });
    expect(s).toEqual({
      head: 'Spoiler-free is on',
      line: 'Lines are hidden because they give away the score. The game is still on.',
      stat: null,
    });
  });

  it('uses the first stat row and stays on the allow-list', () => {
    const hoops = game('h', {
      sport: 'basketball',
      clockLabel: 'Q4 3:12',
      period: 4,
      teamStats: [['yds', '412', '356']],
    });
    const s = storyFor(hoops, { spoilerFree: false });
    expect(s.head).toContain('Q4 3:12');
    expect(s.stat).toBe('CWT 412 yds · IWS 356');
    const hockey = storyFor(game('k', { sport: 'hockey', period: 3, awayScore: 2, homeScore: 2 }), { spoilerFree: false });
    expect(hockey.head).toBe('Tied 2–2, 3rd period');
    for (const line of [s, hockey, storyFor(baseballGame('bb'), { spoilerFree: false })]) {
      expect(line.head).toMatch(STAT_ONLY);
      expect(`${line.head} ${line.line} ${line.stat ?? ''}`).not.toMatch(BANNED);
    }
  });
});
