import type {
  BracketMatchup,
  BracketRound,
  BracketSlot,
  BracketView,
  GameStatus,
  GameView,
  Team,
} from '../types';
import { kickoffLabel } from './format';

/**
 * The playoff bracket (ez-090). The core draws it from the games on the scoreboards
 * (`crates/endzone-core/src/bracket.rs`): who plays whom, who won and where a winner goes. This file
 * has the words and where the lines are.
 */

/** Everything the desktop and the phone say about it. */
export const BRACKET_TEXT = {
  /** The button that opens it, and its title when there is none to show. */
  open: 'Playoff bracket',
  /** From the bracket to the page under it. */
  leave: 'Back',
  /** From a game's page to the bracket under it. */
  back: 'Back to bracket',
  close: 'Close bracket',
  rounds: 'Round',
  champion: 'Champion',
  tbd: 'TBD',
  noGame: 'Not scheduled yet',
  live: 'Live',
  final: 'Final',
  /** Who comes to a slot: the winner of two teams, or of a bowl whose teams are not known. */
  winnerOf: (teams: string) => `Winner of ${teams}`,
  bowlWinner: (bowl: string) => `${bowl} winner`,
  /** A slot of the other leagues' formats (ez-091): in full, and where the columns are narrow. */
  comes: {
    loser: [(game: string) => `Loser of ${game}`, (game: string) => `${game} loser`],
    lowest_seed: [() => 'Lowest seed still in', () => 'Lowest seed'],
    other_winner: [() => 'Another winner', () => 'Winner'],
    other_conference: [() => 'Best team of the other conferences', () => 'Other conf.'],
  },
  /** Which game of a series it is: in full, and where the columns are narrow. */
  game: [(n: number) => `Game ${n}`, (n: number) => `G${n}`],
  /** Where the winner goes, in the phone's list, which has no lines. */
  goesTo: (place: string) => `Winner goes to ${place}`,
  /** The button on Live: "CFP bracket", with how many of its games are on. */
  entry: (short: string) => `${short} bracket`,
  entryOpen: 'Open',
  entryName: 'Open playoff bracket',
  on: (games: number) => `${games} live`,
  watch: 'Watch',
  watching: 'Watching',
  finding: 'Finding a stream',
  none: 'No playoff bracket right now.',
  noneWhy: 'The bracket comes from the scoreboard. It shows here when playoff games are on the schedule.',
  noTeams: 'The teams are not set yet.',
  loose: 'Some lines are missing. Which game those winners go to is not known yet.',
} as const;

export const NO_BRACKETS: readonly BracketView[] = [];

/** The bracket a game's page leads to: its sport's, from any playoff or bowl game. */
export function bracketOf(
  brackets: readonly BracketView[] | undefined,
  game: GameView,
): BracketView | undefined {
  if (!game.postseason) return undefined;
  return brackets?.find((b) => b.sport === (game.sport ?? 'college_football'));
}

/** `open`: the feed does not have the game yet. */
export type MatchupPhase = 'open' | 'later' | 'live' | 'final';

export function matchupPhase({ gameId, status }: BracketMatchup): MatchupPhase {
  if (gameId == null) return 'open';
  switch (status) {
    case 'scheduled':
    case 'postponed':
      return 'later';
    case 'final':
      return 'final';
    case 'in_progress':
    case 'halftime':
    case 'intermission':
    case 'delayed':
      return 'live';
    default: {
      const never: never = status;
      return never;
    }
  }
}

/** The states with a word of their own. The others have a clock or a start time. */
const STATE_WORD: Partial<Record<GameStatus, string>> = {
  halftime: 'Halftime',
  intermission: 'Intermission',
  delayed: 'Delayed',
  postponed: 'Postponed',
};

/** "Q4 1:58", "Final/OT", "Sat, Jan 2 · 2:00 PM", and in a series "Game 5 · Q3 4:21". */
export function matchupStatus(m: BracketMatchup, now: number, short = false): string {
  const game = m.series?.game;
  return [game != null ? BRACKET_TEXT.game[short ? 1 : 0](game) : null, gameStatus(m, now)]
    .filter(Boolean)
    .join(' · ');
}

function gameStatus(m: BracketMatchup, now: number): string {
  if (m.gameId == null) return BRACKET_TEXT.noGame;
  if (m.status === 'scheduled') return kickoffLabel(m.startsAt, now);
  // The feed writes "FINAL/OT".
  if (m.status === 'final') return m.clockLabel.replace(/^final/i, BRACKET_TEXT.final) || BRACKET_TEXT.final;
  return STATE_WORD[m.status] ?? ((!m.scorePending && m.clockLabel) || BRACKET_TEXT.live);
}

