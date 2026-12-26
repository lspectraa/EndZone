import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { game, mockBridge, snapshot, tile } from '../test/fixtures';
import type { GameView, TileView, UiSnapshot } from '../types';
import { freeTiles } from './addAtStart';
import type { ListScope } from './followList';
import { gameOpener } from './gameOpener';
import { loadFollowList, saveAddAtStart } from './livePrefs';
import { useAddAtStart } from './useAddAtStart';
import { RETRY_MS, useFollowList, type ListFollow } from './useFollowList';

/** Local wall time on a fixed day, so the parts of the day hold in every time zone. */
const at = (hour: number, minute = 0, day = 23) => new Date(2026, 11, day, hour, minute).getTime();
const NOW = at(18);
const ON_NOW: ListScope = { list: 'now', sport: 'all', conf: 'all' };
const EVENING: ListScope = { ...ON_NOW, list: 'evening' };

const live = (id: string, topRank: number, over: Partial<GameView> = {}) =>
  game(id, {
    sport: 'hockey',
    startsAt: at(17),
    topRank,
    away: { id, abbr: id.toUpperCase(), name: id, color: '#2b6cb0', rank: null },
    home: { id: 'x', abbr: 'X', name: 'X', color: '#b02b4f', rank: null },
    ...over,
  });
const later = (id: string, topRank: number, over: Partial<GameView> = {}) =>
  live(id, topRank, { status: 'scheduled', period: 0, startsAt: at(19), ...over });

/**
 * Both hooks as the app wires them, on a shell that behaves like the real one: a found stream takes
 * the first free tile of eight, and a tile given up is empty in the next snapshot.
 */
function setup(
  games: GameView[],
  { most = 8, mine = [] as string[], cap = 6, over = {} as Partial<UiSnapshot> } = {},
) {
  const board = new Map<number, string>(mine.map((id, i) => [i, id]));
  let extra: Record<number, Partial<TileView>> = {};
  let current = games;
  const none = new Set<string>();
  const view = (more: Partial<UiSnapshot> = {}): UiSnapshot => ({
    ...snapshot(),
    mode: 'live',
    now: NOW,
    games: current,
    tiles: [...board]
      .sort(([a], [b]) => a - b)
      .map(([i, id]) => tile(i, id, { featured: i === 0, ...extra[i] })),
    featured: board.has(0) ? 0 : null,
    audioTile: board.has(0) ? 0 : null,
    ...over,
    ...more,
  });
  const bridge = mockBridge();
  vi.mocked(bridge.watchGame).mockImplementation(async (id) => {
    if (none.has(id)) throw new Error('No stream found.');
    for (const [i, on] of board) if (on === id) return i;
    const free = [0, 1, 2, 3, 4, 5, 6, 7].find((i) => !board.has(i));
    if (free == null) throw new Error('All 8 tiles are in use');
    board.set(free, id);
    return free;
  });
  vi.mocked(bridge.assignSource).mockImplementation(async (i) => {
    board.delete(i);
    return { sources: [], tiles: [] };
  });
  const toast = vi.fn();
  const onAdded = vi.fn();
  const opener = gameOpener(bridge);
  const hook = renderHook(
    ({ s }: { s: UiSnapshot | null }) => {
      const list: { current: ListFollow | null } = { current: null };
      const free = (x: UiSnapshot, placed: ReadonlySet<number>) => freeTiles(x.tiles, placed, most);
      const startAdds = useAddAtStart({
        snap: s,
        opener,
        free: (x, placed) => (list.current ? list.current.spare(x, placed) : free(x, placed)),
        toast,
      });
      const follow = useFollowList({
        snap: s,
        bridge,
        opener,
        favorites: [],
        cap,
        clock: (x) => x.now,
        free,
        startAdds,
        toast,
        onAdded,
      });
      list.current = follow;
      return { follow, startAdds };
    },
    { initialProps: { s: view() as UiSnapshot | null } },
  );
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 40; i += 1) await Promise.resolve();
    });
  return {
    bridge,
    toast,
    onAdded,
    opener,
    hook,
    none,
    /** The next snapshot, with what is on the board now. */
    push: async (
      next: { games?: GameView[]; look?: Record<number, Partial<TileView>> } & Partial<UiSnapshot> = {},
    ) => {
      const { games: g, look, ...more } = next;
      if (g) current = g;
      if (look) extra = look;
      hook.rerender({ s: view(more) });
      await settle();
    },
    start: async (scope: ListScope) => {
      act(() => hook.result.current.follow.start(scope));
      await settle();
    },
    stop: () => act(() => hook.result.current.follow.stop()),
    /** The user closes a game's tile. */
    close: (id: string) => {
      for (const [i, on] of board) if (on === id) board.delete(i);
    },
    /** The user opens a game by hand. */
    put: (id: string) =>
      board.set(
        [0, 1, 2, 3, 4, 5, 6, 7].find((i) => !board.has(i))!,
        id,
      ),
    on: () => [...board].sort(([a], [b]) => a - b).map(([, id]) => id),
    asked: () => vi.mocked(bridge.watchGame).mock.calls.map(([id]) => id),
    freed: () => vi.mocked(bridge.assignSource).mock.calls,
    status: () => hook.result.current.follow.followed?.status.replace(/\u202f/g, ' '),
  };
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.useRealTimers());

