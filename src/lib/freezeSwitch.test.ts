import { describe, expect, it } from 'vitest';
import { game, snapshot, tile } from '../test/fixtures';
import { FREEZE_SWITCH_COOLDOWN_MS, pickFreezeReplacement } from './freezeSwitch';
import type { TileScore, UiSnapshot } from '../types';

const score = (tileIndex: number, gameId: string, value: number, excluded = false): TileScore => ({
  tile: tileIndex,
  gameId,
  matchup: gameId,
  score: value,
  reason: 'close_late',
  reasonText: 'Close',
  content: 'live_gameplay',
  anticipation: false,
  garbage: false,
  excluded,
  breakState: 'live',
  breakdown: {
    situation: value,
    sportWeight: 1,
    playoff: 1,
    liveness: 1,
    content: 1,
    userTeam: 0,
    userSport: 0,
    anticipation: 0,
    swing: 0,
    upsetRanked: 0,
    highImplication: 0,
    total: value,
  },
});

function board(): UiSnapshot {
  return {
    ...snapshot(),
    games: [
      game('g0', { status: 'in_progress', breakState: 'live' }),
      game('g1', { status: 'in_progress', breakState: 'live' }),
      game('g2', { status: 'in_progress', breakState: 'break' }),
      game('g3', { status: 'in_progress', breakState: 'live' }),
    ],
    tiles: [
      tile(0, 'g0'),
      tile(1, 'g1'),
      tile(2, 'g2', { brk: { ...tile(2, 'g2').brk, state: 'break' } }),
      tile(3, 'g3'),
    ],
    scores: [score(0, 'g0', 40), score(1, 'g1', 55), score(2, 'g2', 90, true), score(3, 'g3', 70)],
  };
}

describe('freeze switch (ez-045)', () => {
  it('picks the highest Director-rated live game that is not already on screen', () => {
    const pick = pickFreezeReplacement(board(), {
      frozenTile: 0,
      displayed: [0, 1],
      cooldown: new Map(),
      now: 1_000,
    });
    expect(pick).toEqual({ gameId: 'g3', tile: 3, score: 70 });
  });

  it('skips a commercial, an excluded score, and a game still in the freeze cooldown', () => {
    const snap = board();
    expect(
      pickFreezeReplacement(snap, {
        frozenTile: 0,
        displayed: [0, 1, 3],
        cooldown: new Map(),
        now: 1_000,
      }),
    ).toBeNull();
    const cooled = pickFreezeReplacement(snap, {
      frozenTile: 0,
      displayed: [0, 1],
      cooldown: new Map([['g3', 1_000]]),
      now: 1_000 + FREEZE_SWITCH_COOLDOWN_MS - 1,
    });
    expect(cooled).toBeNull();
    const ready = pickFreezeReplacement(snap, {
      frozenTile: 0,
      displayed: [0, 1],
      cooldown: new Map([['g3', 1_000]]),
      now: 1_000 + FREEZE_SWITCH_COOLDOWN_MS,
    });
    expect(ready?.gameId).toBe('g3');
  });

  it('keeps a top-rank fallback below a real Director score', () => {
    const snap = board();
    snap.games = snap.games.map((g) => (g.id === 'g3' ? { ...g, topRank: 1 } : g));
    snap.scores = [score(0, 'g0', 40), score(1, 'g1', 55)];
    snap.tiles = snap.tiles.filter((t) => t.index !== 3);
    const pick = pickFreezeReplacement(snap, {
      frozenTile: 0,
      displayed: [0, 1],
      cooldown: new Map(),
      now: 1_000,
    });
    expect(pick?.gameId).toBe('g3');
    expect(pick?.score).toBeLessThan(40);
  });
});
