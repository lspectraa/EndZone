import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bridge } from '../bridge';
import { NoNativeMedia, parseNativeState, type MediaCommand, type NativeMedia } from '../bridge/mobileNative';
import { game, mockBridge, slotsView, snapshot, tile } from '../test/fixtures';
import { removeByKeys } from '../test/rotary';
import type { SlotsView, TileView, UiSnapshot } from '../types';
import { PREFS_KEY } from './lib/prefs';
import { MobileApp } from './MobileApp';

// The phone's Multiview tab (ez-040): the games on screen, edge to edge, with Live on its own tab.
// Watch from Live opens this tab. There is no separate player for one game.

const T0 = 1_000_000;
let taps = 0;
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

async function open(first = board(), media: NativeMedia = new NoNativeMedia()) {
  const bridge = mockBridge(first);
  let send: (s: UiSnapshot) => void = () => undefined;
  (bridge as { subscribe: Bridge['subscribe'] }).subscribe = vi.fn((cb: (s: UiSnapshot) => void) => {
    send = cb;
    cb(first);
    return () => undefined;
  });
  const user = userEvent.setup();
  render(<MobileApp bridge={bridge} media={media} />);
  const tabs = within(await screen.findByRole('navigation', { name: 'Main' }));
  await user.click(tabs.getByRole('button', { name: /Multiview/ }));
  await screen.findByRole('main', { name: 'Multiview' });
  return { bridge, user, push: (s: UiSnapshot) => act(() => send(s)) };
}
const sent = (bridge: Bridge) => vi.mocked(bridge.command).mock.calls.map(([c]) => c);
const app = () => document.querySelector('.m-app')!;
const stage = () => screen.getByRole('main', { name: 'Multiview' });
const wall = () => document.querySelector('.m-wall');
const nav = () => document.querySelector('.m-nav')!;
const rail = () => screen.queryByRole('navigation', { name: 'Sections' });
const lane = () => document.querySelector('.m-lane')!;
const liveTitle = () => screen.queryByRole('heading', { level: 1, name: 'Live' });
const dock = () => within(screen.getByRole('group', { name: 'Quick controls' }));
const dockUp = () => !document.querySelector('.m-dock')!.hasAttribute('data-hidden');
const gameTile = (n: number) => screen.getByRole('button', { name: new RegExp(`^Tile ${n}:`) });
/** The tiles a person sees, in tile order. */
const seen = () =>
  [...document.querySelectorAll<HTMLElement>('.m-wall .m-tile:not(.r-hidden)')].map((el) =>
    Number(el.dataset.tile),
  );
const saved = () => JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as { layouts?: unknown };
/** One tap that is not the second half of a double tap. */
const tapOn = async (user: ReturnType<typeof userEvent.setup>, el: HTMLElement) => {
  const now = performance.now();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(now + (taps += 1_000));
  await user.click(el);
  clock.mockRestore();
};
const doubleTap = async (user: ReturnType<typeof userEvent.setup>, n: number) => {
  gameTile(n).focus();
  await user.keyboard('{Enter}{Enter}');
};
const tileMenu = async (user: ReturnType<typeof userEvent.setup>, n: number) => {
  gameTile(n).focus();
  await user.keyboard('{ContextMenu}');
  return within(screen.getByRole('dialog', { name: new RegExp(`Tile ${n}`) }));
};
const back = () => {
  let handled = false;
  act(() => {
    handled = (window as Window & { __endzoneBack?: () => boolean }).__endzoneBack?.() ?? false;
  });
  return handled;
};

