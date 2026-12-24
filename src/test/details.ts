import type { GameDetail, Matchup } from '../types';

// Fictional placeholder data only: the game page for `game()` in ./fixtures (CWT at IWS).

export function matchup(over: Partial<Matchup> = {}): Matchup {
  return {
    records: [
      { overall: '9-3', split: '4-2 away' },
      { overall: '8-4', split: '5-1 home' },
    ],
    form: [
      [
        { result: 'W', score: '31-17', opponent: 'vs SDT', at: Date.UTC(2026, 11, 12, 18) },
        { result: 'L', score: '20-13', opponent: '@ OAK', at: Date.UTC(2026, 11, 5, 18) },
      ],
      [{ result: 'T', score: '21-21', opponent: 'vs PNH', at: null }],
    ],
    seasonStats: [
      {
        key: 'ppg',
        label: 'Points per game',
        away: '31.4',
        home: '27.0',
        awayV: 31.4,
        homeV: 27,
        lowerIsBetter: false,
      },
      {
        key: 'third',
        label: '3rd down',
        away: '41/90',
        home: '38/88',
        awayV: null,
        homeV: null,
        lowerIsBetter: false,
      },
    ],
    seasonLeaders: [
      {
        key: 'pass',
        label: 'Passing',
        away: { name: 'Alex Arm', pos: 'QB', line: '2,104 YDS' },
        home: null,
      },
    ],
    injuries: [
      [
        { name: 'Pat Placeholder', pos: 'LT', status: 'Questionable', part: 'Ankle' },
        { name: 'Drew Demo', pos: null, status: 'Out', part: null },
        { name: 'Robin Example', pos: 'CB', status: 'Out', part: 'Knee' },
      ],
      [],
    ],
    line: {
      source: 'Example Sportsbook',
      spread: -6.5,
      total: 47.5,
      awayPrice: 198,
      homePrice: -240,
      drawPrice: null,
    },
    weather: { sky: 'Light snow', tempF: 28, gustMph: 21, precipPct: 60 },
    series: { label: 'Season series', text: 'CWT leads series 1-0' },
    note: 'Harbor Bowl',
    ...over,
  };
}

/** What the core sends before the start: no numbers from the game itself. */
export function pregameDetail(over: Partial<GameDetail> = {}): GameDetail {
  return {
    gameId: 'g',
    sport: 'college_football',
    fetchedAt: 1,
    final: false,
    periodLabels: [],
    linescore: [
      { teamId: 'cwt', abbr: 'CWT', periods: [], total: '' },
      { teamId: 'iws', abbr: 'IWS', periods: [], total: '' },
    ],
    teamStats: [],
    leaders: [],
    timeline: { kind: 'none' },
    venue: { name: 'Ironwood Field', place: 'Ironwood, NA', attendance: null },
    matchup: matchup(),
    ...over,
  };
}

/** Once it is on: its numbers, and what still applies from before. */
export function playedDetail(over: Partial<GameDetail> = {}): GameDetail {
  return pregameDetail({
    periodLabels: ['1', '2', '3', '4'],
    linescore: [
      { teamId: 'cwt', abbr: 'CWT', periods: ['7', '3', '7', '0'], total: '17' },
      { teamId: 'iws', abbr: 'IWS', periods: ['10', '0', '3', '7'], total: '20' },
    ],
    teamStats: [
      {
        key: 'yards',
        label: 'Total yards',
        away: '301',
        home: '342',
        awayV: 301,
        homeV: 342,
        lowerIsBetter: false,
      },
    ],
    leaders: [
      {
        key: 'rush',
        label: 'Rushing',
        away: { name: 'Sam Spiral', pos: 'RB', line: '88 YDS' },
        home: { name: 'Casey Caption', pos: 'RB', line: '104 YDS' },
      },
    ],
    timeline: {
      kind: 'scoringPlays',
      plays: [
        { period: '1', clock: '8:02', teamId: 'iws', kind: 'TD', text: 'Caption 4-yd run', away: 0, home: 7 },
      ],
    },
    ...over,
  });
}
