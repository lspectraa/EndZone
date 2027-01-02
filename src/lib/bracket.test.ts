import { describe, expect, it } from 'vitest';
import { game } from '../test/fixtures';
import { playoffSnapshot } from '../test/playoff';
import { playoffs } from '../test/playoffs';
import type { BracketMatchup, BracketView, GameStatus } from '../types';
import {
  bracketLine,
  bracketNote,
  bracketOf,
  championOf,
  matchupName,
  matchupPhase,
  matchupStatus,
  nextPlace,
  roundLines,
  roundOf,
  seriesPoints,
  slotName,
} from './bracket';

// Fictional placeholder data only.
const NOW = 1_000_000;
const DAY = 24 * 60 * 60 * 1000;
const demo = () => playoffSnapshot().brackets[0]!;
const early = () => playoffSnapshot('early').brackets[0]!;
const at = (b: BracketView, id: string) =>
  b.rounds.flatMap((r) => r.matchups).find((m) => m.id === id) as BracketMatchup;
const with_ = (b: BracketView, id: string, over: Partial<BracketMatchup>): BracketView => ({
  ...b,
  rounds: b.rounds.map((r) => ({
    ...r,
    matchups: r.matchups.map((m) => (m.id === id ? { ...m, ...over } : m)),
  })),
});

describe('the bracket a game leads to', () => {
  const b = demo();
  it('is its sport’s, from a playoff game and from any other bowl', () => {
    const bowl = game('bowl', { sport: 'college_football', postseason: true });
    expect(bracketOf([b], bowl)).toBe(b);
    // No sport on the game is college football, as everywhere.
    expect(bracketOf([b], game('bowl', { postseason: true }))).toBe(b);
  });
  it('is nothing for the regular season, another sport, or with no bracket on the boards', () => {
    expect(bracketOf([b], game('g1', { sport: 'college_football' }))).toBeUndefined();
    expect(bracketOf([b], game('g1', { sport: 'pro_football', postseason: true }))).toBeUndefined();
    expect(bracketOf([], game('g1', { postseason: true }))).toBeUndefined();
    expect(bracketOf(undefined, game('g1', { postseason: true }))).toBeUndefined();
  });
});

describe('what a matchup says', () => {
  const m = (over: Partial<BracketMatchup>) => ({ ...at(demo(), 'r2-2'), ...over });

  it.each<[GameStatus, string, string]>([
    ['in_progress', 'live', 'Q3 4:56'],
    ['halftime', 'live', 'Halftime'],
    ['intermission', 'live', 'Intermission'],
    ['delayed', 'live', 'Delayed'],
    ['postponed', 'later', 'Postponed'],
    ['final', 'final', 'Q3 4:56'],
  ])('%s', (status, phase, words) => {
    expect([matchupPhase(m({ status })), matchupStatus(m({ status }), NOW)]).toEqual([phase, words]);
  });

  it('a final keeps its overtime, a start its day', () => {
    const final = (clockLabel: string) => matchupStatus(m({ status: 'final', clockLabel }), NOW);
    expect([final('FINAL/OT'), final('FINAL'), final('')]).toEqual(['Final/OT', 'Final', 'Final']);
    const soon = (startsAt: number | undefined) =>
      matchupStatus(m({ status: 'scheduled', clockLabel: '', startsAt }), NOW);
    expect(soon(NOW + 3 * DAY)).toMatch(/^\w{3}, Jan \d+ · \d+:\d\d [AP]M$/);
    expect(soon(undefined)).toBe('Time TBD');
  });

  it('a stream that is behind the feed gets no clock', () => {
    expect(matchupStatus(m({ scorePending: true }), NOW)).toBe('Live');
  });

  it('a game the feed does not have yet is not scheduled', () => {
    const open = at(early(), 'r1-1');
    expect([matchupPhase(open), matchupStatus(open, NOW)]).toEqual(['open', 'Not scheduled yet']);
  });

  it('a slot is its team, the game it waits for, or TBD', () => {
    const [waits] = at(demo(), 'r3-1').slots;
    const [bowl] = at(demo(), 'r4-1').slots;
    const [known] = at(demo(), 'r3-2').slots;
    const [none] = at(early(), 'r3-1').slots;
    expect([waits, bowl, known, none].map((s) => slotName(s))).toEqual([
      'Winner of NGT–CPM',
      'Orchard Bowl winner',
      'Bristlecone',
      'TBD',
    ]);
    expect([waits, bowl, known, none].map((s) => slotName(s, true))).toEqual([
      'NGT–CPM',
      'Orchard Bowl',
      'BRC',
      'TBD',
    ]);
  });

  it('has a whole name for a screen reader', () => {
    const b = demo();
    expect(matchupName(at(b, 'r2-2'), b.rounds[1]!, NOW)).toBe(
      'Quarterfinals: Juniper Flats 14, Quarry Hill 23, Q3 4:56',
    );
  });
});

