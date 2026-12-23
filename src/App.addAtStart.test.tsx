import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Bridge } from './bridge';
import { game, mockBridge, snapshot, tile } from './test/fixtures';
import type { GameView, Sport, UiSnapshot } from './types';

const config = vi.hoisted(() => ({ autoAdd: true }));
vi.mock('./lib/liveConfig', async () => {
  const actual = await vi.importActual<typeof import('./lib/liveConfig')>('./lib/liveConfig');
  return {
    ...actual,
    get WATCH_LATER_AUTO_ADD() {
      return config.autoAdd;
    },
  };
});

const KEY = 'endzone.live.addAtStart';
const NAME = 'North Fork at South Fork';
const T0 = Date.now();

const next = (over: Partial<GameView> = {}): GameView =>
  game('next', {
    away: { id: 'nfk', abbr: 'NFK', name: 'North Fork', color: '#2b6cb0', rank: null },
    home: { id: 'sfk', abbr: 'SFK', name: 'South Fork', color: '#b02b4f', rank: null },
    status: 'scheduled',
    period: 0,
    clockLabel: 'PRE',
    situationLabel: '',
    awayScore: 0,
    homeScore: 0,
    redZone: false,
    // The page drops a scheduled game from an earlier day, so a start in the next minute is safe.
    startsAt: T0 + 60_000,
    ...over,
  });
const started = (over: Partial<GameView> = {}) => next({ status: 'in_progress', period: 1, ...over });

/** Live board: `streams` games on tiles (tile 0 is featured and heard) beside the next game. */
function board(g: GameView | null, streams = 2, over: Partial<UiSnapshot> = {}): UiSnapshot {
  const base = snapshot();
  const on = Array.from({ length: streams }, (_, i) => game(`on${i}`, { startsAt: T0 - 60_000 }));
  return {
    ...base,
    mode: 'live',
    now: T0,
    games: g ? [...on, g] : on,
    tiles: on.map((x, i) => tile(i, x.id, { featured: i === 0, audible: i === 0 })),
    featured: streams > 0 ? 0 : null,
    audioTile: streams > 0 ? 0 : null,
    ...over,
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
  const view = render(<App bridge={bridge} />);
  await screen.findByRole('main', { name: 'Scoreboard' });
  const push = async (s: UiSnapshot) => {
    act(() => send(s));
    await act(async () => undefined);
  };
  return { bridge, user, push, view };
}

const commands = (bridge: Bridge) => vi.mocked(bridge.command).mock.calls.map((c) => c[0]);
const allGames = () => screen.getByRole('region', { name: 'All games' });
const openSheet = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(within(allGames()).getAllByRole('button', { name: `Open ${NAME}` })[0]!);
  return screen.getByRole('dialog', { name: NAME });
};
const onLive = () => screen.queryByRole('main', { name: 'Scoreboard' }) != null;

beforeEach(() => {
  config.autoAdd = true;
  for (const key of [KEY, 'endzone.layout', 'endzone.live.view', 'endzone.live.collapsed'])
    localStorage.removeItem(key);
});

