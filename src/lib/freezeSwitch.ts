import type { GameView, TileScore, TileView, UiSnapshot } from '../types';

/** After a freeze switch, keep that game off the replacement list this long so it cannot thrash back. */
export const FREEZE_SWITCH_COOLDOWN_MS = 30_000;

export interface FreezePick {
  gameId: string;
  /** Tile already carrying the game, when one exists. */
  tile: number | null;
  score: number;
}

export interface FreezeSwitchInput {
  frozenTile: number;
  /** Tiles on screen right now. */
  displayed: readonly number[];
  /** Game id → time it was switched away. */
  cooldown: ReadonlyMap<string, number>;
  now: number;
}

const liveBreak = (state: TileView['brk']['state']) => state === 'live' || state === 'likely_break';

function gameLive(game: GameView | undefined): boolean {
  if (!game) return false;
  if (game.status !== 'in_progress') return false;
  if (game.offBoard) return false;
  if (game.returnConfirmed === false) return false;
  if (game.breakState === 'break' || game.breakState === 'halftime' || game.breakState === 'intermission')
    return false;
  if (game.breakState === 'delay' || game.breakState === 'final') return false;
  return true;
}

function tileLive(tile: TileView | undefined): boolean {
  if (!tile?.source || !tile.gameId) return false;
  if (tile.linear) return false;
  return liveBreak(tile.brk.state) && !tile.brk.halftime;
}

/** Director scores sit on this scale. A top-rank fallback stays on it too. */
export const FREEZE_RANK_SCALE = 100;

function rating(game: GameView, scores: readonly TileScore[], tile: number | null): number {
  if (tile != null) {
    const row = scores.find((s) => s.tile === tile);
    if (row && !row.excluded) return row.score;
  }
  const byGame = scores.find((s) => s.gameId === game.id && !s.excluded);
  if (byGame) return byGame.score;
  const rated = scores.filter((s) => !s.excluded).map((s) => s.score);
  const fallback =
    game.topRank != null ? Math.max(0, FREEZE_RANK_SCALE - game.topRank) : 0;
  // A real Director score always beats an unrated game.
  if (rated.length > 0) return Math.min(fallback, Math.min(...rated) - 1);
  return fallback;
}

/**
 * The live game a frozen slot should switch to: highest Director rating among games that are
 * not already on screen, not in a commercial or period break, and not still in the cooldown
 * after a recent freeze switch.
 */
export function pickFreezeReplacement(snap: UiSnapshot, input: FreezeSwitchInput): FreezePick | null {
  const frozen = snap.tiles.find((t) => t.index === input.frozenTile);
  const shown = new Set(
    input.displayed
      .map((index) => snap.tiles.find((t) => t.index === index)?.gameId)
      .filter((id): id is string => !!id),
  );
  if (frozen?.gameId) shown.add(frozen.gameId);

  const tileOf = new Map<string, TileView>();
  for (const tile of snap.tiles) {
    if (tile.gameId && tile.source) tileOf.set(tile.gameId, tile);
  }

  let best: FreezePick | null = null;
  for (const game of snap.games) {
    if (shown.has(game.id)) continue;
    if (!gameLive(game)) continue;
    const cooled = input.cooldown.get(game.id);
    if (cooled != null && input.now - cooled < FREEZE_SWITCH_COOLDOWN_MS) continue;
    const tile = tileOf.get(game.id);
    if (tile && !tileLive(tile)) continue;
    if (tile && input.displayed.includes(tile.index)) continue;
    const score = rating(game, snap.scores, tile?.index ?? null);
    if (
      !best ||
      score > best.score ||
      (score === best.score && game.id.localeCompare(best.gameId) < 0)
    ) {
      best = { gameId: game.id, tile: tile?.index ?? null, score };
    }
  }
  return best;
}
