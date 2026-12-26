import type { GameView, Sport } from '../types';
import { cardReason } from './fightCard';
import { gameName } from './format';

/** Below this a game is a rout, and it leads only by its place in the core's order. */
const FLOOR = 24;

/**
 * Points that count as one score. Baseball, hockey and soccer treat a single run or goal that way.
 * An MMA card has no score (`cardReason`, `interest`).
 */
function oneScore(sport: Exclude<Sport, 'mma'> | undefined): number {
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
    case 'mma':
      return false;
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
  if (game.sport === 'mma') return cardReason(game);
  const margin = Math.abs(game.awayScore - game.homeScore);
  return reasonFor(game, margin, oneScore(game.sport));
}

function interest(game: GameView): number {
  // No score to be close: with no place from the core, a card leads only when nothing else does.
  if (game.sport === 'mma') return FLOOR;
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
 * The game to lead with: the first one on offer in the core's order. ADR-017: there is no floor
 * here, so a favorite team's rout can lead. See docs/adrs/017-top-game-ranking.md. When no game has
 * a place (an older snapshot, the browser preview), the closest one leads, a ranked team gets a
 * small bump, and a rout does not lead.
 */
export function topGame(games: GameView[]): GameView | null {
  const offered = inRankOrder(games).filter(onOffer);
  const first = offered[0];
  if (first?.topRank != null) return first;
  const [best] = offered
    .map((game) => ({ game, score: interest(game) }))
    .filter((row) => row.score >= FLOOR)
    .sort((a, b) => b.score - a.score || a.game.id.localeCompare(b.game.id));
  return best?.game ?? null;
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
  const name = gameName(game);
  if (game.status === 'halftime') {
    return `${name} is at halftime. It will open muted until the second half.`;
  }
  if (game.fightCard) return `${name} is between bouts. It will open muted until the next one starts.`;
  return `${name} is in an intermission. It will open muted until play resumes.`;
}
