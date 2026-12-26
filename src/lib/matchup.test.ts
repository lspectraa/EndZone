import { describe, expect, it } from 'vitest';
import { pregameDetail, matchup, playedDetail } from '../test/details';
import { game } from '../test/fixtures';
import type { BettingLine, GameStatus } from '../types';
import { kickoffLabel } from './format';
import {
  barShare,
  boardStats,
  cardsOf,
  formNote,
  hasNumbers,
  hasPart,
  hasPregame,
  injuryNote,
  injuryTone,
  lineRows,
  lineText,
  partsOf,
  phaseOf,
  phoneCardsOf,
  placeOf,
  pricesText,
  resultText,
  spreadText,
  startParts,
  startWord,
  weatherCells,
  weatherRows,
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

describe('the cards of a page (ez-032)', () => {
  const full = matchup();

  it('puts the weather and the series in the line’s card, once', () => {
    expect(cardsOf('pregame', full)).toEqual(['form', 'stats', 'leaders', 'line', 'injuries']);
    expect(cardsOf('live', full)).toEqual(['form', 'stats', 'line', 'injuries']);
    expect(cardsOf('final', full)).toEqual(['form', 'line']);
    expect(lineRows('pregame', full, g).map(([label]) => label)).toEqual([
      'Spread',
      'Total',
      'To win',
      'Weather',
      'Wind',
      'Rain or snow',
      'Season series',
    ]);
    // The weather is over with the game.
    expect(lineRows('final', full, g).map(([label]) => label)).toEqual([
      'Spread',
      'Total',
      'To win',
      'Season series',
    ]);
  });

  it('loses nothing without a line: they are cards again', () => {
    const m = matchup({ line: null });
    expect(cardsOf('pregame', m)).toEqual(['form', 'stats', 'leaders', 'weather', 'injuries', 'series']);
    expect(cardsOf('final', m)).toEqual(['form', 'series']);
    expect(cardsOf('pregame', null)).toEqual([]);
  });

  it('has the same cards on the phone, with the results and the line first', () => {
    for (const phase of ['pregame', 'live', 'final'] as const) {
      for (const m of [full, matchup({ line: null }), matchup({ form: [[], []] }), null]) {
        expect([...phoneCardsOf(phase, m)].sort()).toEqual([...cardsOf(phase, m)].sort());
      }
    }
    expect(phoneCardsOf('pregame', full).slice(0, 2)).toEqual(['form', 'line']);
  });

  it('says "last 5" only for five each before the start', () => {
    const five = Array.from({ length: 5 }, () => full.form[0][0]!);
    expect(formNote('pregame', matchup({ form: [five, five] }))).toBe('Last 5 games');
    expect(formNote('pregame', matchup({ form: [five, five.slice(1)] }))).toBe('Recent form');
    expect(formNote('live', matchup({ form: [five, five] }))).toBe('Recent form');
  });

  it('writes the weather in short rows, each only when it was sent', () => {
    expect(weatherRows({ sky: 'Clear', tempF: null, gustMph: null, precipPct: 0 })).toEqual([
      ['Weather', 'Clear'],
      ['Rain or snow', '0%'],
    ]);
    expect(weatherRows({ sky: null, tempF: null, gustMph: null, precipPct: null })).toEqual([]);
  });

  it('colours an injury only when it knows the word', () => {
    expect(injuryTone('Out')).toBe('out');
    expect(injuryTone('Day-To-Day')).toBe('doubt');
    expect(injuryTone('Something new')).toBeNull();
  });

  it('names the start, the place and the scoreboard’s stats', () => {
    expect([
      startWord('basketball'),
      startWord('hockey'),
      startWord('baseball'),
      startWord('mma'),
      startWord(undefined),
    ]).toEqual(['Tip-off', 'Puck drop', 'First pitch', 'First bout', 'Kickoff']);
    expect(placeOf(pregameDetail())).toBe('Harbor Bowl · Ironwood Field · Ironwood, NA');
    expect(placeOf(pregameDetail({ venue: null, matchup: null }))).toBeNull();
    expect(placeOf(null)).toBeNull();
    expect(boardStats(game('g', { teamStats: [['3rd down', '7/18', '0/9']] }))).toEqual([
      expect.objectContaining({ label: '3rd down', away: '7/18', home: '0/9', awayV: 7, homeV: 0 }),
    ]);
    expect(boardStats(game('g', { teamStats: undefined }))).toEqual([]);
  });
});
