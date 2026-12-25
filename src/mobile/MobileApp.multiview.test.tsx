import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bridge } from '../bridge';
import { NoNativeMedia } from '../bridge/mobileNative';
import { game, mockBridge, slotsView, snapshot, tile } from '../test/fixtures';
import type { SlotsView, TileView, UiSnapshot } from '../types';
import { PREFS_KEY } from './lib/prefs';
import { MobileApp } from './MobileApp';

// The phone's Multiview and player after their redesign (ez-033).

const T0 = 1_000_000;
const NAMES = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'];

/** Five live games on five tiles, the first four on screen. Fictional teams. */
function board(
  slots: Partial<SlotsView> = {},
  brk: Record<number, TileView['brk']['state']> = {},
): UiSnapshot {
  return {
    ...snapshot(),
    now: T0,
    games: NAMES.map((abbr, n) =>
      game(`g${n}`, {
        away: { id: `a${n}`, abbr, name: `Away ${n}`, color: '#336699', rank: null },
        home: { id: `h${n}`, abbr: 'HOM', name: `Home ${n}`, color: '#996633', rank: null },
      }),
    ),
    tiles: NAMES.map((_, n) => {
      const t = tile(n, `g${n}`, { featured: n === 0, audible: n === 0 });
      return brk[n] ? { ...t, brk: { ...t.brk, state: brk[n] } } : t;
    }),
    featured: 0,
    audioTile: 0,
    scores: [],
    news: [],
    slots: slotsView([90, 70, 50, 40, 10], [0, 1, 2, 3], slots),
  };
}

async function open(first = board()) {
  const bridge = mockBridge(first);
  let send: (s: UiSnapshot) => void = () => undefined;
  (bridge as { subscribe: Bridge['subscribe'] }).subscribe = vi.fn((cb: (s: UiSnapshot) => void) => {
    send = cb;
    cb(first);
    return () => undefined;
  });
  const user = userEvent.setup();
  render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
  await screen.findAllByRole('navigation');
  await user.click(screen.getAllByRole('button', { name: /^Multiview/ })[0]!);
  return { bridge, user, push: (s: UiSnapshot) => act(() => send(s)) };
}
const sent = (bridge: Bridge) => vi.mocked(bridge.command).mock.calls.map(([c]) => c);
const wall = () => document.querySelector('.m-wall');
const dock = () => within(screen.getByRole('group', { name: 'Quick controls' }));
const firstTile = () => screen.getByRole('button', { name: /^Tile 1:/ });

function sideways() {
  const mq = { matches: true, addEventListener() {}, removeEventListener() {} };
  vi.stubGlobal('matchMedia', (q: string) => ({ ...mq, matches: q.includes('orientation') }));
}