describe('the bracket in a line', () => {
  it('is the round that is on, and how many of its games are', () => {
    expect(bracketLine(demo())).toBe('Quarterfinals · 1 live');
    expect(bracketLine(early())).toBe('First Round');
  });

  it('is the champion once the last game is over', () => {
    const b = demo();
    expect(championOf(b)).toBeUndefined();
    const [top, bottom] = at(b, 'r3-2').slots;
    const over = with_(b, 'r4-1', { status: 'final', slots: [{ ...top, won: true }, bottom] });
    expect(championOf(over)?.name).toBe('Bristlecone');
    expect(bracketLine(over)).toBe('Champion: Bristlecone');
  });

  it('says when no team is known, or when a line is missing', () => {
    expect(bracketNote(demo())).toBeNull();
    expect(bracketNote(early())).toBe('The teams are not set yet.');
    expect(bracketNote(with_(demo(), 'r1-1', { next: undefined }))).toMatch(/^Some lines are missing/);
  });
});

describe('the other leagues’ matchups (ez-091)', () => {
  const nba = () => playoffs('basketball').bracket!;

  it('a series game says which one it is, and keeps its own score apart from the series', () => {
    const b = nba();
    const on = at(b, 'r2-1');
    expect([matchupStatus(on, NOW), matchupStatus(on, NOW, true)]).toEqual([
      'Game 5 · Q3 4:21',
      'G5 · Q3 4:21',
    ]);
    expect(on.slots.map((s) => s.score)).toEqual([1, 3]);
    expect(seriesPoints(on)).toBe('QUG 91, FOG 88');
    expect(matchupName(on, b.rounds[1]!, NOW)).toBe(
      'First Round, East: Quarry Grove 1, Foxglove Grove 3, Game 5 · Q3 4:21, QUG 91, FOG 88',
    );
  });

  it('a series that is over, or has no game on, has only the games won', () => {
    expect(matchupStatus(at(nba(), 'r2-5'), NOW)).toBe('Final');
    expect(seriesPoints(at(nba(), 'r2-5'))).toBeNull();
    expect(seriesPoints(at(nba(), 'r2-2'))).toBeNull();
  });

  it('a slot of a play-in waits for a loser or for a game with a name', () => {
    const b = playoffs('basketball', 'projected').bracket!;
    const names = (id: string, short = false) => at(b, id).slots.map((s) => slotName(s, short));
    expect(names('r1-1')).toEqual(['Loser of JUB–MAB', 'Winner of EMR–FOG']);
    expect(names('r1-1', true)).toEqual(['JUB–MAB loser', 'EMR–FOG']);
    expect(names('r2-1')).toEqual(['Lantern Point', '8 seed game winner']);
  });

  it('the NFL’s next pairs are not known, which is no line missing', () => {
    const b = playoffs('pro_football').bracket!;
    expect(at(b, 'r2-1').slots.map((s) => slotName(s))).toEqual(['Alder Falls', 'Lowest seed still in']);
    expect(at(b, 'r2-2').slots.map((s) => slotName(s, true))).toEqual(['Winner', 'Winner']);
    expect(bracketNote(b)).toBeNull();
  });
});

describe('where a winner goes', () => {
  it('finds a game’s round and the game after it', () => {
    const b = demo();
    expect([roundOf(b, 'g6'), roundOf(b, 'g1'), roundOf(b, null)]).toEqual([1, null, null]);
    const to = (id: string) => nextPlace(b, at(b, id));
    expect([to('r1-1'), to('r3-1'), to('r4-1')]).toEqual([
      'Quarterfinals, Harbor Bowl',
      'National Championship',
      null,
    ]);
  });

  it('draws a line from the middle of each game to the middle of the next', () => {
    const { rounds } = demo();
    const ends = (i: number) => roundLines(rounds[i]!, rounds[i + 1]).map((l) => [l.from, l.to, l.done]);
    expect(ends(0)).toEqual([
      [12.5, 12.5, true],
      [37.5, 37.5, true],
      [62.5, 62.5, true],
      [87.5, 87.5, true],
    ]);
    expect(ends(1)).toEqual([
      [12.5, 25, false],
      [37.5, 25, false],
      [62.5, 75, true],
      [87.5, 75, true],
    ]);
    expect(ends(2)).toEqual([
      [25, 50, false],
      [75, 50, false],
    ]);
    expect(ends(3)).toEqual([]);
  });

  it('draws none for a winner whose next game is not known', () => {
    const { rounds } = with_(demo(), 'r1-2', { next: undefined });
    expect(roundLines(rounds[0]!, rounds[1]).map((l) => l.id)).toEqual(['r1-1', 'r1-3', 'r1-4']);
  });
});
