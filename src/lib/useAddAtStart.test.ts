import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { game, mockBridge, snapshot, tile } from '../test/fixtures';
import type { DataStatus, GameView, Sport, UiSnapshot } from '../types';
import { freeTiles } from './addAtStart';
import { gameOpener } from './gameOpener';
import { loadAddAtStart, saveAddAtStart } from './livePrefs';
import { GONE_AFTER_MS, useAddAtStart } from './useAddAtStart';

const config = vi.hoisted(() => ({ autoAdd: true }));
vi.mock('./liveConfig', async () => {
  const actual = await vi.importActual<typeof import('./liveConfig')>('./liveConfig');
  return {
    ...actual,
    get WATCH_LATER_AUTO_ADD() {
      return config.autoAdd;
    },
  };
});

const KEY = 'endzone.live.addAtStart';
const NOW = 1_800_000_000_000;

const later = (id: string, over: Partial<GameView> = {}) =>
  game(id, { status: 'scheduled', period: 0, startsAt: NOW + 60_000, ...over });
const live = (id: string, over: Partial<GameView> = {}) => game(id, { startsAt: NOW, ...over });

function snap(games: GameView[], over: Partial<UiSnapshot> = {}): UiSnapshot {
  return { ...snapshot(), mode: 'live', now: NOW, games, tiles: [], ...over };
}

/** The hook with a board of `most` tiles. `push` sends the next snapshot. */
function start(first: UiSnapshot | null, most = 8) {
  const bridge = mockBridge();
  let next = 0;
  vi.mocked(bridge.watchGame).mockImplementation(async () => next++);
  const toast = vi.fn();
  const onAdded = vi.fn();
  const opener = gameOpener(bridge);
  const view = renderHook(
    ({ s }: { s: UiSnapshot | null }) =>
      useAddAtStart({
        snap: s,
        opener,
        free: (x, placed) => freeTiles(x.tiles, placed, most),
        toast,
        onAdded,
      }),
    { initialProps: { s: first } },
  );
  const push = async (s: UiSnapshot) => {
    view.rerender({ s });
    await act(async () => undefined);
  };
  const mark = (g: GameView) => act(() => view.result.current.option(g, false)?.toggle());
  return { bridge, opener, toast, onAdded, view, push, mark };
}

beforeEach(() => {
  config.autoAdd = true;
  localStorage.removeItem(KEY);
});