beforeEach(() => localStorage.removeItem(PREFS_KEY));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Multiview upright (ez-033)', () => {
  it('has a top bar with the layout and an always visible way out', async () => {
    const { user } = await open();
    // Its controls are away until a tap. The way out is not.
    expect(document.querySelector('.m-dock')).toHaveAttribute('data-hidden', '1');
    expect(document.querySelector('.m-chrome')).toHaveTextContent('Layout 1 + 3');
    await user.click(screen.getByRole('button', { name: 'Close Multiview' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Live' })).toBeInTheDocument();
  });

  it('Swap in asks the core for a screen, and Edit lists every game', async () => {
    const { bridge, user } = await open();
    const bench = within(screen.getByRole('region', { name: 'Bench · 1 tile' }));
    await user.click(bench.getByRole('button', { name: 'Swap in EEE–HOM, tile 5' }));
    expect(sent(bridge)).toContainEqual({ type: 'add_slot', tile: 4 });
    await user.click(bench.getByRole('button', { name: 'Edit the bench: add a game' }));
    expect(screen.getByRole('dialog', { name: 'Add a game' })).toBeInTheDocument();
  });

  it('shows no game twice: what comes on leaves the bench', async () => {
    const { push } = await open();
    push(board({ order: [0, 1, 2, 4] }));
    const bench = within(screen.getByRole('region', { name: 'Bench · 1 tile' }));
    expect(bench.getByRole('button', { name: /^Swap in/ })).toHaveAccessibleName('Swap in DDD–HOM, tile 4');
    expect(screen.getByRole('list', { name: 'On screen' }).children).toHaveLength(4);
  });

  it('Layout switches 1+3 and 2×2 with one tap, and is remembered', async () => {
    const { user } = await open();
    await user.click(firstTile());
    expect(wall()).toHaveAttribute('data-view', 'p13');
    await user.click(dock().getByRole('button', { name: 'Layout 1+3. Switch to 2×2' }));
    expect(wall()).toHaveAttribute('data-view', 'grid');
    expect(document.querySelector('.m-chrome')).toHaveTextContent('Layout 2 × 2');
    expect(JSON.parse(localStorage.getItem(PREFS_KEY)!)).toMatchObject({ layout: 'grid' });
    await user.click(dock().getByRole('button', { name: 'Layout 2×2. Switch to 1+3' }));
    expect(wall()).toHaveAttribute('data-view', 'p13');
  });

  it('Director and Audio are one tap; the volume bar is in Controls', async () => {
    const { bridge, user } = await open();
    await user.click(firstTile());
    await user.click(dock().getByRole('button', { name: /^Director/ }));
    expect(sent(bridge)).toContainEqual({ type: 'set_director', on: false });
    await user.click(dock().getByRole('button', { name: 'Audio, PGM · 100%. Mute all streams' }));
    expect(dock().getByRole('button', { name: 'Audio, Muted. Unmute all streams' })).toBeInTheDocument();
    expect(screen.queryByRole('slider')).toBeNull();
    await user.click(dock().getByRole('button', { name: 'Controls' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Controls' }));
    expect(sheet.getByRole('slider', { name: 'EndZone volume' })).toBeInTheDocument();
  });

  it('Audio names the tile when it is not the program', async () => {
    const s = board();
    const tiles = s.tiles.map((t) => ({ ...t, audible: t.index === 2 }));
    await open({ ...s, tiles, audioTile: 2 });
    expect(dock().getByRole('button', { name: /^Audio, T3 · 100%/ })).toBeInTheDocument();
  });

  it('with nothing on there is no layout, no bench and nothing heard', async () => {
    await open(board({ order: [], candidates: [] }));
    expect(screen.getByRole('button', { name: 'Go to Home' })).toBeInTheDocument();
    expect(document.querySelector('.m-chrome')).not.toHaveTextContent('Layout');
    expect(screen.queryByRole('region', { name: /^Bench/ })).toBeNull();
    expect(dock().getByRole('button', { name: /^Audio, None/ })).toBeInTheDocument();
  });

  it('a final offers its choices once, wherever it is', async () => {
    await open(board({}, { 0: 'final', 1: 'final' }));
    // Tile 1 is the big game: on its card. Tile 2 is small: in its row.
    expect(screen.getAllByRole('button', { name: /^Keep watching/ })).toHaveLength(2);
  });
});

describe('Multiview sideways (ez-033)', () => {
  const app = () => document.querySelector('.m-app');
  const rail = () => screen.queryByRole('navigation', { name: 'Sections' });

  it('a tap makes room for the rail, the bench and the controls; hidden, the games fill the screen', async () => {
    sideways();
    const { user } = await open();
    expect(rail()).toBeNull();
    expect(app()).not.toHaveAttribute('data-framed');
    await user.click(firstTile());
    expect(app()).toHaveAttribute('data-framed', '1');
    expect(app()).toHaveAttribute('data-bench', '1');
    expect(within(rail()!).getByRole('button', { name: /^Multiview/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(document.querySelector('.m-dock')).not.toHaveAttribute('data-hidden');
    await user.click(firstTile());
    expect(rail()).toBeNull();
    expect(app()).not.toHaveAttribute('data-framed');
  });

  it('a double tap opens the game that was tapped, whatever has slid under the finger', async () => {
    sideways();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(10_000);
    const { bridge, user } = await open();
    const tap = (target: Element, x: number) =>
      user.pointer([
        { keys: '[TouchA>]', target, coords: { clientX: x, clientY: 100 } },
        { keys: '[/TouchA]', target },
      ]);
    await tap(firstTile(), 500);
    clock.mockReturnValue(10_200);
    await tap(screen.getByRole('button', { name: 'Swap in EEE–HOM, tile 5' }), 505);
    expect(screen.getByRole('main', { name: 'Player' })).toBeInTheDocument();
    expect(sent(bridge)).not.toContainEqual({ type: 'add_slot', tile: 4 });
  });

  it.each([
    ['elsewhere on the screen', 700, 10_200],
    ['a moment later', 505, 10_600],
  ])('a second tap %s is a tap of its own', async (_, x, at) => {
    sideways();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(10_000);
    const { bridge, user } = await open();
    const tap = (target: Element, clientX: number) =>
      user.pointer([
        { keys: '[TouchA>]', target, coords: { clientX, clientY: 100 } },
        { keys: '[/TouchA]', target },
      ]);
    await tap(firstTile(), 500);
    clock.mockReturnValue(at);
    await tap(screen.getByRole('button', { name: 'Swap in EEE–HOM, tile 5' }), x);
    expect(screen.queryByRole('main', { name: 'Player' })).toBeNull();
    expect(sent(bridge)).toContainEqual({ type: 'add_slot', tile: 4 });
  });
});

describe('the player (ez-033)', () => {
  const watch = async (first = board()) => {
    const all = await open(first);
    firstTile().focus();
    await all.user.keyboard('{Enter}{Enter}');
    expect(screen.getByRole('main', { name: 'Player' })).toBeInTheDocument();
    return all;
  };
  const tabs = () => within(screen.getByRole('navigation', { name: 'Main' }));

  it('upright keeps the tabs in reach, in the place of the dock', async () => {
    const { user } = await watch();
    expect(document.querySelector('.m-nav')).not.toHaveAttribute('data-hidden');
    expect(document.querySelector('.m-dock')).toBeNull();
    expect(tabs().getByRole('button', { name: /^Multiview/ })).toHaveAttribute('aria-current', 'page');
    // Its own tab closes it; another one goes there.
    await user.click(tabs().getByRole('button', { name: /^Multiview/ }));
    expect(screen.getByRole('main', { name: 'Multiview' })).toBeInTheDocument();
  });

  it('opened from Live it goes back to Live', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Close Multiview' }));
    await user.click(screen.getAllByRole('button', { name: /^Watch AAA–HOM, tile 1/ })[0]!);
    expect(tabs().getByRole('button', { name: 'Live' })).toHaveAttribute('aria-current', 'page');
    await user.click(screen.getByRole('button', { name: 'Back to Live' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Live' })).toBeInTheDocument();
  });

  it('says the score, the clock and the situation once', async () => {
    await watch();
    const player = screen.getByRole('main', { name: 'Player' });
    const text = (sel: string) => [...player.querySelectorAll(sel)].map((e) => e.textContent).join(' ');
    // The queue is about the other games.
    const own = `${text('.m-ptab')} ${text('.m-tile.r-main')} ${text('.m-phero')}`;
    expect(own.match(/Q4 2:11/g)).toHaveLength(1);
    expect(own.match(/1st & Goal/g)).toHaveLength(1);
    expect(own.match(/17 – 20/g)).toHaveLength(1);
  });

  it('`…` has the tile’s menu, with Controls in it; the corner has the Picture sheet', async () => {
    const { user } = await watch();
    await user.click(screen.getByRole('button', { name: 'More for tile 1, AAA–HOM' }));
    const menu = within(screen.getByRole('dialog', { name: /Tile 1/ }));
    expect(menu.queryByRole('button', { name: /Watch full screen/ })).toBeNull();
    await user.click(menu.getByRole('button', { name: /^Controls ?Volume/ }));
    expect(await screen.findByRole('dialog', { name: 'Controls' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Picture: Fit' }));
    expect(screen.getByRole('dialog', { name: 'Picture' })).toBeInTheDocument();
  });

  it('sideways the picture fills the screen, and the dock has Back first', async () => {
    sideways();
    const { user } = await watch();
    expect(document.querySelector('.m-ptab')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Sections' })).toBeNull();
    expect(document.querySelector('.m-bug')).not.toBeNull();
    await user.click(dock().getAllByRole('button')[0]!);
    expect(screen.getByRole('main', { name: 'Multiview' })).toBeInTheDocument();
  });
});
