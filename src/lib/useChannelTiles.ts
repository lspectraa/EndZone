import { useCallback, useMemo, useState } from 'react';
import type { Bridge } from '../bridge';
import type { LinearChannel, TileView } from '../types';
import { channelKey, channelTile } from './channels';

export interface ChannelTiles {
  /** The tile this channel plays on, or null. */
  tileOf: (ch: LinearChannel) => number | null;
  /**
   * Open a channel on a tile, or find the one it is on. The shell looks the stream up and refuses a
   * listing that is really a game before its start (ez-035); that arrives as a rejection.
   */
  open: (ch: LinearChannel) => Promise<number>;
}

/** Which channels are on the multiview (ez-030), for the desktop and the phone. */
export function useChannelTiles(
  bridge: Bridge,
  tiles: readonly Pick<TileView, 'index' | 'source'>[],
): ChannelTiles {
  /** Channel key → the source its card opened. Only a listing saved under another name needs it. */
  const [opened, setOpened] = useState<ReadonlyMap<string, string>>(new Map());
  const open = useCallback(
    async (ch: LinearChannel) => {
      const tile = await bridge.watchChannel(ch.manifestUrl, ch.id, ch.type, ch.name);
      void bridge
        .listSources()
        .then((s) => {
          const id = s.tiles.find((t) => t.index === tile)?.sourceId;
          if (id) setOpened((cur) => new Map(cur).set(channelKey(ch), id));
        })
        .catch(() => undefined);
      return tile;
    },
    [bridge],
  );
  return useMemo(
    () => ({ tileOf: (ch) => channelTile(ch, tiles, opened.get(channelKey(ch))), open }),
    [tiles, opened, open],
  );
}