describe('useFollowList: starting', () => {
  it('opens the list’s games that are on, best first, one at a time', async () => {
    const t = setup([live('c', 3), live('a', 1), live('b', 2), later('d', 4)]);
    expect(t.hook.result.current.follow.followed).toBeNull();
    await t.start(ON_NOW);
    expect(t.asked()).toEqual(['a', 'b', 'c']);
    expect(t.onAdded.mock.calls).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 2],
    ]);
    await t.push();
    expect(t.hook.result.current.follow.followed).toMatchObject({ label: 'On now', status: '3 games on' });
    expect(t.asked()).toHaveLength(3);
    // Opening a list says so once, not once per game. Nothing is featured, heard or pinned.
    expect(t.toast.mock.calls).toEqual([['Following On now']]);
    expect(vi.mocked(t.bridge.command).mock.calls.every(([c]) => c.type === 'map_tile')).toBe(true);
  });

  it('stops at the free tiles, and leaves what the user has on alone', async () => {
    const t = setup([live('a', 1), live('b', 2), live('c', 3)], { most: 4, mine: ['u1', 'u2'] });
    await t.start(ON_NOW);
    await t.push();
    expect(t.on()).toEqual(['u1', 'u2', 'a', 'b']);
    expect(t.freed()).toEqual([]);
    expect(t.status()).toBe('2 of 3 games on · 1 waiting for a tile');
  });

  it('fills no more tiles than the row shows', async () => {
    const t = setup([live('a', 1), live('b', 2), live('c', 3)], { cap: 2 });
    await t.start(ON_NOW);
    await t.push();
    // The ranking moves: c is on the list now, and a is not.
    await t.push({ games: [live('c', 1), live('b', 2), live('a', 3)] });
    expect(t.on()).toEqual(['a', 'b']);
  });

  it('does nothing until a list is picked', async () => {
    const t = setup([live('a', 1)]);
    await t.push();
    expect(t.asked()).toEqual([]);
    expect(localStorage.getItem('endzone.live.followList')).toBeNull();
  });
});

