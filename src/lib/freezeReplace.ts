import { isRequired } from '../mobile/lib/tileSlots';
import type { Command, CommandResult, SourcesState } from '../types';
import type { FreezePick } from './freezeSwitch';

/** How long freeze replacement waits for a hand-off to free the featured or audio tile. */
export const FREEZE_HANDOFF_WAIT_MS = 5_000;
/** How often that wait re-reads the snapshot. */
export const FREEZE_HANDOFF_POLL_MS = 50;

export interface FreezeSnap {
  featured: number | null;
  audioTile: number | null;
  directorOn: boolean;
  order: readonly number[];
}

export interface FreezeReplaceIo {
  command: (cmd: Command) => Promise<boolean | CommandResult>;
  assignSource: (tile: number, sourceId: string | null) => Promise<unknown>;
  open: (gameId: string) => Promise<{ tile: number; mapped: CommandResult }>;
  listSources?: () => Promise<SourcesState>;
  getSnap?: () => FreezeSnap | null;
}

const succeeded = (result: boolean | CommandResult): boolean =>
  typeof result === 'boolean' ? result : result.ok;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function closeTile(io: FreezeReplaceIo, tile: number | null): Promise<void> {
  if (tile == null) return;
  try {
    await io.assignSource(tile, null);
  } catch {
    // The caller still cools the replacement down.
  }
}

/** A replacement has landed only when it is actually on the wall. */
function onWall(io: FreezeReplaceIo, tile: number | null): boolean {
  if (tile == null) return false;
  return (io.getSnap?.()?.order ?? []).includes(tile);
}

function landedWithoutFrozen(io: FreezeReplaceIo, frozenTile: number, incoming: number): boolean {
  const order = io.getSnap?.()?.order ?? [];
  return order.includes(incoming) && !order.includes(frozenTile);
}

async function closeOpenedIfIdle(io: FreezeReplaceIo, tile: number | null): Promise<void> {
  if (onWall(io, tile)) return;
  await closeTile(io, tile);
}

async function waitUntilFree(io: FreezeReplaceIo, tile: number): Promise<boolean> {
  const deadline = Date.now() + FREEZE_HANDOFF_WAIT_MS;
  while (Date.now() < deadline) {
    const snap = io.getSnap?.() ?? null;
    if (snap && !isRequired(snap.audioTile, snap.featured, tile)) return true;
    await sleep(FREEZE_HANDOFF_POLL_MS);
  }
  const snap = io.getSnap?.() ?? null;
  return snap != null && !isRequired(snap.audioTile, snap.featured, tile);
}

async function handOffFrozen(
  io: FreezeReplaceIo,
  frozenTile: number,
  incoming: number,
  snap: FreezeSnap,
): Promise<boolean> {
  if (!isRequired(snap.audioTile, snap.featured, frozenTile)) return true;
  if (snap.directorOn) return succeeded(await io.command({ type: 'feature', tile: incoming }));
  if ((snap.audioTile ?? snap.featured) === frozenTile) {
    if (!succeeded(await io.command({ type: 'set_audio_tile', tile: incoming }))) return false;
  }
  if (snap.featured === frozenTile) {
    return succeeded(await io.command({ type: 'feature', tile: incoming }));
  }
  return true;
}

async function moveOntoWall(io: FreezeReplaceIo, frozenTile: number, incoming: number): Promise<boolean> {
  const order = io.getSnap?.()?.order ?? [];
  const incomingShown = order.includes(incoming);
  const frozenShown = order.includes(frozenTile);
  // The hand-off tick already put the replacement on the wall and took the frozen tile off.
  if (incomingShown && !frozenShown) return true;
  // Both are on the wall: trade places. `swap_slot` would refuse with AlreadyShown.
  if (incomingShown && frozenShown) {
    return succeeded(await io.command({ type: 'trade_slots', a: frozenTile, b: incoming }));
  }
  if (!frozenShown) return false;
  if (await succeeded(await io.command({ type: 'swap_slot', outgoing: frozenTile, incoming }))) {
    return true;
  }
  const now = io.getSnap?.()?.order ?? [];
  if (!now.includes(frozenTile) && now.includes(incoming)) return true;
  if (now.includes(incoming) && now.includes(frozenTile)) {
    return succeeded(await io.command({ type: 'trade_slots', a: frozenTile, b: incoming }));
  }
  return false;
}

