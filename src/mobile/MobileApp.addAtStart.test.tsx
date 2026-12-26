import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bridge } from '../bridge';
import { NoNativeMedia } from '../bridge/mobileNative';
import { game, mockBridge, slotsView, snapshot, tile } from '../test/fixtures';
import type { Command, GameView, SlotsView, Sport, TileView, UiSnapshot } from '../types';
import { freeScreens } from './lib/tileSlots';
import { PREFS_KEY } from './lib/prefs';
import { MobileApp } from './MobileApp';

const config = vi.hoisted(() => ({ autoAdd: true }));
vi.mock('../lib/liveConfig', async () => {
  const actual = await vi.importActual<typeof import('../lib/liveConfig')>('../lib/liveConfig');
  return {
    ...actual,
    get WATCH_LATER_AUTO_ADD() {
      return config.autoAdd;
    },
  };
});

const KEY = 'endzone.live.addAtStart';
const T0 = Date.now();
const BUSY = 'NFK–SFK started · every tile is busy';

const next = (over: Partial<GameView> = {}): GameView =>
  game('next', {
    away: { id: 'nfk', abbr: 'NFK', name: 'North Fork', color: '#2b6cb0', rank: null },
    home: { id: 'sfk', abbr: 'SFK', name: 'South Fork', color: '#b02b4f', rank: null },
    status: 'scheduled',
    period: 0,
    clockLabel: 'PRE',
    situationLabel: '',
    redZone: false,
    startsAt: T0 + 60_000,
    ...over,
  });
const started = (over: Partial<GameView> = {}) => next({ status: 'in_progress', period: 1, ...over });

/**
 * `streams` games on tiles, the first `shown` of them on screen, beside the next game.
 * `slots`: over the core's view of the phone's screens; null before the core sends one.
 */
function board(
  g: GameView,
  { streams = 2, shown = streams, slots = {}, at = 0 } = {} as {
    streams?: number;
    shown?: number;
    slots?: Partial<SlotsView> | null;
    at?: number;
  },
): UiSnapshot {
  const on = Array.from({ length: streams }, (_, i) => game(`on${i}`, { startsAt: T0 - 60_000 }));
  const scores = on.map((_, i) => 90 - i * 10);
  return {
    ...snapshot(),
    mode: 'live',
    now: T0 + at,
    // First, so the cap on a group of cards never hides it.
    games: [g, ...on],
    tiles: on.map((x, i) => tile(i, x.id, { featured: i === 0, audible: i === 0 })),
    featured: 0,
    audioTile: 0,
    scores: [],
    slots: slots && slotsView(scores, scores.map((_, i) => i).slice(0, shown), slots),
  };
}

/** The board once the core has the found stream on tile `index`, on screen or waiting. */
function withStream(s: UiSnapshot, index: number, onScreen: boolean, over: Partial<TileView> = {}) {
  const slots = s.slots!;
  return {
    ...s,
    tiles: [...s.tiles, tile(index, 'next', over)],
    slots: {
      ...slots,
      order: onScreen ? [...slots.order, index] : slots.order,
      candidates: [
        ...slots.candidates,
        { tile: index, score: 5, phase: 'live' as const, since: 0, keptFinal: false },
      ],
    },
  };
}

async function setup(first: UiSnapshot) {
  const bridge = mockBridge(first);
  let send: (s: UiSnapshot) => void = () => undefined;
  (bridge as { subscribe: Bridge['subscribe'] }).subscribe = vi.fn((cb: (s: UiSnapshot) => void) => {
    send = cb;
    cb(first);
    return () => undefined;
  });
  vi.mocked(bridge.watchGame).mockResolvedValue(first.tiles.length);
  const user = userEvent.setup();
  render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
  await screen.findByRole('navigation', { name: 'Main' });
  await user.click(screen.getByRole('button', { name: 'All games' }));
  const push = async (s: UiSnapshot) => {
    act(() => send(s));
    await act(async () => undefined);
  };
  return { bridge, user, push };
}

/** Everything sent to the engine except the phone's own `set_slots`. */
const commands = (bridge: Bridge): Command[] =>
  vi
    .mocked(bridge.command)
    .mock.calls.map((c) => c[0])
    .filter((c) => c.type !== 'set_slots');
const MAPPED = { type: 'map_tile', tile: 2, game_id: 'next' };

