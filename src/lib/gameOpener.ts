import type { Bridge } from '../bridge/types';
import type { CommandResult } from '../types';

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
}

/**
 * Opens a game on a tile. Watch, the pickers and Add at game start share one, so two of them on the
 * same game at the same moment run one search and use one tile.
 */
export function gameOpener(bridge: Pick<Bridge, 'watchGame' | 'command'>): GameOpener {
  const running = new Map<string, Promise<Opened>>();
  const start = async (gameId: string): Promise<Opened> => {
    const tile = await bridge.watchGame(gameId);
    const mapped = await bridge.command({ type: 'map_tile', tile, game_id: gameId });
    return { tile, mapped };
  };
  return {
    busy: (gameId) => running.has(gameId),
    open: (gameId) => {
      const joined = running.get(gameId);
      if (joined) return joined;
      const search = start(gameId).finally(() => running.delete(gameId));
      running.set(gameId, search);
      return search;
    },
  };
}
