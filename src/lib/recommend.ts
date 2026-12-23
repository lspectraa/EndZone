import type { GameView, Sport } from '../types';

/**
 * A game worth putting on. The core's top-game ranking orders them (`topRank`).
 * The director's FeatureScore chooses the featured tile; this list does not.
 */
export interface Recommended {
  game: GameView;
  /** Short, from the scoreboard only. */
  reason: string;
}

const FLOOR = 24;
const LIMIT = 4;

/** Points that count as one score. Baseball, hockey and soccer treat a single run or goal that way. */
function oneScore(sport: Sport | undefined): number {
  switch (sport) {
    case 'basketball':
    case 'college_basketball':
      return 6;
    case 'baseball':
    case 'hockey':
    case 'soccer':
      return 1;
    case 'college_football':
    case 'pro_football':
    case undefined:
      return 8;
    default: {
      const never: never = sport;
      return never;
    }
  }
}

function isLate(game: GameView): boolean {
  switch (game.sport) {
    case 'baseball':
      return game.period >= 7;
    case 'hockey':
      return game.period >= 3;
    case 'basketball':
      return game.period >= 4;
    // Two halves: the 2nd half, then overtime or extra time.
    case 'college_basketball':
    case 'soccer':
      return game.period >= 2;
    case 'college_football':
    case 'pro_football':
    case undefined:
      return game.period >= 4;
    default: {
      const never: never = game.sport;
      return never;
    }
  }
}

/** How close the game is. A tie leads; each score of margin steps it down. */
function closeness(margin: number, unit: number): number {
  if (margin <= 0) return 70;
  return Math.max(0, 58 - (margin / unit) * 22);
}

/** A small bump for a ranked team. It does not outweigh a closer game. */
function rankBonus(game: GameView): number {
  const ranks = [game.away.rank, game.home.rank].filter((r): r is number => r != null && r >= 1 && r <= 25);
  if (ranks.length === 0) return 0;
  return Math.min(...ranks) <= 10 ? 8 : 3;
}

function reasonFor(game: GameView, margin: number, unit: number): string {
  if (game.scorePending) return '';
  const steps = margin / unit;
  const ranks = [game.away.rank, game.home.rank].filter((r): r is number => r != null && r >= 1 && r <= 25);
  const best = ranks.length > 0 ? Math.min(...ranks) : null;
  const bits: string[] = [];
  if (margin <= 0) bits.push('Tied');
  else if (steps <= 1) bits.push('One score');
  if (best != null) bits.push(best <= 10 ? `No. ${best}` : 'Ranked');
  if (game.redZone) bits.push('Red zone');
  else if (game.scoringPosition) bits.push('Scoring position');
  if (bits.length === 0 && game.homeWp != null && Math.abs(game.homeWp - 0.5) <= 0.12) bits.push('Toss-up');
  if (bits.length === 0 && isLate(game)) bits.push('Late');
  return bits.slice(0, 2).join(' · ');
}

/** The short reason for one game, from the scoreboard only. */
export function gameReason(game: GameView): string {
  const margin = Math.abs(game.awayScore - game.homeScore);
  return reasonFor(game, margin, oneScore(game.sport));
}

function interest(game: GameView): number {
  const unit = oneScore(game.sport);
  const margin = Math.abs(game.awayScore - game.homeScore);
  return closeness(margin, unit) + rankBonus(game);
}

/** In play on a current board, not in a commercial, and not waiting on the second return check. */
function onOffer(game: GameView): boolean {
  if (game.status !== 'in_progress') return false;
  if (game.offBoard) return false;
  if (game.breakState === 'break') return false;
  if (game.returnConfirmed === false) return false;
  return true;
}

/** Sorts a game with no place after every game that has one. */
const UNPLACED = Number.MAX_SAFE_INTEGER;

const place = (game: GameView): number => game.topRank ?? UNPLACED;

/**
 * ADR-017: the core ranks the games; the UI only reads the order. Games without a place keep
 * their own order at the end. See docs/adrs/017-top-game-ranking.md.
 */
export function inRankOrder(games: readonly GameView[]): GameView[] {
  return [...games].sort((a, b) => place(a) - place(b));
}

/**
 * The game to lead with: the first one on offer in the core's order. When no game has a place
 * (an older snapshot, the browser preview), it is the top recommendation. ADR-017: there is no
 * floor here, so a favorite team's rout can lead. See docs/adrs/017-top-game-ranking.md.
 */
export function topGame(games: GameView[]): GameView | null {
  const first = inRankOrder(games).find(onOffer);
  if (first?.topRank != null) return first;
  return recommendGames(games, new Set(), 1)[0]?.game ?? null;
}

/**
 * Live games to offer first, in the core's order (`topRank`). Without places, a tied or
 * one-score game leads and a ranked team gets a small bump. A rout, a commercial, and a game
 * that just came back until its next commercial check stay off the list. Games already on a
 * tile are left out.
 */
export function recommendGames(
  games: GameView[],
  exclude: ReadonlySet<string> = new Set(),
  limit = LIMIT,
): Recommended[] {
  const ranked = games
    .filter((g) => onOffer(g) && !exclude.has(g.id))
    .map((game) => ({ game, score: interest(game) }))
    .filter((row) => row.score >= FLOOR)
    .sort((a, b) => place(a.game) - place(b.game) || b.score - a.score || a.game.id.localeCompare(b.game.id));
  return ranked.slice(0, limit).map((row) => {
    const margin = Math.abs(row.game.awayScore - row.game.homeScore);
    return { game: row.game, reason: reasonFor(row.game, margin, oneScore(row.game.sport)) };
  });
}

/** Told when Watch is pressed on a game that is not actually in play. */
export function breakNotice(games: GameView[]): string | null {
  const paused = games.filter((g) => g.status === 'halftime' || g.status === 'intermission');
  if (paused.length === 0) return null;
  if (paused.length > 1) {
    return `${paused.length} games are in a break. They will open muted until play resumes.`;
  }
  const game = paused[0];
  if (!game) return null;
  const name = `${game.away.name} at ${game.home.name}`;
  if (game.status === 'halftime') {
    return `${name} is at halftime. It will open muted until the second half.`;
  }
  return `${name} is in an intermission. It will open muted until play resumes.`;
}