describe('useFollowList: as games start', () => {
  it.each([
    'college_football',
    'pro_football',
    'college_basketball',
    'basketball',
    'hockey',
    'soccer',
    'baseball',
  ] as const)('%s: a game on an evening list opens when it starts', async (sport) => {
    const t = setup([later('a', 1, { sport })]);
    await t.start(EVENING);
    expect(t.asked()).toEqual([]);
    expect(t.status()).toMatch(/^None on yet · next /);
    await t.push({ games: [live('a', 1, { sport })] });
    expect(t.on()).toEqual(['a']);
    expect(t.toast).toHaveBeenLastCalledWith('A–X started · tile 1');
  });

  it('a game that joins On now opens', async () => {
    const t = setup([live('a', 1), later('b', 2)]);
    await t.start(ON_NOW);
    expect(t.on()).toEqual(['a']);
    await t.push({ games: [live('a', 1), live('b', 2)] });
    expect(t.on()).toEqual(['a', 'b']);
  });

  it('with every tile in use it takes the lowest-ranked list tile it outranks, once', async () => {
    const games = [live('a', 1), live('b', 3), live('c', 4), later('d', 5)];
    const t = setup(games, { most: 4, mine: ['u'] });
    await t.start(ON_NOW);
    await t.push();
    expect(t.on()).toEqual(['u', 'a', 'b', 'c']);
    await t.push({ games: [live('a', 1), live('d', 2), live('b', 3), live('c', 4)] });
    // Open first, then close: the board has room behind the four tiles.
    expect(t.freed()).toEqual([[3, null]]);
    expect(t.on()).toEqual(['u', 'a', 'b', 'd']);
    expect(t.toast).toHaveBeenLastCalledWith('D–X started · in place of C–X');
    // The ranking keeps moving; nothing is closed again.
    await t.push();
    await t.push({ games: [live('c', 1), live('a', 2), live('b', 3), live('d', 4)] });
    expect(t.freed()).toHaveLength(1);
    expect(t.bridge.removeSource).not.toHaveBeenCalled();
  });

  it('on a full board it closes first, and the freed tile is not lost when no stream is found', async () => {
    const seven = ['b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id, i) => live(id, i + 10));
    const t = setup([...seven, later('new', 99)], { mine: ['u'], cap: 7 });
    await t.start(ON_NOW);
    await t.push();
    expect(t.on()).toHaveLength(8);
    t.none.add('new');
    await t.push({ games: [live('new', 1), ...seven.slice(0, 6), seven[6]!] });
    expect(t.toast).toHaveBeenLastCalledWith('NEW–X started · not opened · No stream found', true);
    await t.push();
    await t.push();
    // The game that made way goes back on.
    expect(t.freed()).toHaveLength(1);
    expect(t.on().sort()).toEqual(['b', 'c', 'd', 'e', 'f', 'g', 'h', 'u']);
    expect(loadFollowList()?.opened).toHaveLength(7);
    // The next try, five minutes on, closes nothing.
    await t.push({ now: NOW + RETRY_MS + 1 });
    expect(t.freed()).toHaveLength(1);
  });

  it('looks again for a game that started before its stream was up, and says so once', async () => {
    const t = setup([later('a', 1)]);
    await t.start(EVENING);
    t.none.add('a');
    await t.push({ games: [live('a', 1)] });
    await t.push({ now: NOW + RETRY_MS + 1 });
    expect(t.asked()).toEqual(['a', 'a']);
    expect(t.toast.mock.calls.filter(([x]) => String(x).includes('not opened'))).toHaveLength(1);
    t.none.clear();
    await t.push({ now: NOW + 2 * RETRY_MS + 2 });
    expect(t.on()).toEqual(['a']);
  });

  it('a game whose tile closes after the final makes room for the next one', async () => {
    const t = setup([live('a', 1), live('b', 2), live('c', 3)], { most: 2 });
    await t.start(ON_NOW);
    await t.push();
    expect(t.on()).toEqual(['a', 'b']);
    // The five-minute countdown (ADR-016) runs: the tile is still in use.
    const games = [live('a', 1), live('b', 2, { status: 'final' }), live('c', 3)];
    await t.push({ games });
    expect(t.on()).toEqual(['a', 'b']);
    t.close('b');
    await t.push();
    expect(t.on()).toEqual(['a', 'c']);
    expect(t.freed()).toEqual([]);
  });
});

describe('useFollowList: the user’s changes', () => {
  it('a game the user closes stays closed, and its tile goes to the next one', async () => {
    const t = setup([live('a', 1), live('b', 2), live('c', 3)], { most: 2 });
    await t.start(ON_NOW);
    await t.push();
    t.close('b');
    await t.push();
    expect(t.on()).toEqual(['a', 'c']);
    await t.push();
    t.close('c');
    await t.push();
    await t.push();
    expect(t.on()).toEqual(['a']);
    expect(loadFollowList()?.off).toEqual(['b', 'c']);
  });

  it('a list game the user opened by hand is theirs, open or closed', async () => {
    const t = setup([live('a', 1), live('b', 9), later('c', 2)], { most: 2, mine: ['a', 'b'] });
    await t.start(ON_NOW);
    await t.push({ games: [live('a', 1), live('c', 2), live('b', 9)] });
    expect(t.on()).toEqual(['a', 'b']);
    t.close('b');
    await t.push();
    expect(t.on()).toEqual(['a', 'c']);
    t.close('c');
    await t.push();
    expect(t.on()).toEqual(['a']);
  });

  it('a pinned list game is never closed', async () => {
    const t = setup([live('a', 1), live('b', 8), live('c', 9), later('d', 2)], { most: 3 });
    await t.start(ON_NOW);
    await t.push({ look: { 2: { pinned: true } } });
    await t.push({ games: [live('a', 1), live('d', 2), live('b', 8), live('c', 9)] });
    expect(t.on()).toEqual(['a', 'c', 'd']);
  });

  it('waits for a game the user is opening, then takes what is left', async () => {
    const t = setup([live('a', 1), live('b', 2)], { most: 2 });
    let found: (n: number) => void = () => undefined;
    vi.mocked(t.bridge.watchGame).mockImplementationOnce(
      () => new Promise((r) => (found = (n) => (t.put('mine'), r(n)))),
    );
    const byHand = t.opener.open('mine');
    await t.start(ON_NOW);
    expect(t.asked()).toEqual(['mine']);
    found(0);
    await byHand;
    await t.push();
    expect(t.on()).toEqual(['mine', 'a']);
  });
});

describe('useFollowList: stop and switch', () => {
  it('stopping leaves every tile on, and nothing opens or closes after it', async () => {
    const t = setup([live('a', 1), later('b', 2)]);
    await t.start(ON_NOW);
    await t.push();
    t.stop();
    expect(t.hook.result.current.follow.followed).toBeNull();
    expect(localStorage.getItem('endzone.live.followList')).toBeNull();
    expect(t.toast).toHaveBeenLastCalledWith('Stopped following On now · its games stay on');
    await t.push({ games: [live('a', 1), live('b', 2)] });
    expect(t.on()).toEqual(['a']);
    expect(t.freed()).toEqual([]);
  });

  it('a stream found after stopping is the user’s', async () => {
    const t = setup([live('a', 1)]);
    let found: (n: number) => void = () => undefined;
    vi.mocked(t.bridge.watchGame).mockImplementationOnce(() => new Promise((r) => (found = r)));
    await t.start(ON_NOW);
    t.stop();
    found(0);
    await t.push();
    expect(t.hook.result.current.follow.followed).toBeNull();
    expect(localStorage.getItem('endzone.live.followList')).toBeNull();
  });

  it('switching keeps the old list’s tiles until the new one needs them', async () => {
    const games = [live('a', 1), live('b', 2), live('n1', 3, { sport: 'baseball' })];
    const t = setup(games, { most: 3, mine: ['u'] });
    await t.start({ ...ON_NOW, sport: 'hockey' });
    await t.push();
    expect(t.on()).toEqual(['u', 'a', 'b']);
    await t.start({ ...ON_NOW, sport: 'baseball' });
    expect(t.hook.result.current.follow.followed?.label).toBe('On now · MLB');
    await t.push();
    expect(t.on()).toEqual(['u', 'a', 'n1']);
  });

  it('starting the followed list again changes nothing', async () => {
    const t = setup([live('a', 1)]);
    await t.start(ON_NOW);
    t.close('a');
    await t.push();
    await t.start({ ...ON_NOW });
    expect(t.toast.mock.calls.filter(([x]) => x === 'Following On now')).toHaveLength(1);
  });
});

describe('useFollowList: while a stream is being found for a game that replaces another', () => {
  type Setup = ReturnType<typeof setup>;
  const STOPPED = 'Stopped following On now · its games stay on';
  const others = [live('a', 1), live('b', 3), live('c', 4)];
  const soon = later('e', 9, { startsAt: at(20) });

  /** The next search waits for the returned call, which also brings the next snapshot. */
  function hold(t: Setup) {
    const search = vi.mocked(t.bridge.watchGame).getMockImplementation()!;
    let go: () => void = () => undefined;
    const answer = new Promise<void>((r) => (go = r));
    vi.mocked(t.bridge.watchGame).mockImplementationOnce(async (id) => {
      await answer;
      return search(id);
    });
    return async () => {
      go();
      await t.push();
    };
  }

  /** Four tiles in use of the layout's four. "d" starts, outranks "c", and its search is running. */
  async function four() {
    const t = setup([...others, later('d', 5), soon], { most: 4, mine: ['u'] });
    await t.start(ON_NOW);
    await t.push();
    expect(t.on()).toEqual(['u', 'a', 'b', 'c']);
    const answer = hold(t);
    await t.push({ games: [...others, live('d', 2), soon] });
    expect(t.asked().at(-1)).toBe('d');
    t.onAdded.mockClear();
    return { t, answer };
  }

  /** The same on a full board of eight, where "h" has closed before the search for "new". */
  async function eight() {
    const seven = ['b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id, i) => live(id, i + 10));
    const t = setup([...seven, later('new', 99)], { mine: ['u'], cap: 7 });
    await t.start(ON_NOW);
    await t.push();
    const answer = hold(t);
    await t.push({ games: [live('new', 1), ...seven] });
    expect(t.on()).toEqual(['u', 'b', 'c', 'd', 'e', 'f', 'g']);
    t.onAdded.mockClear();
    return { t, answer };
  }

  it.each([
    ['found', true],
    ['not found', false],
  ])('Stop, stream %s: no tile closes, and nothing goes on screen or is said', async (_, found) => {
    const { t, answer } = await four();
    if (!found) t.none.add('d');
    t.stop();
    await answer();
    await t.push();
    expect(t.freed()).toEqual([]);
    expect(t.on()).toEqual(found ? ['u', 'a', 'b', 'c', 'd'] : ['u', 'a', 'b', 'c']);
    expect(t.onAdded).not.toHaveBeenCalled();
    expect(t.toast).toHaveBeenLastCalledWith(STOPPED);
    expect(loadFollowList()).toBeNull();
  });

  it('Stop, then the same list again: the old game is the user’s now, and stays', async () => {
    const { t, answer } = await four();
    t.stop();
    await t.start(ON_NOW);
    await answer();
    await t.push();
    expect(t.freed()).toEqual([]);
    expect(t.on()).toEqual(['u', 'a', 'b', 'c', 'd']);
    expect(t.onAdded).not.toHaveBeenCalled();
    expect(loadFollowList()?.opened).toEqual([]);
  });

  it.each([
    ['found', true],
    ['not found', false],
  ])('Switch list, stream %s: the first list closes nothing and says nothing', async (_, found) => {
    const { t, answer } = await four();
    if (!found) t.none.add('d');
    await t.start(EVENING);
    await answer();
    await t.push();
    expect(t.freed()).toEqual([]);
    expect(t.onAdded).not.toHaveBeenCalled();
    expect(t.toast).toHaveBeenLastCalledWith('Following This evening');
    expect(loadFollowList()).toMatchObject({
      list: 'evening',
      opened: [],
      left: found ? ['a', 'b', 'c', 'd'] : ['a', 'b', 'c'],
    });
    // The new list still gets its tile, also with one game more on than the layout has tiles.
    await t.push({ games: [...others, live('d', 2), live('e', 9)] });
    await t.push();
    expect(t.on().sort()).toEqual(found ? ['a', 'd', 'e', 'u'] : ['a', 'b', 'e', 'u']);
    expect(t.onAdded).toHaveBeenLastCalledWith('e', expect.any(Number));
  });

  it('a game the user pins meanwhile stays, and so does one put on the old tile', async () => {
    const pinned = await four();
    await pinned.t.push({ look: { 3: { pinned: true } } });
    await pinned.answer();
    expect(pinned.t.freed()).toEqual([]);
    expect(pinned.t.toast).toHaveBeenLastCalledWith('D–X started · tile 5');
    pinned.t.hook.unmount();
    localStorage.clear();

    const refilled = await four();
    refilled.t.close('c');
    refilled.t.put('mine');
    await refilled.t.push();
    await refilled.answer();
    expect(refilled.t.freed()).toEqual([]);
    expect(refilled.t.on()).toEqual(['u', 'a', 'b', 'mine', 'd']);
  });

  it('a full board, Stop, no stream: the game that closed goes back on, and is the user’s', async () => {
    const { t, answer } = await eight();
    t.none.add('new');
    t.stop();
    await answer();
    await t.push();
    expect(t.on()).toEqual(['u', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    expect(t.freed()).toHaveLength(1);
    expect(t.onAdded.mock.calls).toEqual([['h', 7]]);
    expect(t.toast).toHaveBeenLastCalledWith(STOPPED);
    expect(loadFollowList()).toBeNull();
    // Nothing of it is left for the next list: every game that is on is the user's.
    await t.start(ON_NOW);
    await t.push();
    expect(t.freed()).toHaveLength(1);
    expect(loadFollowList()).toMatchObject({ opened: [], left: [] });
  });

  it('a full board, Stop, stream found: it keeps the tile, and nothing else changes', async () => {
    const { t, answer } = await eight();
    t.stop();
    await answer();
    expect(t.on()).toEqual(['u', 'b', 'c', 'd', 'e', 'f', 'g', 'new']);
    expect(t.freed()).toHaveLength(1);
    expect(t.onAdded).not.toHaveBeenCalled();
    expect(t.toast).toHaveBeenLastCalledWith(STOPPED);
  });

  it('a full board, Stop before the tile has closed: nothing is looked for', async () => {
    const seven = ['b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id, i) => live(id, i + 10));
    const t = setup([...seven, later('new', 99)], { mine: ['u'], cap: 7 });
    await t.start(ON_NOW);
    await t.push();
    const close = vi.mocked(t.bridge.assignSource).getMockImplementation()!;
    let go: () => void = () => undefined;
    vi.mocked(t.bridge.assignSource).mockImplementationOnce(async (...args) => {
      await new Promise<void>((r) => (go = r));
      return close(...args);
    });
    await t.push({ games: [live('new', 1), ...seven] });
    t.stop();
    go();
    await t.push();
    expect(t.asked()).not.toContain('new');
    expect(t.on()).toEqual(['u', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  });

  it('a full board, no stream: a game of the list before stays one, and closes once at most', async () => {
    const seven = ['b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id, i) => live(id, i + 10));
    const t = setup([...seven, live('n', 1, { sport: 'baseball' })], { mine: ['u'], cap: 7 });
    await t.start({ ...ON_NOW, sport: 'hockey' });
    await t.push();
    expect(t.on()).toHaveLength(8);
    t.none.add('n');
    await t.start({ ...ON_NOW, sport: 'baseball' });
    await t.push();
    expect(t.on()).toHaveLength(8);
    expect(t.freed()).toHaveLength(1);
    expect(loadFollowList()?.opened).toEqual([]);
    expect(loadFollowList()?.left).toHaveLength(7);
    await t.push({ now: NOW + RETRY_MS + 1 });
    expect(t.freed()).toHaveLength(1);
  });
});

describe('useFollowList: across a reload', () => {
  it('goes on with the saved list: a missing game is opened again, one closed by the user is not', async () => {
    const t = setup([live('a', 1), live('b', 2), live('c', 3)]);
    await t.start(ON_NOW);
    await t.push();
    t.close('c');
    await t.push();
    t.hook.unmount();
    const again = setup([live('a', 1), live('b', 2), live('c', 3)], { mine: ['a'] });
    await again.push();
    expect(again.on()).toEqual(['a', 'b']);
    expect(again.hook.result.current.follow.followed?.label).toBe('On now');
  });

  it('keeps an evening list’s started games while the boards load', async () => {
    const t = setup([later('a', 1)]);
    await t.start(EVENING);
    await t.push({ games: [live('a', 1)] });
    t.hook.unmount();
    const again = setup([]);
    await again.push();
    expect(again.status()).toBe('No games left on this list');
    await again.push({ games: [live('a', 1)] });
    expect(again.on()).toEqual(['a']);
  });

  it('ends at 06:00, with the tiles left on', async () => {
    const t = setup([live('a', 1)]);
    await t.start(ON_NOW);
    await t.push({ now: at(5, 59, 24) });
    expect(t.hook.result.current.follow.followed).not.toBeNull();
    await t.push({ now: at(6, 0, 24), games: [live('a', 1), live('b', 2)] });
    expect(t.hook.result.current.follow.followed).toBeNull();
    expect(t.toast).toHaveBeenLastCalledWith('Stopped following On now · a new day’s lists have started');
    expect(t.on()).toEqual(['a']);
  });
});

describe('useFollowList: when things go wrong', () => {
  it('a game with no stream is passed over, and tried again later', async () => {
    const t = setup([live('a', 1), live('b', 2)]);
    t.none.add('a');
    await t.start(ON_NOW);
    await t.push();
    expect(t.on()).toEqual(['b']);
    expect(t.status()).toBe('1 of 2 games on · no stream for 1');
    // No message for each one: the bar says it.
    expect(t.toast.mock.calls).toEqual([['Following On now']]);
    await t.push({ now: NOW + RETRY_MS });
    expect(t.asked()).toEqual(['a', 'b']);
    t.none.clear();
    await t.push({ now: NOW + RETRY_MS + 1 });
    await t.push({ now: NOW + RETRY_MS + 2 });
    expect(t.on()).toEqual(['b', 'a']);
    expect(t.status()).toBe('2 games on');
  });

  it('a stream another game took over is not opened again and again', async () => {
    vi.useFakeTimers({ now: NOW });
    const t = setup([live('a', 1), live('b', 2)]);
    vi.mocked(t.bridge.watchGame).mockResolvedValue(0);
    await t.start(ON_NOW);
    expect(t.asked()).toEqual(['a', 'b']);
    t.put('b');
    await t.push();
    vi.advanceTimersByTime(11_000);
    await t.push({ now: NOW + 11_000 });
    await t.push({ now: NOW + 12_000 });
    expect(t.asked()).toEqual(['a', 'b']);
    expect(t.status()).toBe('1 of 2 games on · no stream for 1');
  });

  it('does not search while offline, and goes on once the feed is back', async () => {
    const offline = {
      kind: 'offline' as const,
      severity: 'error' as const,
      title: '',
      message: '',
      retryInMs: null,
      dataAgeMs: null,
      actions: [],
    };
    const t = setup([live('a', 1)], { over: { dataStatus: offline } });
    await t.start(ON_NOW);
    await t.push();
    expect(t.asked()).toEqual([]);
    await t.push({ dataStatus: null });
    expect(t.on()).toEqual(['a']);
  });

  it('a list that empties keeps following, and opens the next game', async () => {
    const t = setup([live('a', 1)]);
    await t.start(ON_NOW);
    await t.push();
    t.close('a');
    await t.push({ games: [live('a', 1, { status: 'final' })] });
    expect(t.status()).toBe('None on right now · new games open as they start');
    await t.push({ games: [live('b', 1)] });
    expect(t.on()).toEqual(['b']);
  });
});

describe('useFollowList beside Add at game start (ez-020)', () => {
  it('a marked game gets a list tile when every tile is in use', async () => {
    saveAddAtStart(['mark']);
    const others = [live('a', 1), live('b', 2), live('c', 3)];
    const t = setup([...others, later('mark', 9)], { most: 3 });
    await t.start(ON_NOW);
    await t.push();
    expect(t.on()).toEqual(['a', 'b', 'c']);
    await t.push({ games: [...others, live('mark', 9)] });
    await t.push();
    await t.push();
    expect(t.on()).toEqual(['a', 'b', 'mark']);
    expect(t.toast).toHaveBeenLastCalledWith('MARK–X added · tile 3');
    expect(t.toast).not.toHaveBeenCalledWith(expect.stringContaining('every tile is busy'));
    // It is the user's: a better game that starts does not take it.
    expect(loadFollowList()?.opened).toEqual(['a', 'b']);
  });

  it('is told every tile is busy when none is the list’s', async () => {
    saveAddAtStart(['mark']);
    const t = setup([later('mark', 9)], { most: 1, mine: ['u'] });
    await t.start(ON_NOW);
    await t.push({ games: [live('mark', 9)] });
    expect(t.toast).toHaveBeenLastCalledWith('MARK–X started · every tile is busy', true);
    expect(t.on()).toEqual(['u']);
  });
});