/** Who is in a slot, or whose winner it waits for: "Winner of CWT–IWS", "Harbor Bowl winner". */
export function slotName({ team, awaits, comes }: BracketSlot, short = false): string {
  if (team) return short ? team.abbr : team.name;
  const game = awaits?.join('–') ?? '';
  if (comes && (game || comes !== 'loser')) return BRACKET_TEXT.comes[comes][short ? 1 : 0](game);
  if (!awaits?.length) return BRACKET_TEXT.tbd;
  if (short) return game;
  return awaits.length === 2 ? BRACKET_TEXT.winnerOf(game) : BRACKET_TEXT.bowlWinner(game);
}

/** The score of the series game that is on: "DET 91, ORL 88". */
export function seriesPoints({ series, slots }: BracketMatchup): string | null {
  if (!series?.points) return null;
  return slots.map((s, i) => `${slotName(s, true)} ${series.points![i]}`).join(', ');
}

/** The whole matchup for a screen reader: "Quarterfinals: Coldwater Tech 7, Ironwood State 24, Q4 8:28". */
export function matchupName(m: BracketMatchup, round: BracketRound, now: number): string {
  const sides = m.slots.map((s) => [slotName(s), s.score].filter((part) => part != null).join(' '));
  const where = [round.name, m.group].filter(Boolean).join(', ');
  return `${where}: ${[...sides, matchupStatus(m, now), seriesPoints(m)].filter(Boolean).join(', ')}`;
}

export function championOf({ rounds }: BracketView): Team | undefined {
  const last = rounds[rounds.length - 1]?.matchups ?? [];
  return last.length === 1 ? last[0]?.slots.find((s) => s.won)?.team : undefined;
}

/** Where the tournament is: "Quarterfinals · 1 live", "Champion: Ironwood State". */
export function bracketLine(b: BracketView): string {
  const champion = championOf(b);
  if (champion) return `${BRACKET_TEXT.champion}: ${champion.name}`;
  const live = b.rounds.flatMap((r) => r.matchups).filter((m) => matchupPhase(m) === 'live').length;
  return [b.rounds[b.current]?.name, live > 0 ? BRACKET_TEXT.on(live) : null].filter(Boolean).join(' · ');
}

/** What is still open in the bracket, or null when nothing is. */
export function bracketNote({ rounds }: BracketView): string | null {
  const all = rounds.flatMap((r) => r.matchups);
  if (all.every((m) => m.slots.every((s) => !s.team))) return BRACKET_TEXT.noTeams;
  // The NFL's pairs are drawn again, which the page says in its own words.
  if (all.some((m) => m.slots.some((s) => s.comes === 'lowest_seed'))) return null;
  const ahead = rounds.slice(0, -1).flatMap((r) => r.matchups);
  return ahead.some((m) => !m.next) ? BRACKET_TEXT.loose : null;
}

/** The round a game is in, as a place in `rounds`. */
export function roundOf({ rounds }: BracketView, gameId: string | null): number | null {
  const at = gameId == null ? -1 : rounds.findIndex((r) => r.matchups.some((m) => m.gameId === gameId));
  return at < 0 ? null : at;
}

/** What the winner of a matchup plays next, for a view without lines: "Semifinals, Harbor Bowl". */
export function nextPlace({ rounds }: BracketView, { next }: BracketMatchup): string | null {
  for (const r of rounds) {
    const to = r.matchups.find((m) => m.id === next);
    if (to) return [r.name, to.site].filter(Boolean).join(', ');
  }
  return null;
}

export interface BracketLine {
  id: string;
  /** Height where it starts and ends, in percent of the column. */
  from: number;
  to: number;
  /** The game is over, so its winner has gone on. */
  done: boolean;
}

/** The lines from one round to the one after. Every column spreads its games evenly over its height. */
export function roundLines({ matchups }: BracketRound, after: BracketRound | undefined): BracketLine[] {
  if (!after) return [];
  const middle = (i: number, of: number) => ((i + 0.5) / of) * 100;
  return matchups.flatMap((m, i) => {
    const to = after.matchups.findIndex((n) => n.id === m.next);
    if (to < 0) return [];
    return [
      {
        id: m.id,
        from: middle(i, matchups.length),
        to: middle(to, after.matchups.length),
        done: m.slots.some((s) => s.won),
      },
    ];
  });
}