describe('Add at game start on the desktop', () => {
  it.each<Sport>([
    'college_football',
    'pro_football',
    'college_basketball',
    'basketball',
    'hockey',
    'soccer',
    'baseball',
  ])('%s: chosen in the game sheet, added at the start without leaving Live', async (sport) => {
    const { bridge, user, push } = await setup(board(next({ sport })));
    const sheet = await openSheet(user);
    const option = within(sheet).getByRole('button', { name: 'Add at game start' });
    expect(option).toHaveAttribute('aria-pressed', 'false');
    expect(option).toHaveAccessibleDescription('Opens in a free tile when the game starts.');
    await user.click(option);
    expect(option).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{Escape}');
    expect(within(allGames()).getByText('Adds at start')).toBeInTheDocument();
    expect(bridge.watchGame).not.toHaveBeenCalled();

    await push(board(started({ sport })));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('next');
    // The mapping is the only command: no feature, no audio move, no pin.
    expect(commands(bridge)).toEqual([{ type: 'map_tile', tile: 2, game_id: 'next' }]);
    expect(onLive()).toBe(true);
    expect(screen.getByText('NFK–SFK added · tile 3')).toBeInTheDocument();
    expect(localStorage.getItem('endzone.layout')).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();

    const up = board(started({ sport }));
    up.tiles = [...up.tiles, tile(2, 'next')];
    await push(up);
    await push({ ...up, now: T0 + 1_000 });
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
    expect(within(allGames()).queryByText('Adds at start')).toBeNull();
  });

  it('is undone from the sheet, and from the card’s menu', async () => {
    const { bridge, user, push } = await setup(board(next()));
    const sheet = await openSheet(user);
    const option = within(sheet).getByRole('button', { name: 'Add at game start' });
    await user.click(option);
    expect(JSON.parse(localStorage.getItem(KEY) ?? '')).toEqual(['next']);
    await user.click(option);
    expect(option).toHaveAttribute('aria-pressed', 'false');
    expect(localStorage.getItem(KEY)).toBeNull();
    await user.keyboard('{Escape}');

    const card = within(allGames()).getByRole('listitem', { name: NAME });
    await user.pointer({ keys: '[MouseRight]', target: card });
    await user.click(screen.getByRole('menuitem', { name: 'Add at game start' }));
    expect(within(card).getByText('Adds at start')).toBeInTheDocument();
    await user.pointer({ keys: '[MouseRight]', target: card });
    await user.click(screen.getByRole('menuitem', { name: 'Don’t add at game start' }));
    expect(within(card).queryByText('Adds at start')).toBeNull();
    await push(board(started()));
    expect(bridge.watchGame).not.toHaveBeenCalled();
  });

  it('shows the choice on rows and under Your teams', async () => {
    localStorage.setItem(KEY, '["next"]');
    localStorage.setItem('endzone.live.view', JSON.stringify({ density: 'rows' }));
    const bridge = mockBridge(board(next()));
    vi.mocked(bridge.getSettings).mockResolvedValue({
      ...(await bridge.getSettings()),
      favoriteTeams: [{ id: 'nfk', name: 'North Fork', abbr: 'NFK', sport: 'college_football' }],
    });
    render(<App bridge={bridge} />);
    // The row moves to the starred group once settings load, so look after that.
    const teams = await waitFor(() => screen.getByRole('region', { name: 'Your teams' }));
    expect(await within(teams).findByText('Adds at start')).toBeInTheDocument();
    const row = within(allGames()).getByRole('row', { name: /NFK/ });
    expect(within(row).getByText('Adds at start')).toBeInTheDocument();
  });

  it('is only offered before the start, and not on a game that is already up', async () => {
    const { user, push } = await setup(board(next()));
    const sheet = await openSheet(user);
    expect(within(sheet).getByRole('button', { name: 'Add at game start' })).toBeInTheDocument();
    // The option leaves the open sheet when the game starts.
    await push(board(started()));
    expect(within(sheet).queryByRole('button', { name: 'Add at game start' })).toBeNull();
    const up = board(next());
    up.tiles = [...up.tiles, tile(2, 'next')];
    await push(up);
    expect(within(sheet).queryByRole('button', { name: 'Add at game start' })).toBeNull();
  });

  it('with the flag off the option is nowhere and a saved choice does nothing', async () => {
    config.autoAdd = false;
    localStorage.setItem(KEY, '["next"]');
    const { bridge, user, push } = await setup(board(next()));
    expect(screen.queryByText('Adds at start')).toBeNull();
    const sheet = await openSheet(user);
    expect(within(sheet).queryByRole('button', { name: 'Add at game start' })).toBeNull();
    expect(within(sheet).getByRole('button', { name: 'Watch' })).toBeInTheDocument();
    await push(board(started()));
    expect(bridge.watchGame).not.toHaveBeenCalled();
  });

  it('a relaunch with a saved choice adds the live game, from any page', async () => {
    localStorage.setItem(KEY, '["next"]');
    const { bridge, user, push } = await setup(board(null));
    await user.click(screen.getByRole('button', { name: 'News' }));
    await push(board(started({ status: 'halftime', period: 2 })));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('next');
    expect(onLive()).toBe(false);
    expect(screen.getByRole('button', { name: 'News' })).toHaveAttribute('aria-current', 'page');
  });

  it.each([
    ['a full 1 + 3', 'main3', 4],
    ['Focus with its one game', 'focus', 1],
    ['Auto with all eight tiles', null, 8],
  ] as const)('%s: a message, no search, and nothing on the board changes', async (_, layout, streams) => {
    if (layout) localStorage.setItem('endzone.layout', layout);
    localStorage.setItem(KEY, '["next"]');
    const { bridge, user, push } = await setup(board(next(), streams));
    await push(board(started(), streams));
    expect(bridge.watchGame).not.toHaveBeenCalled();
    expect(bridge.removeSource).not.toHaveBeenCalled();
    expect(bridge.assignSource).not.toHaveBeenCalled();
    expect(commands(bridge)).toEqual([]);
    expect(screen.getByText('NFK–SFK started · every tile is busy')).toBeInTheDocument();
    expect(onLive()).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();
    // Desktop messages are only read aloud, so the sheet says it too.
    const sheet = await openSheet(user);
    expect(within(sheet).getByText('NFK–SFK started · every tile is busy')).toBeInTheDocument();
  });

  it('Auto takes a fifth game: only a picked layout caps the tiles below eight', async () => {
    localStorage.setItem(KEY, '["next"]');
    const { bridge, push } = await setup(board(next(), 4));
    await push(board(started(), 4));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
  });

  it('no stream: the same error Watch gives, once, and the sheet keeps the reason', async () => {
    localStorage.setItem(KEY, '["next"]');
    const { bridge, user, push } = await setup(board(next()));
    vi.mocked(bridge.watchGame).mockRejectedValue(new Error('No stream in your sources for this game'));
    await push(board(started()));
    await push(board(started(), 2, { now: T0 + 1_000 }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
    const text = 'NFK–SFK not added · No stream in your sources for this game';
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(within(await openSheet(user)).getByText(text)).toBeInTheDocument();
  });

  it('Watch on a game being added joins that search, then does what Watch does', async () => {
    localStorage.setItem(KEY, '["next"]');
    const { bridge, user, push } = await setup(board(next()));
    let found: (tile: number) => void = () => undefined;
    vi.mocked(bridge.watchGame).mockImplementation(() => new Promise((r) => (found = r)));
    await push(board(started()));
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'Watch' }));
    expect(bridge.watchGame).toHaveBeenCalledTimes(1);
    await act(async () => found(2));
    expect(commands(bridge)).toEqual([
      { type: 'map_tile', tile: 2, game_id: 'next' },
      { type: 'feature', tile: 2 },
    ]);
    expect(onLive()).toBe(false);
  });

  it('Watch still features the game and opens the Multiview', async () => {
    const { bridge, user } = await setup(board(started()));
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'Watch' }));
    await waitFor(() =>
      expect(commands(bridge)).toEqual([
        { type: 'map_tile', tile: 2, game_id: 'next' },
        { type: 'feature', tile: 2 },
      ]),
    );
    expect(onLive()).toBe(false);
  });
});