describe('useAddAtStart: the choice', () => {
  it('marks, saves and unmarks a scheduled game', () => {
    const g = later('g');
    const { view, mark } = start(snap([g]));
    expect(view.result.current.option(g, false)?.on).toBe(false);
    mark(g);
    expect(view.result.current.option(g, false)?.on).toBe(true);
    expect(JSON.parse(localStorage.getItem(KEY) ?? '')).toEqual(['g']);
    mark(g);
    expect(view.result.current.option(g, false)?.on).toBe(false);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('is not offered on a live, delayed, final or open game', () => {
    const { view } = start(snap([]));
    const { option } = view.result.current;
    expect(option(live('g'), false)).toBeNull();
    expect(option(later('g', { status: 'delayed' }), false)).toBeNull();
    expect(option(later('g', { status: 'final' }), false)).toBeNull();
    expect(option(later('g'), true)).toBeNull();
  });

  it('stays on a chosen game whose start is delayed, so it can be undone', () => {
    const g = later('g');
    const { view, mark } = start(snap([g]));
    mark(g);
    expect(view.result.current.option({ ...g, status: 'delayed' }, false)?.on).toBe(true);
  });

  it('with the flag off nothing is offered and a saved choice is not acted on', async () => {
    config.autoAdd = false;
    saveAddAtStart(['g']);
    const { view, bridge, push } = start(snap([later('g')]));
    expect(view.result.current.option(later('g'), false)).toBeNull();
    await push(snap([live('g')]));
    expect(bridge.watchGame).not.toHaveBeenCalled();
  });

  it('starts empty when the saved value is missing or unreadable', () => {
    for (const bad of [null, '{oops', '{"g":1}', '"g"', 'null', '[1,null,{}]']) {
      if (bad == null) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, bad);
      expect(loadAddAtStart()).toEqual([]);
    }
    localStorage.setItem(KEY, '["g",7,"g","","h"]');
    expect(loadAddAtStart()).toEqual(['g', 'h']);
  });

  it('works for the session when storage refuses to save', async () => {
    const g = later('g');
    const { bridge, push, mark } = start(snap([g]));
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    try {
      mark(g);
    } finally {
      refuse.mockRestore();
    }
    await push(snap([live('g')]));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
  });
});

describe('useAddAtStart: the start', () => {
  it.each<Sport>([
    'college_football',
    'pro_football',
    'college_basketball',
    'basketball',
    'hockey',
    'soccer',
    'baseball',
  ])('%s: added once when play begins, then forgotten', async (sport) => {
    const g = later('g', { sport });
    const { bridge, toast, onAdded, push, mark } = start(snap([g]));
    mark(g);
    await push(snap([g], { now: NOW + 1_000 }));
    expect(bridge.watchGame).not.toHaveBeenCalled();
    const on = live('g', { sport, period: 1 });
    await push(snap([on]));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('g');
    expect(bridge.command).toHaveBeenCalledExactlyOnceWith({ type: 'map_tile', tile: 0, game_id: 'g' });
    expect(toast).toHaveBeenCalledExactlyOnceWith('CWT–IWS added · tile 1');
    expect(onAdded).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'g' }), 0);
    expect(localStorage.getItem(KEY)).toBeNull();
    // Later snapshots, and the user taking the tile off again, do not bring it back.
    await push(snap([on], { tiles: [tile(0, 'g')] }));
    await push(snap([on], { tiles: [] }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
  });

  it('is added when its start time passes while the feed still says scheduled', async () => {
    const g = later('g');
    const { bridge, push, mark } = start(snap([g]));
    mark(g);
    await push(snap([g], { now: NOW + 59_000 }));
    expect(bridge.watchGame).not.toHaveBeenCalled();
    await push(snap([g], { now: NOW + 60_000 }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
  });

  it('a start the feed moved later is waited for', async () => {
    const g = later('g');
    const { bridge, push, mark } = start(snap([g]));
    mark(g);
    const moved = later('g', { startsAt: NOW + 3_600_000 });
    await push(snap([moved], { now: NOW + 120_000 }));
    expect(bridge.watchGame).not.toHaveBeenCalled();
    await push(snap([moved], { now: NOW + 3_600_000 }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
  });

  it('a rain delay before the first pitch is waited out', async () => {
    const g = later('g', { sport: 'baseball' });
    const { bridge, push, mark } = start(snap([g]));
    mark(g);
    await push(snap([{ ...g, status: 'delayed' }], { now: NOW + 600_000 }));
    expect(bridge.watchGame).not.toHaveBeenCalled();
    expect(loadAddAtStart()).toEqual(['g']);
    await push(snap([live('g', { sport: 'baseball', period: 1 })], { now: NOW + 700_000 }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
  });

  it.each(['final', 'postponed'] as const)('scheduled straight to %s: dropped, not added', async (status) => {
    const g = later('g');
    const { bridge, toast, push, mark } = start(snap([g]));
    mark(g);
    await push(snap([{ ...g, status }]));
    expect(bridge.watchGame).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('a relaunch adds a game that is now live, and forgets one that is now final', async () => {
    saveAddAtStart(['on', 'over']);
    const { bridge, push } = start(null);
    await push(snap([live('on'), live('over', { status: 'final' })]));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('on');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('a game already on a tile is left alone and its choice is cleared', async () => {
    const g = later('g');
    const { bridge, toast, push, mark } = start(snap([g]));
    mark(g);
    await push(snap([live('g')], { tiles: [tile(2, 'g')] }));
    expect(bridge.watchGame).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

describe('useAddAtStart: games that leave the slate', () => {
  const at = (ms: number, over: Partial<UiSnapshot> = {}) => snap([], { now: NOW + ms, ...over });

  it('waits while boards load after a launch, then adds the game', async () => {
    saveAddAtStart(['g']);
    const { bridge, push } = start(at(0));
    await push(at(30_000));
    expect(loadAddAtStart()).toEqual(['g']);
    await push(snap([live('g')], { now: NOW + 31_000 }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
  });

  it('forgets a game the feed has not listed for ten minutes, and one its board dropped', async () => {
    saveAddAtStart(['g', 'h']);
    const h = later('h', { startsAt: null });
    const { bridge, push } = start(snap([h]));
    await push(snap([h], { now: NOW + GONE_AFTER_MS }));
    expect(loadAddAtStart()).toEqual(expect.arrayContaining(['g']));
    await push(snap([{ ...h, offBoard: true }], { now: NOW + GONE_AFTER_MS + 1 }));
    expect(loadAddAtStart()).toEqual([]);
    expect(bridge.watchGame).not.toHaveBeenCalled();
  });

  it('keeps it while the feed is down or the demo is on', async () => {
    saveAddAtStart(['g']);
    const down = { kind: 'offline' } as DataStatus;
    const { push } = start(at(0));
    await push(at(GONE_AFTER_MS + 1, { dataStatus: down }));
    await push(at(2 * GONE_AFTER_MS, { mode: 'demo' }));
    // The ten minutes start again once the feed answers.
    await push(at(3 * GONE_AFTER_MS));
    await push(at(3 * GONE_AFTER_MS + 1_000));
    expect(loadAddAtStart()).toEqual(['g']);
  });
});

describe('useAddAtStart: tiles', () => {
  it('every tile busy: one message for all of them, no search, and no second try', async () => {
    const games = [later('a'), later('b')];
    const { bridge, toast, view, push, mark } = start(snap(games), 1);
    games.forEach(mark);
    const full = { tiles: [tile(0, 'x')] };
    await push(snap([live('a'), live('b')], full));
    expect(bridge.watchGame).not.toHaveBeenCalled();
    expect(bridge.command).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledExactlyOnceWith('CWT–IWS and 1 more started · every tile is busy', true);
    expect(view.result.current.note('a')).toBe('CWT–IWS started · every tile is busy');
    await push(snap([live('a'), live('b')], { tiles: [] }));
    expect(bridge.watchGame).not.toHaveBeenCalled();
  });

  it('one free tile and two starts: the higher-ranked game gets it', async () => {
    const games = [later('low'), later('top')];
    const { bridge, toast, push, mark } = start(snap(games), 2);
    games.forEach(mark);
    await push(snap([live('low', { topRank: 9 }), live('top', { topRank: 1 })], { tiles: [tile(5, 'x')] }));
    // The snapshot has not shown the new tile yet; it still counts as taken.
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('top');
    expect(toast.mock.calls.map((c) => c[0])).toEqual([
      'CWT–IWS added · tile 1',
      'CWT–IWS started · every tile is busy',
    ]);
  });

  it('waits when the free tiles are not known yet', async () => {
    const bridge = mockBridge();
    saveAddAtStart(['g']);
    const opener = gameOpener(bridge);
    const view = renderHook(
      ({ room }: { room: number | null }) =>
        useAddAtStart({ snap: snap([live('g')]), opener, free: () => room, toast: vi.fn() }),
      { initialProps: { room: null as number | null } },
    );
    await act(async () => undefined);
    expect(bridge.watchGame).not.toHaveBeenCalled();
    expect(loadAddAtStart()).toEqual(['g']);
    view.rerender({ room: 1 });
    await waitFor(() => expect(bridge.watchGame).toHaveBeenCalledTimes(1));
  });
});

describe('useAddAtStart: streams and races', () => {
  it('no stream in play: one error message, no retry, and the reason stays on the game', async () => {
    const g = later('g');
    const { bridge, toast, view, push, mark } = start(snap([g]));
    vi.mocked(bridge.watchGame).mockRejectedValue(new Error('No stream in your sources for this game'));
    mark(g);
    for (let i = 0; i < 4; i++) await push(snap([live('g')], { now: NOW + i }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
    const text = 'CWT–IWS not added · No stream in your sources for this game';
    expect(toast).toHaveBeenCalledExactlyOnceWith(text, true);
    expect(view.result.current.note('g')).toBe(text);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('no stream at the start time: one more try when play begins, never a third', async () => {
    const g = later('g');
    const { bridge, toast, push, mark } = start(snap([g]));
    vi.mocked(bridge.watchGame).mockRejectedValue(new Error('No stream'));
    mark(g);
    for (let i = 0; i < 5; i++) await push(snap([g], { now: NOW + 60_000 + i }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenLastCalledWith(
      'CWT–IWS not added · No stream · one more try when play begins',
      true,
    );
    for (let i = 0; i < 5; i++) await push(snap([live('g')], { now: NOW + 70_000 + i }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(2);
    expect(toast).toHaveBeenLastCalledWith('CWT–IWS not added · No stream', true);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('a refused tile mapping is reported like a missing stream', async () => {
    const g = later('g');
    const { bridge, toast, onAdded, push, mark } = start(snap([g]));
    vi.mocked(bridge.command).mockResolvedValue({ ok: false, message: null });
    mark(g);
    await push(snap([live('g')]));
    expect(toast).toHaveBeenCalledExactlyOnceWith('CWT–IWS not added · Could not open CWT–IWS', true);
    expect(onAdded).not.toHaveBeenCalled();
  });

  it('snapshots during the search do not start another', async () => {
    const g = later('g');
    const { bridge, toast, push, mark } = start(snap([g]));
    let found: (tile: number) => void = () => undefined;
    vi.mocked(bridge.watchGame).mockImplementation(() => new Promise((r) => (found = r)));
    mark(g);
    for (let i = 0; i < 5; i++) await push(snap([live('g')], { now: NOW + i }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
    // Saved until it lands, so closing the app now does not lose the choice.
    expect(loadAddAtStart()).toEqual(['g']);
    await act(async () => found(4));
    expect(toast).toHaveBeenCalledExactlyOnceWith('CWT–IWS added · tile 5');
    await push(snap([live('g')], { now: NOW + 9 }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
  });

  it('waits for a Watch already looking for the game, then leaves its tile alone', async () => {
    const g = later('g');
    const { bridge, opener, toast, push, mark } = start(snap([g]));
    let found: (tile: number) => void = () => undefined;
    vi.mocked(bridge.watchGame).mockImplementation(() => new Promise((r) => (found = r)));
    mark(g);
    const manual = opener.open('g');
    await push(snap([live('g')]));
    await act(async () => {
      found(0);
      await manual;
    });
    await push(snap([live('g')], { tiles: [tile(0, 'g')] }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
    expect(toast).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('when that Watch finds nothing, the game still gets its own try', async () => {
    const g = later('g');
    const { bridge, opener, push, mark } = start(snap([g]));
    let lose: (e: Error) => void = () => undefined;
    vi.mocked(bridge.watchGame).mockImplementationOnce(() => new Promise((_, no) => (lose = no)));
    mark(g);
    const manual = opener.open('g').catch(() => undefined);
    await push(snap([live('g')]));
    await act(async () => {
      lose(new Error('No stream'));
      await manual;
    });
    await push(snap([live('g')], { now: NOW + 1 }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(2);
  });
});
