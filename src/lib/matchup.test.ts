import { describe, expect, it } from 'vitest';
import { pregameDetail, matchup, playedDetail } from '../test/details';
import { game } from '../test/fixtures';
import type { BettingLine, GameStatus } from '../types';
import { kickoffLabel } from './format';
import {
  barShare,
  hasNumbers,
  hasPart,
  hasPregame,
  injuryNote,
  lineText,
  partsOf,
  phaseOf,
  pricesText,
  resultText,
  spreadText,
  startParts,
  weatherCells,
  type GamePhase,
} from './matchup';

const g = game('g');
const none: BettingLine = {
  source: null,
  spread: null,
  total: null,
  awayPrice: null,
  homePrice: null,
  drawPrice: null,
};

describe('phaseOf', () => {
  it.each<[GameStatus, GamePhase]>([
    ['scheduled', 'pregame'],
    ['postponed', 'pregame'],
    ['in_progress', 'live'],
    ['halftime', 'live'],
    ['intermission', 'live'],
    ['delayed', 'live'],
    ['final', 'final'],
  ])('%s is %s', (status, phase) => expect(phaseOf(game('g', { status }))).toBe(phase));
});

describe('the betting line in words', () => {
  it('names the favourite whichever side it is on', () => {
    expect(spreadText({ ...none, spread: -6.5 }, g)).toBe('IWS −6.5');
    expect(spreadText({ ...none, spread: 3 }, g)).toBe('CWT −3');
    expect(spreadText({ ...none, spread: 0 }, g)).toBe('Even');
  });

  it('shows the prices with their signs, and the draw where there is one', () => {
    expect(pricesText({ ...none, awayPrice: 198, homePrice: -240 }, g)).toBe('CWT +198 · IWS −240');
    expect(pricesText({ ...none, awayPrice: 130, drawPrice: 240, homePrice: 210 }, g)).toBe(
      'CWT +130 · Draw +240 · IWS +210',
    );
  });

  it('says only what was sent', () => {
    expect(spreadText(none, g)).toBeNull();
    expect(pricesText(none, g)).toBeNull();
    expect(lineText(none, g)).toBeNull();
    expect(lineText({ ...none, total: 47.5 }, g)).toBe('O/U 47.5');
    expect(lineText({ ...none, spread: -6.5, total: 47.5, homePrice: -240 }, g)).toBe('IWS −6.5 · O/U 47.5');
    // Soccer has no spread: the prices stand in for it.
    expect(lineText({ ...none, homePrice: -110 }, g)).toBe('IWS −110');
  });
});

describe('weather, injuries, results', () => {
  it('leave out what is missing', () => {
    expect(weatherCells({ sky: null, tempF: 0, gustMph: null, precipPct: 0 })).toEqual([
      '0°F',
      '0% chance of rain or snow',
    ]);
    expect(weatherCells({ sky: 'Sunny', tempF: null, gustMph: null, precipPct: null })).toEqual(['Sunny']);
    expect(weatherCells({ sky: null, tempF: null, gustMph: null, precipPct: null })).toEqual([]);
    expect(injuryNote({ name: 'A', status: 'Out', pos: 'LT', part: 'Knee' })).toBe('LT · Knee');
    expect(injuryNote({ name: 'A', status: 'Out', pos: null, part: 'Knee' })).toBe('Knee');
    expect(injuryNote({ name: 'A', status: 'Out', pos: null, part: null })).toBe('');
    expect(resultText({ result: 'D', score: '1-1', opponent: null, at: null })).toBe('Draw 1-1');
  });
});

describe('barShare', () => {
  const row = (awayV: number | null, homeV: number | null, lowerIsBetter = false) =>
    barShare({ key: 'k', label: 'L', away: '', home: '', awayV, homeV, lowerIsBetter });

  it('is the away part, the other way round when lower is better', () => {
    expect(row(30, 10)).toBe(75);
    expect(row(30, 10, true)).toBe(25);
  });

  it('is nothing without two numbers to compare', () => {
    expect(row(null, 4)).toBeNull();
    expect(row(0, 0)).toBeNull();
    expect(row(-3, 4)).toBeNull();
  });
});

describe('startParts', () => {
  const now = new Date(2026, 11, 23, 9).getTime();
  it('splits the day from the time, and has no day today', () => {
    const today = new Date(2026, 11, 23, 19, 5).getTime();
    const later = new Date(2026, 11, 26, 13, 0).getTime();
    expect(startParts(game('g', { startsAt: today }), now)).toEqual({
      day: null,
      time: kickoffLabel(today, now),
    });
    const parts = startParts(game('g', { startsAt: later }), now);
    expect(`${parts?.day} · ${parts?.time}`).toBe(kickoffLabel(later, now));
  });

  it('is nothing without a start time, never "Time TBD"', () => {
    expect(startParts(game('g', { startsAt: null }), now)).toBeNull();
    expect(startParts(game('g'), now)).toBeNull();
  });
});

describe('what a page has', () => {
  it('puts the numbers of the state first and drops what no longer says anything', () => {
    const m = matchup();
    expect(partsOf('pregame', m)).toEqual({
      main: ['form', 'stats', 'leaders'],
      side: ['line', 'weather', 'injuries', 'series'],
    });
    expect(partsOf('live', m).main).not.toContain('leaders');
    expect(partsOf('final', m)).toEqual({ main: ['form'], side: ['series', 'line'] });
  });

  it('leaves out every part that is missing or empty', () => {
    const bare = matchup({
      form: [[], []],
      seasonStats: [],
      seasonLeaders: [],
      injuries: null,
      line: null,
      weather: { sky: null, tempF: null, gustMph: null, precipPct: null },
      series: null,
    });
    expect(partsOf('pregame', bare)).toEqual({ main: [], side: [] });
    expect(partsOf('pregame', null)).toEqual({ main: [], side: [] });
    expect(hasPregame(bare)).toBe(false);
    expect(hasPregame(undefined)).toBe(false);
    expect(hasPregame({ ...bare, line: matchup().line })).toBe(true);
    // An injury report that lists nobody is still a report.
    expect(hasPart({ ...bare, injuries: [[], []] }, 'injuries')).toBe(true);
  });

  it('counts numbers only from the game itself', () => {
    expect(hasNumbers(null)).toBe(false);
    expect(hasNumbers(pregameDetail())).toBe(false);
    expect(hasNumbers(playedDetail())).toBe(true);
    expect(hasNumbers(pregameDetail({ timeline: { kind: 'goals', goals: [] } }))).toBe(false);
    expect(hasNumbers(pregameDetail({ timeline: { kind: 'runs', runs: [], leadChanges: 2, ties: 0 } }))).toBe(
      true,
    );
  });
});