/** The phone's hold. Returns what turns it. */
function hold(landscape: boolean) {
  const on = new Set<() => void>();
  const mq = {
    matches: landscape,
    addEventListener: (_: string, cb: () => void) => void on.add(cb),
    removeEventListener: (_: string, cb: () => void) => void on.delete(cb),
  };
  const other = { matches: false, addEventListener() {}, removeEventListener() {} };
  vi.stubGlobal('matchMedia', (q: string) => (q.includes('orientation') ? mq : other));
  return (next: boolean) =>
    act(() => {
      mq.matches = next;
      for (const cb of [...on]) cb();
    });
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Multiview, upright (ez-040)', () => {
  it('is the games on screen, with Live on its own tab', async () => {
    await open();
    expect(stage()).toContainElement(wall() as HTMLElement);
    expect(liveTitle()).toBeNull();
    expect(screen.queryByRole('button', { name: 'All games' })).toBeNull();
    expect(seen()).toEqual([0, 1, 2, 3]);
    const tabs = within(nav() as HTMLElement).getAllByRole('button');
    expect(tabs.map((b) => b.querySelector('.m-nav-l')?.textContent)).toEqual(['Live', 'Multiview', 'News']);
    expect(tabs[1]).toHaveAttribute('aria-current', 'page');
  });

  it('has nothing under or over the games: no bench, no headlines, no layout chip', async () => {
    // Two of four screens are free, and there are stories to fill them with.
    const news = [
      {
        ...snapshot().news[0]!,
        id: 'n1',
        headline: 'Coldwater Tech names a starter',
      },
    ];
    await open({ ...board({ order: [0, 1] }), news });
    expect(seen()).toEqual([0, 1]);
    expect(wall()!.children).toHaveLength(2);
    expect(screen.queryByRole('region', { name: /bench/i })).toBeNull();
    expect(document.querySelector('.m-chrome')).toBeNull();
    expect(document.querySelector('.m-laychip, .m-layout')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close Multiview' })).toBeNull();
  });

  it('keeps the tabs in reach whatever is done with the games', async () => {
    const { user } = await open();
    const there = () => {
      expect(app()).toHaveAttribute('data-nav', '1');
      expect(nav()).not.toHaveAttribute('data-hidden');
      expect(nav()).not.toHaveAttribute('inert');
    };
    there();
    await tapOn(user, gameTile(1));
    expect(dockUp()).toBe(true);
    there();
    await tapOn(user, gameTile(1));
    expect(dockUp()).toBe(false);
    there();
    await doubleTap(user, 1);
    expect(seen()).toEqual([0, 1, 2, 3]);
    there();
    fireEvent.scroll(stage());
    there();
  });

  it('Watch on Live makes the game the program and opens Multiview: no player of its own', async () => {
    const bridge = mockBridge(board());
    const user = userEvent.setup();
    render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
    await screen.findByRole('heading', { level: 1, name: 'Live' });
    await user.click(screen.getAllByRole('button', { name: 'Watch CCC–HOM, on screen' })[0]!);
    expect(sent(bridge)).toContainEqual({ type: 'feature', tile: 2 });
    expect(seen()).toEqual([0, 1, 2, 3]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('main', { name: 'Player' })).toBeNull();
    expect(document.querySelector('.m-page')).toBeNull();
    expect(within(nav() as HTMLElement).getByRole('button', { name: /Multiview/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('News takes its place, and Back returns to Live', async () => {
    const { user } = await open();
    const tab = (name: RegExp) => within(nav() as HTMLElement).getByRole('button', { name });
    await user.click(tab(/^News/));
    expect(document.querySelector('.m-stage')).toHaveAttribute('inert');
    // The streams play on under it.
    expect(wall()!.children).toHaveLength(4);
    expect(back()).toBe(true);
    expect(liveTitle()).toBeInTheDocument();
    expect(back()).toBe(false);
  });

  it('with nothing on screen it says so, and Live still has the games', async () => {
    const { push, user } = await open();
    push(board({ order: [], candidates: [] }));
    expect(screen.getByRole('heading', { name: /No games on right now/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go to Live' })).toBeInTheDocument();
    expect(document.querySelector('.m-dock')).toBeNull();
    expect(wall()!.children).toHaveLength(0);
    expect(await screen.findByText('No games on screen.')).toHaveClass('sr-only');
    expect(lane()).toBeEmptyDOMElement();
    await user.click(within(nav() as HTMLElement).getByRole('button', { name: /Live/ }));
    expect(liveTitle()).toBeInTheDocument();
  });

  it('every final on screen has the shared final-score screen, and its buttons act on it (ez-073)', async () => {
    const { bridge, user } = await open(board({}, { 0: 'final', 1: 'final' }));
    const cards = [...document.querySelectorAll<HTMLElement>('.m-tile .ov.fin')];
    expect(cards.map((c) => c.closest<HTMLElement>('.m-tile')!.dataset.tile)).toEqual(['0', '1']);
    for (const card of cards) {
      expect(within(card).getAllByRole('button', { name: 'Keep watching' })).toHaveLength(1);
      expect(within(card).getAllByRole('button', { name: /^Close tile \d now$/ })).toHaveLength(1);
    }
    await user.click(within(cards[1]!).getByRole('button', { name: 'Keep watching' }));
    expect(sent(bridge)).toContainEqual({ type: 'keep_stream', tile: 1 });
    await user.click(screen.getByRole('button', { name: 'Close tile 2 now' }));
    expect(sent(bridge)).toContainEqual({ type: 'remove_slot', tile: 1 });
  });
});

describe('the quick controls on it (ez-033, ez-040)', () => {
  it('Layout goes through Auto, 1 game, 1+3 and 2×2, and is remembered for this hold only', async () => {
    const { user } = await open();
    await user.click(gameTile(1));
    const next = () => user.click(dock().getByRole('button', { name: /^Layout:/ }));
    expect(wall()).toHaveAttribute('data-view', 'stack');
    expect(dock().getByRole('button', { name: /^Layout: Auto layout/ })).toBeInTheDocument();
    await next();
    expect(wall()).toHaveAttribute('data-view', 'stack');
    expect(saved().layouts).toEqual({ portrait: 'stack', landscape: 'auto' });
    await next();
    expect(wall()).toHaveAttribute('data-view', 'grid');
    expect(saved().layouts).toEqual({ portrait: 'grid', landscape: 'auto' });
    await next();
    expect(saved().layouts).toEqual({ portrait: 'auto', landscape: 'auto' });
  });

  it('Director and Audio are one tap; the volume bar is in Controls', async () => {
    const { bridge, user } = await open();
    await user.click(gameTile(1));
    await user.click(dock().getByRole('button', { name: /^Director/ }));
    expect(sent(bridge)).toContainEqual({ type: 'set_director', on: false });
    await user.click(dock().getByRole('button', { name: 'Audio, PGM · 100%. Mute all streams' }));
    expect(dock().getByRole('button', { name: 'Audio, Muted. Unmute all streams' })).toBeInTheDocument();
    expect(screen.queryByRole('slider')).toBeNull();
    await user.click(dock().getByRole('button', { name: 'Controls' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Controls' }));
    expect(sheet.getByRole('slider', { name: 'EndZone volume' })).toBeInTheDocument();
  });

  it('Audio names the game that is heard when it is not the program', async () => {
    const s = board();
    const tiles = s.tiles.map((t) => ({ ...t, audible: t.index === 2 }));
    await open({ ...s, tiles, audioTile: 2 });
    expect(dock().getByRole('button', { name: /^Audio, CCC–HOM · 100%/ })).toBeInTheDocument();
  });
});

describe('one game out of several (ez-040)', () => {
  it('a double tap focuses that game and leaves the others on screen', async () => {
    const { bridge, user } = await open();
    await doubleTap(user, 2);
    expect(sent(bridge)).toContainEqual({ type: 'feature', tile: 1 });
    expect(wall()).toHaveAttribute('data-view', 'stack');
    expect(seen()).toEqual([0, 1, 2, 3]);
    expect(wall()!.children).toHaveLength(4);
    // Back leaves Multiview. A one-game wall would have stayed and shown the others again.
    expect(back()).toBe(true);
    expect(liveTitle()).toBeInTheDocument();
    // It is for now: the saved layout stays what it was.
    expect(saved().layouts).toEqual({ portrait: 'auto', landscape: 'auto' });
  });

  it('a third quick tap still leaves every game on screen', async () => {
    const { user } = await open();
    gameTile(1).focus();
    await user.keyboard('{Enter}{Enter}{Enter}');
    expect(seen()).toEqual([0, 1, 2, 3]);
  });

  it('the tile’s menu has it, and the dock then has the way back in the place of Layout', async () => {
    const { user } = await open();
    await user.click((await tileMenu(user, 1)).getByRole('button', { name: /^Show only this game/ }));
    expect(seen()).toEqual([0]);
    await user.click(gameTile(1));
    expect(dock().queryByRole('button', { name: /^Layout/ })).toBeNull();
    await user.click(dock().getByRole('button', { name: 'Show all games' }));
    expect(seen()).toEqual([0, 1, 2, 3]);
  });

  it('ends when one game is left, so the next one that comes on is seen', async () => {
    const { user, push } = await open();
    await user.click((await tileMenu(user, 1)).getByRole('button', { name: /^Show only this game/ }));
    push(board({ order: [0] }));
    push(board({ order: [0, 1] }));
    expect(seen()).toEqual([0, 1]);
  });
});

describe('sideways it is the games only (ez-040)', () => {
  it('has no tabs, no rail, no top bar and no board: the games fill the screen', async () => {
    hold(true);
    await open();
    expect(app()).toHaveAttribute('data-landscape', '1');
    expect(app()).not.toHaveAttribute('data-nav');
    expect(app()).not.toHaveAttribute('data-rail');
    expect(nav()).toHaveAttribute('data-hidden', '1');
    expect(nav()).toHaveAttribute('inert');
    expect(rail()).toBeNull();
    expect(document.querySelector('.m-chrome')).toBeNull();
    expect(liveTitle()).toBeNull();
    // Nothing else is in the page, so there is nothing to scroll to.
    // The layer for the scorebugs outside the pictures (ez-083) is as large as the stage, and empty here.
    const layer = stage().querySelector('.m-bars');
    expect([...stage().children]).toEqual([layer, wall()]);
    expect(layer).toBeEmptyDOMElement();
    expect(seen()).toEqual([0, 1, 2, 3]);
    for (const tile of document.querySelectorAll('.m-wall .m-tile:not(.r-hidden)')) {
      expect(tile.querySelector('.m-bug .clk')).toHaveTextContent(/Q/);
      expect(tile.querySelectorAll('.m-bug .tm s').length).toBe(2);
      expect(tile.querySelector('.m-bug')).toHaveTextContent(/AAA|BBB|CCC|DDD/);
    }
  });

  it('2×1 puts two games side by side and is not offered upright', async () => {
    const turn = hold(true);
    const { user } = await open();
    expect(app()).toHaveAttribute('data-landscape', '1');
    await tapOn(user, gameTile(1));
    const layoutBtn = () => dock().getByRole('button', { name: /^Layout:/ });
    await tapOn(user, layoutBtn());
    expect(wall()).toHaveAttribute('data-view', 'single');
    await tapOn(user, layoutBtn());
    expect(wall()).toHaveAttribute('data-view', 'side');
    expect(seen()).toEqual([0, 1]);
    expect(saved().layouts).toEqual({ portrait: 'auto', landscape: 'side' });
    turn(false);
    expect(wall()).toHaveAttribute('data-view', 'stack');
    expect(seen()).toEqual([0, 1, 2, 3]);
    await user.click(gameTile(1));
    await user.click(screen.getByRole('button', { name: 'Controls' }));
    expect(screen.queryByRole('radio', { name: 'Two by one' })).toBeNull();
  });

  it('a page that was scrolled down is at the games again after a turn', async () => {
    const turn = hold(false);
    await open();
    stage().scrollTop = 1_400;
    turn(true);
    expect(stage().scrollTop).toBe(0);
    expect(liveTitle()).toBeNull();
    turn(false);
    expect(liveTitle()).toBeNull();
    expect(seen()).toEqual([0, 1, 2, 3]);
  });

  it('a tap brings the controls and no navigation; the next one sends them away', async () => {
    hold(true);
    const { bridge, user } = await open();
    expect(dockUp()).toBe(false);
    await tapOn(user, gameTile(2));
    expect(dockUp()).toBe(true);
    expect(app()).toHaveAttribute('data-dock', '1');
    expect(nav()).toHaveAttribute('data-hidden', '1');
    expect(rail()).toBeNull();
    await tapOn(user, gameTile(2));
    expect(dockUp()).toBe(false);
    expect(sent(bridge).some((c) => c.type === 'feature')).toBe(false);
  });

  it('has its own layout: 1 game only sideways leaves the upright one on Auto', async () => {
    const turn = hold(true);
    const { user, bridge } = await open();
    expect(wall()).toHaveAttribute('data-view', 'p13');
    await tapOn(user, gameTile(1));
    await tapOn(user, dock().getByRole('button', { name: 'Layout: Auto layout. Switch to Focus' }));
    expect(wall()).toHaveAttribute('data-view', 'single');
    expect(seen()).toEqual([0]);
    expect(saved().layouts).toEqual({ portrait: 'auto', landscape: 'focus' });
    turn(false);
    expect(wall()).toHaveAttribute('data-view', 'stack');
    expect(seen()).toEqual([0, 1, 2, 3]);
    turn(true);
    expect(seen()).toEqual([0]);
    // The other three play on for the way back, so no turn starts a stream again.
    const screens = sent(bridge).flatMap((c) => (c.type === 'set_slots' ? [c.capacity] : []));
    expect(new Set(screens)).toEqual(new Set([4]));
  });

  it('opens with the layout saved for it', async () => {
    const layouts = { portrait: 'grid', landscape: 'one_plus_three' };
    localStorage.setItem(PREFS_KEY, JSON.stringify({ layouts }));
    const turn = hold(true);
    await open();
    expect(wall()).toHaveAttribute('data-view', 'p13');
    turn(false);
    expect(wall()).toHaveAttribute('data-view', 'grid');
  });

  it('Auto hides a commercial so the live games take the smaller layout, then brings it back', async () => {
    hold(true);
    const { push } = await open();
    expect(wall()).toHaveAttribute('data-view', 'p13');
    expect(seen()).toEqual([0, 1, 2, 3]);
    push(board({}, { 3: 'break' }));
    expect(seen()).toEqual([0, 1, 2]);
    expect(wall()).toHaveAttribute('data-view', 'p13');
    expect(document.querySelector('.m-wall .m-tile[data-tile="3"]')).toHaveClass('r-hidden');
    push(board());
    expect(seen()).toEqual([0, 1, 2, 3]);
    expect(wall()).toHaveAttribute('data-view', 'p13');
  });

  it('Auto goes to the program alone for the core’s Focus, and back (ez-080)', async () => {
    const turn = hold(true);
    const { push, bridge } = await open();
    const focus = (program: number): UiSnapshot => ({
      ...board(),
      featured: program,
      audioTile: program,
      autoStyle: 'focus',
    });
    expect(wall()).toHaveAttribute('data-view', 'p13');
    push(focus(2));
    expect(wall()).toHaveAttribute('data-view', 'single');
    expect(seen()).toEqual([2]);
    // Upright the games stay stacked.
    turn(false);
    expect(wall()).toHaveAttribute('data-view', 'stack');
    expect(seen()).toEqual([0, 1, 2, 3]);
    turn(true);
    expect(wall()).toHaveAttribute('data-view', 'single');
    push(board());
    expect(wall()).toHaveAttribute('data-view', 'p13');
    expect(seen()).toEqual([0, 1, 2, 3]);
    // A program that is not on this phone's screens leaves nobody else alone there.
    push(focus(4));
    expect(wall()).toHaveAttribute('data-view', 'p13');
    // The other games kept their screens all along, and no layout was saved.
    const screens = sent(bridge).flatMap((c) => (c.type === 'set_slots' ? [c.capacity] : []));
    expect(new Set(screens)).toEqual(new Set([4]));
    expect(JSON.stringify(saved().layouts ?? {})).not.toContain('focus');
  });

  it('a chosen layout stays through the core’s Focus (ez-080)', async () => {
    const layouts = { portrait: 'grid', landscape: 'grid' };
    localStorage.setItem(PREFS_KEY, JSON.stringify({ layouts }));
    hold(true);
    const { push } = await open();
    expect(wall()).toHaveAttribute('data-view', 'grid');
    push({ ...board(), autoStyle: 'focus' });
    expect(wall()).toHaveAttribute('data-view', 'grid');
    expect(seen()).toEqual([0, 1, 2, 3]);
  });

  it('Auto keeps every game up when they are all in a commercial', async () => {
    hold(true);
    const { push } = await open();
    push(board({}, { 0: 'break', 1: 'break', 2: 'break', 3: 'break' }));
    expect(seen()).toEqual([0, 1, 2, 3]);
    expect(wall()).toHaveAttribute('data-view', 'p13');
  });

  it('Auto upright hides a commercial and keeps the vertical stack', async () => {
    const { push } = await open();
    expect(wall()).toHaveAttribute('data-view', 'stack');
    push(board({}, { 3: 'break' }));
    expect(seen()).toEqual([0, 1, 2]);
    expect(wall()).toHaveAttribute('data-view', 'stack');
    push(board());
    expect(seen()).toEqual([0, 1, 2, 3]);
    expect(wall()).toHaveAttribute('data-view', 'stack');
  });

  it('Auto steps from two games to one when the other goes to commercial', async () => {
    const { push } = await open(board({ order: [0, 1] }));
    expect(seen()).toEqual([0, 1]);
    expect(wall()).toHaveAttribute('data-view', 'stack');
    push(board({ order: [0, 1] }, { 1: 'break' }));
    expect(seen()).toEqual([0]);
    expect(wall()).toHaveAttribute('data-view', 'single');
    push(board({ order: [0, 1] }));
    expect(seen()).toEqual([0, 1]);
    expect(wall()).toHaveAttribute('data-view', 'stack');
  });

  it('a chosen layout keeps a commercial on screen', async () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ layouts: { portrait: 'grid', landscape: 'grid' } }));
    const { push } = await open();
    push(board({}, { 3: 'break' }));
    expect(seen()).toEqual([0, 1, 2, 3]);
    expect(wall()).toHaveAttribute('data-view', 'grid');
  });

  it('shares the height between the games beside the program', async () => {
    hold(true);
    // Auto with three games: the program and two that share its height.
    await open(board({ order: [0, 1, 2] }));
    expect(wall()).toHaveAttribute('data-view', 'p13');
    expect((wall() as HTMLElement).style.getPropertyValue('--m-rows')).toBe('2');
  });

  it('a double tap is about the game that was tapped, whatever has slid under the finger', async () => {
    hold(true);
    const clock = vi.spyOn(performance, 'now').mockReturnValue(10_000);
    const { user } = await open();
    const tap = (target: Element, x: number) =>
      user.pointer([
        { keys: '[TouchA>]', target, coords: { clientX: x, clientY: 100 } },
        { keys: '[/TouchA]', target },
      ]);
    await tap(gameTile(1), 500);
    clock.mockReturnValue(10_200);
    // The controls are in: Director is where the finger comes down again.
    await tap(dock().getByRole('button', { name: /^Director/ }), 505);
    expect(seen()).toEqual([0, 1, 2, 3]);
  });

  it.each([
    ['elsewhere on the screen', 700, 10_200],
    ['a moment later', 505, 10_600],
  ])('a second tap %s is a tap of its own', async (_, x, at) => {
    hold(true);
    const clock = vi.spyOn(performance, 'now').mockReturnValue(10_000);
    const { bridge, user } = await open();
    const tap = (target: Element, clientX: number) =>
      user.pointer([
        { keys: '[TouchA>]', target, coords: { clientX, clientY: 100 } },
        { keys: '[/TouchA]', target },
      ]);
    await tap(gameTile(1), 500);
    clock.mockReturnValue(at);
    await tap(dock().getByRole('button', { name: /^Director/ }), x);
    expect(seen()).toEqual([0, 1, 2, 3]);
    expect(sent(bridge)).toContainEqual({ type: 'set_director', on: false });
  });

  it('a free screen is filled from the tile’s menu, since the board is not there', async () => {
    const turn = hold(true);
    const { user } = await open(board({ order: [0, 1] }));
    await user.click((await tileMenu(user, 1)).getByRole('button', { name: /^Add a game/ }));
    expect(await screen.findByRole('dialog', { name: 'Add a game' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    turn(false);
    expect((await tileMenu(user, 1)).queryByRole('button', { name: /^Add a game/ })).toBeNull();
  });

  it('with nothing on screen it is the empty Multiview, beside the rail', async () => {
    hold(true);
    await open(board({ order: [], candidates: [] }));
    expect(app()).not.toHaveAttribute('data-landscape');
    expect(rail()).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /No games on right now/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go to Live' })).toBeInTheDocument();
    expect(nav()).toHaveAttribute('data-hidden', '1');
  });

  it('takes the phone’s own bars away while games are up, and gives them back upright', async () => {
    const asked: MediaCommand[] = [];
    const phone: NativeMedia = {
      available: true,
      lastError: null,
      command: vi.fn(async (c: MediaCommand) => {
        asked.push(c);
        return parseNativeState({ pipSupported: true, systemVolume: 7, systemMax: 15 });
      }),
      subscribe: () => () => undefined,
    };
    const immersive = () => asked.filter((c) => c.type === 'set_immersive').map((c) => c.on);
    const turn = hold(false);
    await open(board(), phone);
    await act(async () => undefined);
    expect(immersive()).toEqual([]);
    turn(true);
    await vi.waitFor(() => expect(immersive()).toEqual([true]));
    turn(false);
    await vi.waitFor(() => expect(immersive()).toEqual([true, false]));
  });
});

describe('the bottom of the screen is for errors only (ez-040)', () => {
  const toast = (kind: 'info' | 'error', text: string) => [{ id: 1, kind, text }] as UiSnapshot['toasts'];

  it('shows what failed in the engine', async () => {
    const { push } = await open();
    push({ ...board(), toasts: toast('error', 'The score feed did not answer') });
    expect(within(lane() as HTMLElement).getByText('The score feed did not answer')).toBeInTheDocument();
    expect(lane()).toHaveAttribute('data-on', '1');
    expect(app()).toHaveAttribute('data-toast', '1');
  });

  it('only reads out what went as asked', async () => {
    const { push } = await open();
    push({ ...board(), toasts: toast('info', 'Play is back on AAA–HOM') });
    expect(lane()).toBeEmptyDOMElement();
    expect(app()).not.toHaveAttribute('data-toast');
    const said = screen.getByText('Play is back on AAA–HOM');
    expect(said).toHaveClass('sr-only');
    expect(said).toHaveAttribute('role', 'status');
  });

  it('a refused command is an error; the same one done is not', async () => {
    const { bridge, user } = await open();
    await tileMenu(user, 3);
    await removeByKeys(user);
    expect(await screen.findByText(/^CCC–HOM off screen/)).toHaveClass('sr-only');
    expect(lane()).toBeEmptyDOMElement();
    vi.mocked(bridge.command).mockResolvedValue({ ok: false, message: 'Unpin a tile first' });
    await user.click((await tileMenu(user, 3)).getByRole('button', { name: /^Pin tile/ }));
    expect(await within(lane() as HTMLElement).findByText('Unpin a tile first')).toBeInTheDocument();
  });

  it('a cut by the director shows on the game itself, with the way back on it for 8 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { bridge, push } = await open();
      const last = { id: 7, at: T0 + 25_000, kind: 'margin' as const, incoming: 4, outgoing: 3 };
      push({ ...board({ order: [0, 1, 2, 4], last }), now: T0 + 25_000 });
      expect(lane()).toBeEmptyDOMElement();
      expect(screen.getByText('Director: EEE–HOM in, DDD–HOM out')).toHaveClass('sr-only');
      const keep = within(gameTile(5)).getByRole('button', { name: 'Keep DDD' });
      fireEvent.click(keep);
      expect(sent(bridge)).toContainEqual({ type: 'keep_slot', id: 7 });
      expect(screen.queryByRole('button', { name: 'Keep DDD' })).toBeNull();
      const later = { ...last, id: 8, at: T0 + 60_000 };
      push({ ...board({ order: [0, 1, 2, 4], last: later }), now: T0 + 60_000 });
      expect(screen.getByRole('button', { name: 'Keep DDD' })).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(8_100));
      expect(screen.queryByRole('button', { name: 'Keep DDD' })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('old links into the phone preview (ez-040)', () => {
  afterEach(() => history.replaceState(null, '', '/'));
  const openAt = async (query: string) => {
    history.replaceState(null, '', `/?${query}`);
    const bridge = mockBridge(board());
    (bridge as { kind: string }).kind = 'browser';
    render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
    await screen.findByRole('navigation', { name: 'Main' });
  };

  it.each(['tab=home', 'tab=live', 'tab=games', ''])('"%s" lands on Live', async (query) => {
    await openAt(query);
    expect(liveTitle()).toBeInTheDocument();
    expect(screen.queryByRole('main', { name: 'Player' })).toBeNull();
  });

  it.each(['tab=multiview', 'player=1'])('"%s" lands on Multiview, with no player', async (query) => {
    await openAt(query);
    expect(liveTitle()).toBeNull();
    expect(seen()).toEqual([0, 1, 2, 3]);
    expect(screen.queryByRole('main', { name: 'Player' })).toBeNull();
    expect(screen.getByRole('main', { name: 'Multiview' })).toBeInTheDocument();
  });

  it.each(['tab=settings', 'settings=1'])('"%s" opens Settings over Live', async (query) => {
    await openAt(query);
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Live', hidden: true })).toBeInTheDocument();
  });

  it('"layout=1" is one game both ways', async () => {
    await openAt('layout=1');
    const user = userEvent.setup();
    await user.click(within(nav() as HTMLElement).getByRole('button', { name: /Multiview/ }));
    expect(seen()).toEqual([0]);
  });
});

// The report (ez-087): "I'm unable to remove a tile, the message is that the tile is still leaving". The
// phone gave the program to another game first and waited for that to show. With no other game on the
// air it never did, and every other removal was refused for as long as it waited. What the core answers
// is tested with it: `the_program_can_be_removed_whatever_the_other_tiles_are_doing` in `slots/tests.rs`.
describe.each([
  ['portrait', false],
  ['landscape', true],
])('Remove tile, %s (ez-087)', (_, landscape) => {
  beforeEach(() => void hold(landscape));

  const screens = (bridge: Bridge) => sent(bridge).filter((c) => c.type !== 'set_slots');
  const remove = async (user: ReturnType<typeof userEvent.setup>, n: number) => {
    await tileMenu(user, n);
    await removeByKeys(user);
  };
  /** The snapshot after the core took the program off: the next best game has its screen and its role. */
  const without0 = (s = board()): UiSnapshot => ({
    ...s,
    now: T0 + 500,
    featured: 1,
    audioTile: 1,
    tiles: s.tiles.map((t) => ({ ...t, featured: t.index === 1, audible: t.index === 1 })),
    slots: slotsView([90, 70, 50, 40, 10], [4, 1, 2, 3]),
  });

  it.each([
    ['live', {}],
    ['in a commercial', { 1: 'break', 2: 'break', 3: 'break', 4: 'break' }],
    ['delayed', { 1: 'delay', 2: 'delay', 3: 'delay', 4: 'delay' }],
    ['over', { 1: 'final', 2: 'final', 3: 'final', 4: 'final' }],
  ] as const)('the program goes with one command while the others are %s', async (_what, brk) => {
    const first = board({}, brk);
    const { bridge, user, push } = await open(first);
    await remove(user, 1);
    expect(screens(bridge)).toEqual([{ type: 'remove_slot', tile: 0 }]);
    expect(await screen.findByText('AAA–HOM off screen · the next best game fills it')).toBeInTheDocument();
    push(without0(first));
    expect(seen()).not.toContain(0);
    // Nothing follows later, and the new program can go right away.
    await remove(user, 2);
    expect(screens(bridge)).toEqual([
      { type: 'remove_slot', tile: 0 },
      { type: 'remove_slot', tile: 1 },
    ]);
  });

  it('a tile that is stuck on its way out does not hold anything up', async () => {
    const { bridge, user, push } = await open();
    // The core does not answer, and the snapshots go on showing the tile, as the program.
    vi.mocked(bridge.command).mockImplementation(() => new Promise(() => undefined));
    await remove(user, 1);
    push({ ...board(), now: T0 + 500 });
    await remove(user, 1);
    await remove(user, 3);
    push({ ...board(), now: T0 + 60_000 });
    await remove(user, 1);
    expect(screens(bridge)).toEqual([0, 0, 2, 0].map((tile) => ({ type: 'remove_slot', tile })));
    expect(screen.queryByText(/still leaving|try again/)).toBeNull();
  });

  it('a tile the cleanup closes meanwhile leaves nothing behind for the next game on it', async () => {
    const { bridge, user, push } = await open();
    await remove(user, 1);
    // The cleanup of old games closes the tile, and the next game gets its number.
    const gone = without0();
    push({
      ...gone,
      tiles: gone.tiles.filter((t) => t.index !== 0),
      slots: slotsView([0, 70, 50, 40], [1, 2, 3]),
    });
    expect(seen()).not.toContain(0);
    const next = { ...without0(), now: T0 + 10_000, slots: slotsView([95, 70, 50, 40, 10], [0, 1, 2, 3]) };
    next.games = next.games.map((g) =>
      g.id === 'g0' ? { ...g, id: 'g9', away: { ...g.away, abbr: 'NEW', name: 'Next' } } : g,
    );
    next.tiles = next.tiles.map((t) => (t.index === 0 ? { ...t, gameId: 'g9' } : t));
    push(next);
    expect(gameTile(1)).toHaveAccessibleName(/Next/);
    push({ ...next, now: T0 + 20_000 });
    expect(screens(bridge)).toEqual([{ type: 'remove_slot', tile: 0 }]);
    await remove(user, 1);
    expect(screens(bridge)).toHaveLength(2);
    expect(await screen.findByText('NEW–HOM off screen · the next best game fills it')).toBeInTheDocument();
  });
});
