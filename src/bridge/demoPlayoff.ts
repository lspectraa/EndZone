import type { BracketMatchup, BracketSlot, BracketView, GameStatus, GameView, Team } from '../types';
import type { PlayoffMoment } from './preview';

/**
 * A made-up playoff for the browser preview (`?playoff=demo`, ez-090), in the shape the core sends
 * (`bracket.rs`). The quarterfinal that is on is one of the recorded games, so its score moves. Every
 * team is fictional. Only the preview uses this. The app reads the feed.
 */

/** The recorded game that is the quarterfinal. */
const LIVE_GAME = 'g6';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NETWORKS = ['Harbor Network', 'Ridge Sports'];

const ROUNDS = ['First Round', 'Quarterfinals', 'Semifinals', 'National Championship'];
const BOWLS = ['Harbor Bowl', 'Lantern Bowl', 'Summit Bowl', 'Copper Bowl', 'Orchard Bowl', 'Beacon Bowl'];

const FIELD: readonly (readonly [seed: number, abbr: string, name: string, color: string])[] = [
  [2, 'LKP', 'Larkspur State', '#2f7fb5'],
  [3, 'BRC', 'Bristlecone', '#3f8f5a'],
  [4, 'NGT', 'Northgate', '#8a5bd1'],
  [5, 'CPM', 'Copper Mesa', '#c8622e'],
  [6, 'WLF', 'Willow Fork', '#5f8f3a'],
  [7, 'SBT', 'Stonebridge Tech', '#b23a55'],
  [9, 'ALB', 'Alder Bay', '#2a9a95'],
  [10, 'FXG', 'Foxglove', '#a8479a'],
  [11, 'KSP', 'Kestrel Point', '#d09a2c'],
  [12, 'UNF', 'Union Falls', '#4a63c8'],
];

const TBD: Team = { id: '-1', abbr: 'TBD', name: 'TBD', color: '#8b95a7', rank: null };

interface Side {
  team?: Team;
  score?: number;
}

/** One game of it: the place in the bracket, and the same game for the board. */
function played(
  id: string,
  next: string | undefined,
  site: string | undefined,
  status: GameStatus,
  startsAt: number,
  sides: readonly [Side, Side],
  clockLabel = status === 'final' ? 'FINAL' : '',
): { matchup: BracketMatchup; game: GameView } {
  const [top, bottom] = sides;
  const over = status === 'final';
  const slot = (side: Side, other: Side): BracketSlot => ({
    team: side.team,
    seed: side.team?.rank ?? undefined,
    score: side.score,
    won: over && (side.score ?? 0) > (other.score ?? 0),
  });
  const gameId = `playoff-${id}`;
  return {
    matchup: {
      id,
      gameId,
      site,
      next,
      status,
      clockLabel,
      startsAt,
      scorePending: false,
      broadcasts: NETWORKS,
      slots: [slot(top, bottom), slot(bottom, top)],
    },
    // The better seed is at home.
    game: {
      id: gameId,
      sport: 'college_football',
      league: 'NCAAF',
      postseason: true,
      note: ['College Football Playoff', ROUNDS[Number(id[1]) - 1]].join(' '),
      away: bottom.team ?? TBD,
      home: top.team ?? TBD,
      awayScore: bottom.score ?? 0,
      homeScore: top.score ?? 0,
      status,
      period: over ? 4 : 0,
      clockSecs: 0,
      clockLabel,
      situationLabel: '',
      possession: null,
      homeWp: null,
      redZone: false,
      breakState: over ? 'final' : 'live',
      startsAt,
      broadcasts: NETWORKS,
    },
  };
}

function view(matchups: readonly BracketMatchup[], current: number): BracketView {
  return {
    id: 'cfp',
    sport: 'college_football',
    title: 'College Football Playoff',
    short: 'CFP',
    rounds: ROUNDS.map((name, i) => ({
      name,
      matchups: matchups.filter((m) => m.id.startsWith(`r${i + 1}-`)),
    })),
    current,
  };
}

