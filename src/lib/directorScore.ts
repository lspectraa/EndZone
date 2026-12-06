import type { FeatureBreakdown, GameView, TileScore } from '../types';

/** One part of a FeatureScore, in words. Multipliers read "×1.15", bonuses "+4". */
export interface ScoreFactor {
  label: string;
  value: string;
}

/**
 * What the game sheet says about the director score. Only the sheet shows the number; the rail,
 * the phone stage, the tiles and the game cards never do.
 */
export type DirectorScoreView =
  | { kind: 'score'; score: number; reason: string; factors: ScoreFactor[] }
  | { kind: 'hidden'; note: string }
  | { kind: 'none'; note: string };

const SPOILER_NOTE = 'Hidden while spoiler-free is on. The score moves with the margin and the clock.';
const PENDING_NOTE = 'Shows once the stream catches up with the feed.';
const NO_TILE_NOTE = 'Not on the multiview, so the director has not scored it.';

const MULTIPLIERS: [keyof FeatureBreakdown, string][] = [
  ['sportWeight', 'Sport weight'],
  ['playoff', 'Playoff stakes'],
  ['liveness', 'Liveness'],
  ['content', 'Picture'],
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

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** The main factors the engine sent, in the order the FeatureScore combines them. */
export function scoreFactors(b: FeatureBreakdown): ScoreFactor[] {
  const out: ScoreFactor[] = [{ label: 'Situation', value: fmt(b.situation) }];
  for (const [key, label] of MULTIPLIERS) {
    const v = b[key] ?? 1;
    if (Math.abs(v - 1) >= 0.005) out.push({ label, value: `×${v.toFixed(2)}` });
  }
  for (const [key, label] of BONUSES) {
    const v = b[key] ?? 0;
    if (Math.abs(v) >= 0.05) out.push({ label, value: `${v > 0 ? '+' : '−'}${fmt(Math.abs(v))}` });
  }
  return out;
}

/**
 * The director score for `game` from the snapshot's rows. Spoiler-free hides it (it rises when
 * a game gets close, so it gives the score away), and so does a stream still behind the feed.
 */
export function directorScoreFor(scores: readonly TileScore[], game: GameView, spoilerFree: boolean): DirectorScoreView {
  if (spoilerFree) return { kind: 'hidden', note: SPOILER_NOTE };
  if (game.scorePending) return { kind: 'hidden', note: PENDING_NOTE };
  const row = scores.find((r) => r.gameId === game.id);
  if (!row) return { kind: 'none', note: NO_TILE_NOTE };
  return {
    kind: 'score',
    score: Math.round(row.score),
    reason: row.reasonText,
    factors: scoreFactors(row.breakdown),
  };
}
