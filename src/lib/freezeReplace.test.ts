import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Command, CommandResult } from '../types';
import {
  FREEZE_HANDOFF_WAIT_MS,
  replaceFrozenOnDesktop,
  replaceFrozenOnMobile,
  type FreezeReplaceIo,
} from './freezeReplace';

const ok = (): CommandResult => ({ ok: true, message: null });
const no = (message = 'no'): CommandResult => ({ ok: false, message });

function io(over: Partial<FreezeReplaceIo> = {}): FreezeReplaceIo & { calls: Command[] } {
  const calls: Command[] = [];
  let snap = { featured: 0, audioTile: 0, directorOn: true, order: [0, 1, 2, 3] };
  return {
    calls,
    command: vi.fn(async (cmd: Command) => {
      calls.push(cmd);
      if (cmd.type === 'feature') snap = { ...snap, featured: cmd.tile, audioTile: cmd.tile };
      if (cmd.type === 'set_audio_tile') snap = { ...snap, audioTile: cmd.tile };
      return ok();
    }),
    assignSource: vi.fn(async () => undefined),
    open: vi.fn(async () => ({ tile: 5, mapped: ok() })),
    listSources: vi.fn(async () => ({
      sources: [],
      tiles: [
        {
          index: 5,
          sourceId: 'src-new',
          gameId: 'g5',
          matchedBy: null,
          delayMs: 0,
          detection: 'data_only' as const,
        },
      ],
    })),
    getSnap: () => snap,
    ...over,
  };
}

