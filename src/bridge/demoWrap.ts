import type { DayResult, DaySummary, GameView, Moment, UiSnapshot } from '../types';
import { demoMoments, type DemoRow } from './demoMoments';

/**
 * `?wrap=1` in the browser preview (ez-065): the day's last game has just ended. Every game that was on
 * is final, what was still to come is off the board, and the multiview is empty. All of it is made up.
 */

const MINUTE = 60_000;
/** Minutes from the start of the recording to the end of this day. */
const PLAYED = 45;

/** Away and home, at the end. A game that is not here keeps its score. */
const FINALS: Readonly<Record<string, readonly [number, number]>> = {
  g1: [21, 20],
  g2: [17, 21],
  g3: [24, 10],
  g4: [17, 28],
  g5: [24, 23],
  g6: [24, 21],
  g7: [10, 27],
  'slate-pfb': [20, 17],
  'slate-pbb': [101, 97],
  'slate-cbb': [70, 64],
  'slate-hockey': [3, 2],
  'slate-hockey-break': [1, 3],
};

/** What happened after the recording stops. */
const LATE: readonly DemoRow[] = [
  {
    gameId: 'g4',
    ago: -18,
    label: 'Touchdown',
    by: 'home',
    clock: 'Q4 3:20',
    score: [17, 28],
    tier: 2,
  },
  {
    gameId: 'g1',
    ago: -22,
    label: 'Go-ahead touchdown',
    by: 'away',
    clock: 'Q4 0:41',
    score: [21, 20],
    tier: 1,
  },
  {
    gameId: 'g5',
    ago: -39,
    label: 'Go-ahead field goal',
    by: 'away',
    clock: 'Q4 0:03',
    score: [24, 23],
    tier: 1,
  },
];

/** Why a game is in the summary. */
type Why = Pick<DayResult, 'low' | 'pregamePct'>;
const SWINGS: readonly [string, Why][] = [
  ['g5', { low: { down: 16, clock: 'Q4 9:20', winPct: 4 } }],
  ['g1', { low: { down: 6, clock: 'Q4 1:12', winPct: 9 } }],
  ['slate-hockey-break', { low: { down: 1, clock: 'P3 6:30' } }],
];
const UPSETS: readonly [string, Why][] = [
  ['g4', { pregamePct: 18 }],
  ['g2', {}],
  ['g6', {}],
];
/** The home teams that `favs=demo` stars. */
const STARRED = ['g1', 'g2'];

export function demoWrap(s: UiSnapshot, start: number): UiSnapshot {
  const now = start + PLAYED * MINUTE;
  const games = s.games.filter((g) => g.status !== 'scheduled').map(toFinal);
  const moments: Moment[] = demoMoments(games, start, LATE);
  return {
    ...s,
    now,
    games,
    moments,
    daySummary: demoSummary(games, now),
    tiles: [],
    featured: null,
    pinned: null,
    audioTile: null,
    caption: null,
    scores: [],
    slots: s.slots && { ...s.slots, order: [], candidates: [], next: null, last: null, guards: {} },
  };
}

function toFinal(g: GameView): GameView {
  if (g.status === 'final') return g;
  const [awayScore, homeScore] = FINALS[g.id] ?? [g.awayScore, g.homeScore];
  return {
    ...g,
    awayScore,
    homeScore,
    status: 'final',
    breakState: 'final',
    clockSecs: 0,
    clockLabel: 'Final',
    situationLabel: '',
    possession: null,
    homeWp: null,
    redZone: false,
  };
}

function demoSummary(games: readonly GameView[], at: number): DaySummary {
  const pick = (rows: readonly (readonly [string, Why])[]) =>
    rows.flatMap(([id, why]) => {
      const g = games.find((x) => x.id === id);
      return g ? [{ ...resultOf(g), ...why }] : [];
    });
  return {
    at,
    finals: games.length,
    swings: pick(SWINGS),
    upsets: pick(UPSETS),
    favorites: pick(STARRED.map((id) => [id, {}] as const)),
  };
}

function resultOf(g: GameView): DayResult {
  const side = (at: 'away' | 'home') => ({
    name: g[at].name,
    ...(g[at].rank != null && { rank: g[at].rank }),
    score: at === 'away' ? g.awayScore : g.homeScore,
    ...(at === 'home' && STARRED.includes(g.id) && { favorite: true }),
  });
  const homeWon = g.homeScore > g.awayScore;
  return {
    gameId: g.id,
    sport: g.sport ?? 'college_football',
    sides: homeWon ? [side('home'), side('away')] : [side('away'), side('home')],
    won: g.homeScore !== g.awayScore,
  };
}
