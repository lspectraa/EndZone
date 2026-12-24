import type { Bridge } from '../bridge/types';
import type { CommandResult, TileView } from '../types';
import { isOpen } from './addAtStart';

export interface Opened {
  tile: number;
  /** The `map_tile` answer: whether the tile now carries the game. */
  mapped: CommandResult;
}

export interface GameOpener {
  /** Find a stream for the game, put it on a tile and map the game to it. */
  open: (gameId: string) => Promise<Opened>;
  /** A search for this game is running. */
  busy: (gameId: string) => boolean;
  /** Any search is running: it will take a tile. */
  searching: () => boolean;
  /** Games opened a moment ago that no snapshot has shown on a tile yet, with the tile each one took. */
  landed: (tiles: readonly TileView[]) => ReadonlyMap<string, number>;
}

/** The snapshot shows a filled tile within a second or two. */
const LANDED_MS = 10_000;

/**
 * Opens a game on a tile. Watch, the pickers and Add at game start share one, so two of them on the
 * same game at the same moment run one search and use one tile.
 */
export function gameOpener(bridge: Pick<Bridge, 'watchGame' | 'command'>): GameOpener {
  const running = new Map<string, Promise<Opened>>();
  const recent = new Map<string, { tile: number; at: number }>();
  const start = async (gameId: string): Promise<Opened> => {
    const tile = await bridge.watchGame(gameId);
    const mapped = await bridge.command({ type: 'map_tile', tile, game_id: gameId });
    recent.set(gameId, { tile, at: Date.now() });
    return { tile, mapped };
  };
  return {
    busy: (gameId) => running.has(gameId),
    searching: () => running.size > 0,
    landed: (tiles) => {
      for (const [id, x] of recent) if (isOpen(tiles, id) || Date.now() - x.at > LANDED_MS) recent.delete(id);
      return new Map([...recent].map(([id, x]) => [id, x.tile]));
    },
    open: (gameId) => {
      const joined = running.get(gameId);
      if (joined) return joined;
      const search = start(gameId).finally(() => running.delete(gameId));
      running.set(gameId, search);
      return search;
    },
  };
}
