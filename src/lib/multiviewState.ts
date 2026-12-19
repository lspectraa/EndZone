import { autoPresence, type AutoTile } from './slots';

export type MultiviewKind = 'games' | 'breaksOnly' | 'noGames';

export interface MultiviewState {
  kind: MultiviewKind;
  /** Halftime, intermission, or delay tiles still on the grid. */
  parked: number;
  /** No source has been saved yet. */
  firstRun: boolean;
}

/**
 * What the multiview should show. A counting or kept final is still a game.
 * Commercials alone keep today's fallback. Nothing on and nothing in a break is the empty state.
 */
export function multiviewState(tiles: readonly AutoTile[], sourceCount: number): MultiviewState {
  let on = 0;
  let commercial = 0;
  let parked = 0;
  for (const tile of tiles) {
    const presence = autoPresence(tile);
    if (presence === 'on') on += 1;
    else if (presence === 'commercial') commercial += 1;
    else if (presence === 'away') parked += 1;
  }
  const kind: MultiviewKind = on >= 1 ? 'games' : commercial >= 1 ? 'breaksOnly' : 'noGames';
  return { kind, parked, firstRun: sourceCount === 0 };
}