/**
 * Replace a frozen phone tile. The listening or program tile hands its role to the
 * replacement first, so `swap_slot` can take it off. A stream opened for this switch
 * is closed if the replacement does not land.
 */
export async function replaceFrozenOnMobile(
  io: FreezeReplaceIo,
  args: {
    frozenTile: number;
    pick: FreezePick;
    featured: number | null;
    audioTile: number | null;
    directorOn: boolean;
    order: readonly number[];
  },
): Promise<boolean> {
  let incoming = args.pick.tile;
  let opened: number | null = null;
  try {
    if (incoming == null) {
      const openedGame = await io.open(args.pick.gameId);
      opened = openedGame.tile;
      if (!openedGame.mapped.ok) {
        await closeTile(io, opened);
        return false;
      }
      incoming = openedGame.tile;
    }
    const live = io.getSnap?.() ?? {
      featured: args.featured,
      audioTile: args.audioTile,
      directorOn: args.directorOn,
      order: args.order,
    };
    const neededHandoff = isRequired(live.audioTile, live.featured, args.frozenTile);
    if (!(await handOffFrozen(io, args.frozenTile, incoming, live))) {
      await closeOpenedIfIdle(io, opened);
      return false;
    }
    // `slots::step` can promote the replacement before React sees the snapshot. Wait until the
    // frozen tile is free, then decide from that fresh wall order.
    if (neededHandoff && !(await waitUntilFree(io, args.frozenTile))) {
      if (landedWithoutFrozen(io, args.frozenTile, incoming)) {
        await io.assignSource(args.frozenTile, null);
        return true;
      }
      await closeOpenedIfIdle(io, opened);
      return false;
    }
    if (!(await moveOntoWall(io, args.frozenTile, incoming))) {
      if (landedWithoutFrozen(io, args.frozenTile, incoming)) {
        await io.assignSource(args.frozenTile, null);
        return true;
      }
      await closeOpenedIfIdle(io, opened);
      return false;
    }
    await io.assignSource(args.frozenTile, null);
    return true;
  } catch {
    await closeOpenedIfIdle(io, opened);
    return false;
  }
}

async function sourceIdOn(
  io: FreezeReplaceIo,
  tile: number,
  fallback: string | null,
): Promise<string | null> {
  if (fallback) return fallback;
  if (!io.listSources) return null;
  const sources = await io.listSources();
  return sources.tiles.find((row) => row.index === tile)?.sourceId ?? null;
}

/**
 * Put the replacement on the frozen desktop tile, then clear the tile it came from.
 * A failed assign or `map_tile` restores both tiles and closes a stream opened for the switch.
 */
export async function replaceFrozenOnDesktop(
  io: FreezeReplaceIo,
  args: {
    frozenTile: number;
    frozenSourceId: string | null;
    pick: FreezePick;
    incomingSourceId: string | null;
  },
): Promise<boolean> {
  let incoming = args.pick.tile;
  let opened: number | null = null;
  let nextId = args.incomingSourceId;
  let placed = false;
  let cleared = false;
  try {
    if (incoming == null) {
      const openedGame = await io.open(args.pick.gameId);
      opened = openedGame.tile;
      if (!openedGame.mapped.ok) {
        await closeTile(io, opened);
        return false;
      }
      incoming = openedGame.tile;
      nextId = await sourceIdOn(io, incoming, nextId);
    }
    if (incoming == null || !nextId) {
      await closeTile(io, opened);
      return false;
    }
    await io.assignSource(args.frozenTile, nextId);
    placed = true;
    if (incoming !== args.frozenTile) {
      await io.assignSource(incoming, null);
      cleared = true;
    }
    const mapped = await io.command({
      type: 'map_tile',
      tile: args.frozenTile,
      game_id: args.pick.gameId,
    });
    if (!succeeded(mapped)) throw new Error('map_tile failed');
    return true;
  } catch {
    if (placed) {
      try {
        await io.assignSource(args.frozenTile, args.frozenSourceId);
      } catch {
        // Leave the cooldown to the caller.
      }
    }
    if (cleared && incoming != null && incoming !== args.frozenTile && args.pick.tile != null && nextId) {
      try {
        await io.assignSource(incoming, nextId);
      } catch {
        // Leave the cooldown to the caller.
      }
    }
    if (opened != null) await closeTile(io, opened);
    return false;
  }
}
