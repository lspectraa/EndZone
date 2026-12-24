import type { GameView } from '../types';

/** A tile that already plays a game (Home's view of the multiview). */
export interface HeroTile {
  index: number;
  gameId: string | null;
  featured?: boolean;
}

export interface HeroPick {
  game: GameView;
  /** 1-based tile number when the game is on the multiview. */
  tile: number | null;
  /** The game is on the featured (program) tile. */
  program: boolean;
}

const LIVE: ReadonlySet<GameView['status']> = new Set(['in_progress', 'halftime', 'intermission', 'delayed']);

/**
 * The featured-game hero: the game on the program tile when it is on the board, else the top
 * recommendation, else the first game that is on, in the order `board` is given (the callers
 * pass the core's top-game order). Finals never lead, and a game not started only when nothing is
 * on (`upcomingHero`). A game its boards dropped (`offBoard`) leads only from the program tile.
 */
export function pickHero(board: GameView[], tiles: HeroTile[], recommended: GameView[]): HeroPick | null {
  const live = board.filter((g) => LIVE.has(g.status));
  const tileOf = (id: string) => tiles.find((t) => t.gameId === id);
  const at = (game: GameView): HeroPick => {
    const t = tileOf(game.id);
    return { game, tile: t ? t.index + 1 : null, program: t?.featured === true };
  };
  const program = tiles.find((t) => t.featured && t.gameId != null);
  const onProgram = program ? live.find((g) => g.id === program.gameId) : undefined;
  if (onProgram) return at(onProgram);
  const top = recommended.find((g) => live.some((l) => l.id === g.id));
  if (top) return at(top);
  const current = live.filter((g) => !g.offBoard);
  const first = current.find((g) => g.status === 'in_progress') ?? current[0];
  return first ? at(first) : null;
}

/**
 * The top event while nothing is on (ez-023): the best game of the next day that has any, in the
 * order `board` is given (the core's top-game order). A bigger game later in the week waits its
 * turn. It leads with its matchup, not a score.
 */
export function upcomingHero(board: readonly GameView[], tiles: readonly HeroTile[]): HeroPick | null {
  const ahead = board.filter((g) => g.status === 'scheduled' && !g.offBoard);
  const starts = ahead.map((g) => g.startsAt).filter((at): at is number => at != null);
  const day = starts.length > 0 ? new Date(Math.min(...starts)).toDateString() : null;
  const game = ahead.find((g) => day == null || new Date(g.startsAt ?? NaN).toDateString() === day);
  if (!game) return null;
  const t = tiles.find((x) => x.gameId === game.id);
  return { game, tile: t ? t.index + 1 : null, program: t?.featured === true };
}

/**
 * Ball spot, 0..100 from the away team's goal line, read from a football situation label
 * ("3rd & Goal · TAM 9", "1st & 10 · 50"). Null when the label has no spot or it isn't football.
 */
export function fieldSpot(g: GameView): number | null {
  if (g.baseball || (g.sport && g.sport !== 'college_football' && g.sport !== 'pro_football')) return null;
  const m = /(?:^|· )(?:([A-Z0-9&]+) )?(\d{1,2})$/.exec(g.situationLabel.trim());
  if (!m) return null;
  const yard = Number(m[2]);
  if (yard < 0 || yard > 50) return null;
  const team = m[1];
  if (yard === 50) return 50;
  if (team === g.away.abbr) return yard;
  if (team === g.home.abbr) return 100 - yard;
  return null;
}

/**
 * The red zone the offence is driving into, as a 0..100 span from the away goal line. The away
 * team attacks the home end zone (right), and the other way round. Null without a red zone.
 */
export function redZoneSpan(g: GameView): [number, number] | null {
  if (!g.redZone || !g.possession) return null;
  return g.possession === 'away' ? [80, 100] : [0, 20];
}

/** Big number and words for the Home title column ("6 games live", "1 at half · 1 delayed"). */
export function liveSummary(board: GameView[]): { live: number; line1: string; line2: string } {
  const live = board.filter((g) => LIVE.has(g.status));
  const half = live.filter((g) => g.status === 'halftime').length;
  const inter = live.filter((g) => g.status === 'intermission').length;
  const delayed = live.filter((g) => g.status === 'delayed').length;
  const finals = board.filter((g) => g.status === 'final').length;
  const bits = [
    half > 0 ? `${half} at half` : null,
    inter > 0 ? `${inter} at intermission` : null,
    delayed > 0 ? `${delayed} delayed` : null,
    finals > 0 ? `${finals} final` : null,
  ].filter((b): b is string => b != null);
  const line1 = live.length === 0 ? 'None live' : live.length === 1 ? 'game live' : 'games live';
  return { live: live.length, line1, line2: bits.join(' · ') };
}