/** Nobody is in it yet, and the feed has only the last three games. */
function early(now: number): { games: GameView[]; bracket: BracketView } {
  const open = (id: string, next: string): BracketMatchup => ({
    id,
    next,
    status: 'scheduled',
    clockLabel: '',
    scorePending: false,
    slots: [{ won: false }, { won: false }],
  });
  const late = [
    played('r3-1', 'r4-1', BOWLS[4], 'scheduled', now + 30 * DAY, [{}, {}]),
    played('r3-2', 'r4-1', BOWLS[5], 'scheduled', now + 31 * DAY, [{}, {}]),
    played('r4-1', undefined, undefined, 'scheduled', now + 41 * DAY, [{}, {}]),
  ];
  // All that is known of the last game is which two it waits for.
  const last = late[2]!.matchup;
  last.slots = [BOWLS[4]!, BOWLS[5]!].map((bowl) => ({ won: false, awaits: [bowl] })) as typeof last.slots;
  const places = [1, 2, 3, 4];
  return {
    games: late.map((p) => p.game),
    bracket: view(
      [
        ...places.map((i) => open(`r1-${i}`, `r2-${i}`)),
        ...places.map((i) => open(`r2-${i}`, `r3-${Math.ceil(i / 2)}`)),
        ...late.map((p) => p.matchup),
      ],
      0,
    ),
  };
}

/** The board's games with a playoff among them, and its bracket. */
export function demoPlayoff(
  games: readonly GameView[],
  now: number,
  moment: PlayoffMoment,
): { games: GameView[]; bracket: BracketView } {
  const on = games.find((g) => g.id === LIVE_GAME);
  if (moment === 'early' || !on) {
    const made = early(now);
    return { games: [...games, ...made.games], bracket: made.bracket };
  }
  const top: GameView = {
    ...on,
    postseason: true,
    note: `College Football Playoff Quarterfinal at the ${BOWLS[1]}`,
    away: { ...on.away, rank: 8 },
    home: { ...on.home, rank: 1 },
  };
  const teams = new Map<number, Team>([
    [1, top.home],
    [8, top.away],
    ...FIELD.map(
      ([rank, abbr, name, color]) =>
        [rank, { id: `playoff-${abbr.toLowerCase()}`, abbr, name, color, rank }] as const,
    ),
  ]);
  const side = (seed: number, score?: number): Side => ({ team: teams.get(seed), score });
  const over = (id: string, next: string, site: string | undefined, days: number, a: Side, b: Side) =>
    played(id, next, site, 'final', now - days * DAY, [a, b]);
  const late = played(
    'r1-4',
    'r2-4',
    undefined,
    'final',
    now - 12 * DAY,
    [side(7, 38), side(10, 35)],
    'FINAL/OT',
  );
  const made = [
    over('r1-1', 'r2-1', undefined, 13, side(5, 31), side(12, 17)),
    over('r1-2', 'r2-2', undefined, 13, side(8, 27), side(9, 24)),
    over('r1-3', 'r2-3', undefined, 12, side(6, 20), side(11, 23)),
    late,
    played('r2-1', 'r3-1', BOWLS[0], 'scheduled', now + DAY, [side(4), side(5)]),
    over('r2-3', 'r3-2', BOWLS[2], 1 / 6, side(3, 30), side(11, 13)),
    over('r2-4', 'r3-2', BOWLS[3], 1, side(2, 27), side(7, 20)),
    played('r3-1', 'r4-1', BOWLS[4], 'scheduled', now + 13 * DAY, [{}, {}]),
    played('r3-2', 'r4-1', BOWLS[5], 'scheduled', now + 14 * DAY, [side(3), side(2)]),
    played('r4-1', undefined, undefined, 'scheduled', now + 24 * DAY, [{}, {}]),
  ];
  const pair = (seeds: [number, number]) => seeds.map((seed) => teams.get(seed)?.abbr ?? '');
  const open = (seeds: [number, number]): BracketSlot => ({ won: false, awaits: pair(seeds) });
  const waits: Record<string, [BracketSlot, BracketSlot]> = {
    'r3-1': [open([4, 5]), open([1, 8])],
    'r4-1': [{ won: false, awaits: [BOWLS[4]!] }, open([3, 2])],
  };
  const hidden = top.scorePending === true;
  const live: BracketMatchup = {
    id: 'r2-2',
    gameId: top.id,
    site: BOWLS[1],
    next: 'r3-1',
    status: top.status,
    clockLabel: top.clockLabel,
    startsAt: top.startsAt,
    scorePending: hidden,
    broadcasts: top.broadcasts,
    slots: [
      { team: top.home, seed: 1, score: hidden ? undefined : top.homeScore, won: false },
      { team: top.away, seed: 8, score: hidden ? undefined : top.awayScore, won: false },
    ],
  };
  const matchups = made.map(({ matchup }) => ({ ...matchup, slots: waits[matchup.id] ?? matchup.slots }));
  return {
    games: [...games.map((g) => (g.id === top.id ? top : g)), ...made.map((p) => p.game)],
    bracket: view(
      [...matchups, live].sort((a, b) => a.id.localeCompare(b.id)),
      1,
    ),
  };
}
