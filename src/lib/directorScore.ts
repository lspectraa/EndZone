import type { FeatureBreakdown, GameView, TileScore } from '../types';
import { directorLine } from './reasons';

/**
 * What the game sheet says about the director's view of a game (Blitz, 2026-12-15): where it is
 * in the director's order and why, in words. No director score is shown anywhere; the factors
 * only say whether they raise or lower the game's place.
 */
export type DirectorScoreView =
  | {
      kind: 'reason';
      /** 1-based place in the director's order. */
      place: number;
      of: number;
      reason: string;
      raises: string[];
      lowers: string[];
    }
  | { kind: 'hidden'; note: string }
  | { kind: 'none'; note: string };

const PENDING_NOTE = 'Shows once the stream catches up with the feed.';
const NO_TILE_NOTE = 'Not on the multiview, so the director has not ranked it.';

const MULTIPLIERS: [keyof FeatureBreakdown, string][] = [
  ['sportWeight', 'Sport weight'],
  ['playoff', 'Playoff stakes'],
  ['liveness', 'Garbage time'],
  ['content', 'Highlight or replay'],
  ['userMultiplier', 'Your multiplier'],
];

const BONUSES: [keyof FeatureBreakdown, string][] = [
  ['userTeam', 'Your team'],
  ['userSport', 'Your sport'],
  ['anticipation', 'Coming up'],
  ['swing', 'Win-prob swing'],
  ['upsetRanked', 'Upset or ranked'],
  ['highImplication', 'High stakes'],
  ['imminent', 'Score may be next'],
];

/** The parts of the director's view that move a game up or down, by name only. */
export function scoreFactors(b: FeatureBreakdown): { raises: string[]; lowers: string[] } {
  const raises: string[] = [];
  const lowers: string[] = [];
  for (const [key, label] of MULTIPLIERS) {
    const v = b[key] ?? 1;
    if (v > 1.005) raises.push(label);
    else if (v < 0.995) lowers.push(label);
  }
  for (const [key, label] of BONUSES) {
    const v = b[key] ?? 0;
    if (v >= 0.05) raises.push(label);
    else if (v <= -0.05) lowers.push(label);
  }
  return { raises, lowers };
}

/**
 * The director's view of `game` from the snapshot's rows (already in director order). A stream
 * still behind the feed hides it until the picture catches up.
 */
export function directorScoreFor(scores: readonly TileScore[], game: GameView): DirectorScoreView {
  if (game.scorePending) return { kind: 'hidden', note: PENDING_NOTE };
  const at = scores.findIndex((r) => r.gameId === game.id);
  const row = scores[at];
  if (!row) return { kind: 'none', note: NO_TILE_NOTE };
  const clock = game.status === 'in_progress' ? game.clockLabel : null;
  return {
    kind: 'reason',
    place: at + 1,
    of: scores.length,
    reason: directorLine(row, clock),
    ...scoreFactors(row.breakdown),
  };
}