describe('replaceFrozenOnMobile', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('hands the featured and audio tile to the replacement before swapping', async () => {
    const bridge = io();
    const done = await replaceFrozenOnMobile(bridge, {
      frozenTile: 0,
      pick: { gameId: 'g4', tile: 4, score: 80 },
      featured: 0,
      audioTile: 0,
      directorOn: true,
      order: [0, 1, 2, 3],
    });
    expect(done).toBe(true);
    expect(bridge.calls).toEqual([
      { type: 'feature', tile: 4 },
      { type: 'swap_slot', outgoing: 0, incoming: 4 },
    ]);
    expect(bridge.assignSource).toHaveBeenCalledWith(0, null);
    expect(bridge.open).not.toHaveBeenCalled();
  });

  it('moves audio and the program when the director is off', async () => {
    let snap = { featured: 0, audioTile: 0, directorOn: false, order: [0, 1, 2, 3] };
    const calls: Command[] = [];
    const bridge = io({
      command: vi.fn(async (cmd: Command) => {
        calls.push(cmd);
        if (cmd.type === 'set_audio_tile') snap = { ...snap, audioTile: cmd.tile };
        if (cmd.type === 'feature') snap = { ...snap, featured: cmd.tile };
        return ok();
      }),
      getSnap: () => snap,
    });
    const done = await replaceFrozenOnMobile(bridge, {
      frozenTile: 0,
      pick: { gameId: 'g4', tile: 4, score: 80 },
      featured: 0,
      audioTile: 0,
      directorOn: false,
      order: [0, 1, 2, 3],
    });
    expect(done).toBe(true);
    expect(calls.slice(0, 2)).toEqual([
      { type: 'set_audio_tile', tile: 4 },
      { type: 'feature', tile: 4 },
    ]);
  });

  it('keeps a newly opened stream when the hand-off already put it on the wall', async () => {
    let snap = { featured: 0, audioTile: 0, directorOn: true, order: [0, 1, 2, 3] };
    const calls: Command[] = [];
    const bridge = io({
      command: vi.fn(async (cmd: Command) => {
        calls.push(cmd);
        if (cmd.type === 'feature') {
          snap = { featured: 5, audioTile: 5, directorOn: true, order: [5, 1, 2, 3] };
        }
        if (cmd.type === 'swap_slot') return no('Already on screen');
        return ok();
      }),
      getSnap: () => snap,
    });
    const done = await replaceFrozenOnMobile(bridge, {
      frozenTile: 0,
      pick: { gameId: 'g5', tile: null, score: 90 },
      featured: 0,
      audioTile: 0,
      directorOn: true,
      order: [0, 1, 2, 3],
    });
    expect(done).toBe(true);
    expect(calls).toEqual([{ type: 'feature', tile: 5 }]);
    expect(bridge.assignSource).toHaveBeenCalledWith(0, null);
    expect(bridge.assignSource).not.toHaveBeenCalledWith(5, null);
  });

  it('waits for a post-handoff snapshot that arrives after the feature command', async () => {
    let snap = { featured: 0, audioTile: 0, directorOn: true, order: [0, 1, 2, 3] };
    const calls: Command[] = [];
    const bridge = io({
      command: vi.fn(async (cmd: Command) => {
        calls.push(cmd);
        if (cmd.type === 'feature') {
          setTimeout(() => {
            snap = { featured: 5, audioTile: 5, directorOn: true, order: [5, 1, 2, 3] };
          }, 80);
        }
        if (cmd.type === 'swap_slot') return no('Already on screen');
        return ok();
      }),
      getSnap: () => snap,
    });
    const done = await replaceFrozenOnMobile(bridge, {
      frozenTile: 0,
      pick: { gameId: 'g5', tile: null, score: 90 },
      featured: 0,
      audioTile: 0,
      directorOn: true,
      order: [0, 1, 2, 3],
    });
    expect(done).toBe(true);
    expect(calls).toEqual([{ type: 'feature', tile: 5 }]);
    expect(bridge.assignSource).toHaveBeenCalledWith(0, null);
    expect(bridge.assignSource).not.toHaveBeenCalledWith(5, null);
  });

  it('does not swap when the hand-off wait times out, and closes the opened stream', async () => {
    vi.useFakeTimers();
    const calls: Command[] = [];
    const bridge = io({
      command: vi.fn(async (cmd: Command) => {
        calls.push(cmd);
        return ok();
      }),
      getSnap: () => ({ featured: 0, audioTile: 0, directorOn: true, order: [0, 1, 2, 3] }),
    });
    const pending = replaceFrozenOnMobile(bridge, {
      frozenTile: 0,
      pick: { gameId: 'g5', tile: null, score: 90 },
      featured: 0,
      audioTile: 0,
      directorOn: true,
      order: [0, 1, 2, 3],
    });
    await vi.advanceTimersByTimeAsync(FREEZE_HANDOFF_WAIT_MS + 100);
    const done = await pending;
    expect(done).toBe(false);
    expect(calls).toEqual([{ type: 'feature', tile: 5 }]);
    expect(calls.some((cmd) => cmd.type === 'swap_slot')).toBe(false);
    expect(bridge.assignSource).toHaveBeenCalledWith(5, null);
    expect(bridge.assignSource).not.toHaveBeenCalledWith(0, null);
  });

  it('does not treat an off-screen featured replacement as landed', async () => {
    let snap = { featured: 0, audioTile: 0, directorOn: true, order: [0, 1, 2, 3] };
    const bridge = io({
      command: vi.fn(async (cmd: Command) => {
        if (cmd.type === 'feature') snap = { ...snap, featured: cmd.tile, audioTile: cmd.tile };
        if (cmd.type === 'swap_slot' || cmd.type === 'trade_slots') return no('held');
        return ok();
      }),
      getSnap: () => snap,
    });
    const done = await replaceFrozenOnMobile(bridge, {
      frozenTile: 0,
      pick: { gameId: 'g5', tile: null, score: 90 },
      featured: 0,
      audioTile: 0,
      directorOn: true,
      order: [0, 1, 2, 3],
    });
    expect(done).toBe(false);
    expect(snap.featured).toBe(5);
    expect(snap.order).not.toContain(5);
    expect(bridge.assignSource).toHaveBeenCalledWith(5, null);
    expect(bridge.assignSource).not.toHaveBeenCalledWith(0, null);
  });

  it('closes a stream opened for the switch when the swap fails', async () => {
    const bridge = io({
      command: vi.fn(async (cmd: Command) => {
        if (cmd.type === 'swap_slot' || cmd.type === 'trade_slots') return no('held');
        return ok();
      }),
      getSnap: () => ({ featured: 4, audioTile: 4, directorOn: true, order: [0, 1, 2, 3] }),
    });
    const done = await replaceFrozenOnMobile(bridge, {
      frozenTile: 0,
      pick: { gameId: 'g5', tile: null, score: 90 },
      featured: 0,
      audioTile: 0,
      directorOn: true,
      order: [0, 1, 2, 3],
    });
    expect(done).toBe(false);
    expect(bridge.open).toHaveBeenCalledWith('g5');
    expect(bridge.assignSource).toHaveBeenCalledWith(5, null);
    expect(bridge.assignSource).not.toHaveBeenCalledWith(0, null);
  });
});

