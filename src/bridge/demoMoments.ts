import type { GameView, Moment } from '../types';

/**
 * The Moments timeline of the browser preview (ez-056). The app's demo logs its own; the recorded
 * timeline the preview plays was made before there was one. All teams and fighters are made up.
 */

const MINUTE = 60_000;

export type DemoRow = Pick<Moment, 'gameId' | 'label' | 'clock' | 'score' | 'tier'> & {
  /** Minutes before the recording starts. */
  ago: number;
  by?: 'away' | 'home';
  /** A bout, on the fight card. */
  bout?: string;
};

const ROWS: readonly DemoRow[] = [
  {
    gameId: 'g3',
    ago: 44,
    label: 'Go-ahead field goal',
    by: 'away',
    clock: 'Q1 2:51',
    score: [3, 0],
    tier: 2,
  },
  {
    gameId: 'g7',
    ago: 41,
    label: 'Go-ahead touchdown',
    by: 'home',
    clock: 'Q2 0:41',
    score: [0, 6],
    tier: 2,
  },
  { gameId: 'g4', ago: 38, label: 'Interception', by: 'home', clock: 'Q2 1:12', score: [7, 7], tier: 2 },
  { gameId: 'g1', ago: 33, label: 'Explosive play', by: 'away', clock: 'Q3 9:20', score: [7, 13], tier: 3 },
  { gameId: 'g1', ago: 31, label: 'Touchdown', by: 'away', clock: 'Q3 8:02', score: [14, 13], tier: 2 },
  {
    gameId: 'g6',
    ago: 27,
    label: 'Tying touchdown',
    by: 'home',
    clock: 'Q3 11:36',
    score: [14, 14],
    tier: 2,
  },
  {
    gameId: 'g2',
    ago: 19,
    label: 'Tying touchdown',
    by: 'away',
    clock: 'Q4 13:05',
    score: [14, 14],
    tier: 2,
  },
  {
    gameId: 'g4',
    ago: 16,
    label: 'Go-ahead touchdown',
    by: 'home',
    clock: 'Q3 14:48',
    score: [7, 14],
    tier: 2,
  },
  {
    gameId: 'g1',
    ago: 12,
    label: 'Go-ahead touchdown',
    by: 'home',
    clock: 'Q4 9:44',
    score: [14, 20],
    tier: 2,
  },
  {
    gameId: 'g5',
    ago: 8,
    label: 'Go-ahead field goal',
    by: 'home',
    clock: 'Q3 9:58',
    score: [7, 9],
    tier: 2,
  },
  {
    gameId: 'g6',
    ago: 4,
    label: 'Go-ahead field goal',
    by: 'away',
    clock: 'Q3 7:15',
    score: [17, 14],
    tier: 2,
  },
  { gameId: 'g1', ago: 1, label: 'Fumble', by: 'home', clock: 'Q4 5:02', score: [14, 20], tier: 2 },
  {
    gameId: 'slate-cfb-final',
    ago: 52,
    label: 'Go-ahead touchdown',
    by: 'home',
    clock: 'Q4 0:38',
    score: [24, 31],
    tier: 1,
  },
  {
    gameId: 'slate-hockey',
    ago: 21,
    label: 'Tying goal',
    by: 'home',
    clock: 'P3 14:10',
    score: [2, 2],
    tier: 2,
  },
  { gameId: 'slate-soccer', ago: 10, label: 'Tying goal', by: 'away', clock: "58'", score: [1, 1], tier: 2 },
  {
    gameId: 'demo-ufc',
    ago: 23,
    label: 'Knockdown',
    bout: 'Radcliffe vs. Castilho',
    clock: 'R2 1:02',
    tier: 2,
  },
  {
    gameId: 'demo-ufc',
    ago: 22,
    label: 'Castilho by KO/TKO',
    bout: 'Radcliffe vs. Castilho',
    clock: 'R2 4:12',
    tier: 2,
  },
];

/** The rows whose game is on this board and has started, in the order they came to light. */
export function demoMoments(
  games: readonly GameView[],
  start: number,
  later: readonly DemoRow[] = [],
): Moment[] {
  return [...ROWS, ...later]
    .sort((a, b) => b.ago - a.ago)
    .flatMap(({ ago, by, bout, ...row }, i) => {
      const game = games.find((g) => g.id === row.gameId);
      if (!game || game.status === 'scheduled' || game.status === 'postponed') return [];
      return {
        ...row,
        id: i + 1,
        at: start - ago * MINUTE,
        sport: game.sport ?? 'college_football',
        matchup: bout ?? `${game.away.abbr}–${game.home.abbr}`,
        ...(by && { team: game[by].abbr }),
      };
    });
}