const allGames = () => screen.getByRole('region', { name: 'All games' });
const openSheet = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(within(allGames()).getByRole('button', { name: /Details for NFK–SFK/ }));
  return screen.getByRole('dialog', { name: 'North Fork at South Fork' });
};
/** The board, still at the list it was at. */
const onBoard = () => screen.queryByRole('heading', { level: 1, name: 'All games' }) != null;

beforeEach(() => {
  config.autoAdd = true;
  for (const key of [KEY, PREFS_KEY, 'endzone.live.view']) localStorage.removeItem(key);
});

describe('Add at game start on the phone', () => {
  it.each<Sport>([
    'college_football',
    'pro_football',
    'college_basketball',
    'basketball',
    'hockey',
    'soccer',
    'baseball',
  ])('%s: chosen in the game sheet, added to a free screen without leaving the list', async (sport) => {
    const { bridge, user, push } = await setup(board(next({ sport })));
    const sheet = await openSheet(user);
    const option = within(sheet).getByRole('button', { name: 'Add at game start' });
    expect(option).toHaveAttribute('aria-pressed', 'false');
    await user.click(option);
    expect(option).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{Escape}');
    expect(within(allGames()).getByText('Adds at start')).toBeInTheDocument();

    const on = board(started({ sport }));
    await push(on);
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('next');
    // The core puts it on the free screen by itself: nothing more to send.
    await push(withStream(on, 2, true));
    await push({ ...withStream(on, 2, true), now: T0 + 1_000 });
    expect(commands(bridge)).toEqual([MAPPED]);
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
    expect(onBoard()).toBe(true);
    // Done as asked: it is read out, and shows by being there (ez-040).
    expect(screen.getByText('NFK–SFK added · tile 3')).toHaveClass('sr-only');
    expect(document.querySelector('.m-toast')).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(within(allGames()).queryByText('Adds at start')).toBeNull();
  });

  it('is undone from the sheet; the row shows the choice', async () => {
    localStorage.setItem(KEY, '["next"]');
    localStorage.setItem('endzone.live.view', JSON.stringify({ density: 'rows' }));
    const { bridge, user, push } = await setup(board(next()));
    expect(within(allGames()).getByText('Adds at start')).toBeInTheDocument();
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'Add at game start' }));
    await user.keyboard('{Escape}');
    expect(within(allGames()).queryByText('Adds at start')).toBeNull();
    await push(board(started()));
    expect(bridge.watchGame).not.toHaveBeenCalled();
  });

  it('is not offered with the flag off, or once the game is on', async () => {
    const { user, push } = await setup(board(next()));
    const sheet = await openSheet(user);
    await push(board(started()));
    expect(within(sheet).queryByRole('button', { name: 'Add at game start' })).toBeNull();
    config.autoAdd = false;
    await push(board(next()));
    expect(within(sheet).queryByRole('button', { name: 'Add at game start' })).toBeNull();
  });

  it.each([
    ['four screens in use', { streams: 4 }],
    ['one screen on mobile data or Single game', { streams: 1, slots: { capacity: 1 } }],
    ['games already waiting off screen', { streams: 6, shown: 4 }],
  ])('%s: a message, no search and no replacement', async (_, on) => {
    localStorage.setItem(KEY, '["next"]');
    const { bridge, user, push } = await setup(board(next(), on));
    await push(board(started(), on));
    expect(bridge.watchGame).not.toHaveBeenCalled();
    expect(commands(bridge)).toEqual([]);
    expect(screen.getByText(BUSY).closest('.m-toast')).toHaveClass('error');
    expect(onBoard()).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(within(await openSheet(user)).getByText(BUSY)).toBeInTheDocument();
  });

  it('waits for the core’s screens after a launch, then adds the live game', async () => {
    localStorage.setItem(KEY, '["next"]');
    const { bridge, push } = await setup(board(started(), { slots: null }));
    await push(board(started(), { slots: null, at: 1_000 }));
    expect(bridge.watchGame).not.toHaveBeenCalled();
    await push(board(started(), { at: 2_000 }));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('next');
  });

  it('asks for the free screen when the core leaves the stream waiting', async () => {
    localStorage.setItem(KEY, '["next"]');
    const { bridge, push } = await setup(board(next()));
    const on = board(started());
    await push(on);
    await push(withStream(on, 2, false));
    expect(commands(bridge)).toEqual([MAPPED, { type: 'add_slot', tile: 2 }]);
  });

  it('never takes a busy screen when the last free one went during the search', async () => {
    localStorage.setItem(KEY, '["next"]');
    const { bridge, push } = await setup(board(next()));
    await push(board(started()));
    // Two other games came on meanwhile. `add_slot` would now replace the weakest one.
    const full = board(started(), { streams: 5, shown: 4 });
    full.tiles = full.tiles.filter((t) => t.index !== 2);
    full.slots!.candidates = full.slots!.candidates.filter((c) => c.tile !== 2);
    full.slots!.order = [0, 1, 3, 4];
    await push(withStream(full, 2, false));
    expect(commands(bridge)).toEqual([MAPPED]);
  });

  it('Find on the same game during the search shares it and puts the game on screen once', async () => {
    localStorage.setItem(KEY, '["next"]');
    const { bridge, user, push } = await setup(board(next()));
    let found: (tile: number) => void = () => undefined;
    vi.mocked(bridge.watchGame).mockImplementation(() => new Promise((r) => (found = r)));
    const on = board(started());
    await push(on);
    await user.click(within(allGames()).getByRole('button', { name: 'More for NFK–SFK' }));
    await user.click(screen.getByRole('button', { name: /^Add to Multiview/ }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
    await act(async () => found(2));
    await push(withStream(on, 2, false));
    expect(commands(bridge)).toEqual([MAPPED, { type: 'add_slot', tile: 2 }]);
  });

  it('Watch on the same game during the search shares it, and plays it once (ez-033)', async () => {
    localStorage.setItem(KEY, '["next"]');
    const { bridge, user, push } = await setup(board(next()));
    let found: (tile: number) => void = () => undefined;
    vi.mocked(bridge.watchGame).mockImplementation(() => new Promise((r) => (found = r)));
    const on = board(started());
    await push(on);
    await user.click(within(allGames()).getByRole('button', { name: 'Watch NFK–SFK, auto-find a stream' }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
    await act(async () => found(2));
    await push(withStream(on, 2, false));
    // `feature` puts it on screen and makes it the program. Nothing asks for the screen twice.
    expect(commands(bridge)).toEqual([MAPPED, { type: 'feature', tile: 2 }]);
    await push({ ...withStream(on, 2, true, { featured: true }), featured: 2 });
    expect(document.querySelector('.m-tile.r-main')).toHaveAttribute('data-tile', '2');
  });

  it('no stream: one error message and no retry', async () => {
    localStorage.setItem(KEY, '["next"]');
    const { bridge, push } = await setup(board(next()));
    vi.mocked(bridge.watchGame).mockRejectedValue(new Error('No stream in your sources for this game'));
    for (let at = 0; at < 3; at++) await push(board(started(), { at }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText('NFK–SFK not added · No stream in your sources for this game'),
    ).toBeInTheDocument();
    expect(commands(bridge)).toEqual([]);
  });

  it('Add to Multiview still puts a game on screen when all are busy, as before', async () => {
    const { bridge, user, push } = await setup(board(started(), { streams: 4 }));
    await user.click(within(allGames()).getByRole('button', { name: 'More for NFK–SFK' }));
    await user.click(screen.getByRole('button', { name: /^Add to Multiview/ }));
    await push(withStream(board(started(), { streams: 4 }), 4, false));
    expect(commands(bridge)).toEqual([
      { type: 'map_tile', tile: 4, game_id: 'next' },
      { type: 'add_slot', tile: 4 },
    ]);
  });
});

describe('freeScreens', () => {
  const none = new Set<number>();
  const tiles = (n: number) => Array.from({ length: n }, (_, i) => tile(i, `g${i}`));

  it('counts empty screens, and tiles just filled as taken until they are on screen', () => {
    expect(freeScreens(slotsView([9, 8], [0, 1]), tiles(2), none)).toBe(2);
    expect(freeScreens(slotsView([9, 8], [0, 1]), tiles(2), new Set([2]))).toBe(1);
    expect(freeScreens(slotsView([9, 8, 7], [0, 1, 2]), tiles(3), new Set([2]))).toBe(1);
    expect(freeScreens(slotsView([9, 8], [0, 1], { capacity: 2 }), tiles(2), none)).toBe(0);
  });

  it('needs a free tile on the board too, and is unknown without the core’s screens', () => {
    expect(freeScreens(slotsView([9, 8], [0, 1]), tiles(8), none)).toBe(0);
    expect(freeScreens(null, tiles(2), none)).toBeNull();
  });
});