describe('replaceFrozenOnDesktop', () => {
  it('puts the replacement on the frozen tile before clearing the incoming tile', async () => {
    const assigned: [number, string | null][] = [];
    const bridge = io({
      assignSource: vi.fn(async (tile, sourceId) => {
        assigned.push([tile, sourceId]);
      }),
    });
    const done = await replaceFrozenOnDesktop(bridge, {
      frozenTile: 1,
      frozenSourceId: 'src-frozen',
      pick: { gameId: 'g4', tile: 4, score: 70 },
      incomingSourceId: 'src-next',
    });
    expect(done).toBe(true);
    expect(assigned).toEqual([
      [1, 'src-next'],
      [4, null],
    ]);
    expect(bridge.calls).toEqual([{ type: 'map_tile', tile: 1, game_id: 'g4' }]);
  });

  it('restores both tiles and fails when map_tile is refused', async () => {
    const assigned: [number, string | null][] = [];
    const bridge = io({
      command: vi.fn(async () => no('map failed')),
      assignSource: vi.fn(async (tile, sourceId) => {
        assigned.push([tile, sourceId]);
      }),
    });
    const done = await replaceFrozenOnDesktop(bridge, {
      frozenTile: 1,
      frozenSourceId: 'src-frozen',
      pick: { gameId: 'g4', tile: 4, score: 70 },
      incomingSourceId: 'src-next',
    });
    expect(done).toBe(false);
    expect(assigned).toEqual([
      [1, 'src-next'],
      [4, null],
      [1, 'src-frozen'],
      [4, 'src-next'],
    ]);
  });

  it('restores the frozen tile when the replacement assign throws', async () => {
    const assigned: [number, string | null][] = [];
    const bridge = io({
      assignSource: vi.fn(async (tile, sourceId) => {
        assigned.push([tile, sourceId]);
        if (tile === 1 && sourceId === 'src-next') throw new Error('assign failed');
      }),
    });
    const done = await replaceFrozenOnDesktop(bridge, {
      frozenTile: 1,
      frozenSourceId: 'src-frozen',
      pick: { gameId: 'g4', tile: 4, score: 70 },
      incomingSourceId: 'src-next',
    });
    expect(done).toBe(false);
    expect(assigned).toEqual([[1, 'src-next']]);
    expect(bridge.calls).toEqual([]);
  });

  it('closes a newly opened stream when mapping the frozen tile fails', async () => {
    const assigned: [number, string | null][] = [];
    const bridge = io({
      command: vi.fn(async (cmd: Command) => (cmd.type === 'map_tile' && cmd.tile === 1 ? no() : ok())),
      assignSource: vi.fn(async (tile, sourceId) => {
        assigned.push([tile, sourceId]);
      }),
    });
    const done = await replaceFrozenOnDesktop(bridge, {
      frozenTile: 1,
      frozenSourceId: 'src-frozen',
      pick: { gameId: 'g5', tile: null, score: 90 },
      incomingSourceId: null,
    });
    expect(done).toBe(false);
    expect(bridge.open).toHaveBeenCalledWith('g5');
    expect(assigned.at(-1)).toEqual([5, null]);
    expect(assigned).toContainEqual([1, 'src-frozen']);
  });
});
