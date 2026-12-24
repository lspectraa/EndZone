import type { Bridge } from '../bridge/types';
import type { CommandResult } from '../types';

export interface Opened {
  tile: number;
  /** The `map_tile` answer: whether the tile now carries the game. */
  mapped: CommandResult;
}

export interface GameOpener {
  /**
   * Find a stream for the game, put it on a tile and map the game to it. Rejects with the reason,
   * and looks nothing up, when the game may not be opened yet.
   */
  open: (gameId: string) => Promise<Opened>;
  /** A search for this game is running. */
  busy: (gameId: string) => boolean;
  /** Any search is running: it will take a tile. */
  searching: () => boolean;
  /**
   * Games opened a moment ago, with the tile each one took. `shown`: the snapshot has this game up,
   * so it is not on its way any more.
   */
  landed: (shown: (gameId: string) => boolean) => ReadonlyMap<string, number>;
}

/** The snapshot shows a filled tile within a second or two. */
const LANDED_MS = 10_000;

/**
 * Opens a game on a tile. Watch, the pickers and Add at game start share one, so two of them on the
 * same game at the same moment run one search and use one tile.
 * `refuse`: why this game may not be opened now, or null. Every way to open a game comes through
 * here, so this is where one before its scheduled start is stopped (ez-035).
 */
export function gameOpener(
  bridge: Pick<Bridge, 'watchGame' | 'command'>,
  refuse: (gameId: string) => string | null = () => null,
): GameOpener {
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
    landed: (shown) => {
      for (const [id, x] of recent) if (shown(id) || Date.now() - x.at > LANDED_MS) recent.delete(id);
      return new Map([...recent].map(([id, x]) => [id, x.tile]));
    },
    open: (gameId) => {
      const joined = running.get(gameId);
      if (joined) return joined;
      const why = refuse(gameId);
      if (why) return Promise.reject(new Error(why));
      const search = start(gameId).finally(() => running.delete(gameId));
      running.set(gameId, search);
      return search;
    },
  };
}
