import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bridge } from '../bridge';
import { NoNativeMedia } from '../bridge/mobileNative';
import { game, mockBridge, slotsView, snapshot, tile } from '../test/fixtures';
import { layOut, onArc } from '../test/rotary';
import type { SlotsView, UiSnapshot } from '../types';
import { MobileApp } from './MobileApp';

// A Multiview tile's rotary menu (ez-072) in the app: which corner it opens in for the tile that was held,
// how that tile makes room, and what is under it afterwards.

const NAMES = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'];
function board(slots: Partial<SlotsView> = {}): UiSnapshot {
  return {
    ...snapshot(),
    now: 1_000_000,
    games: NAMES.map((abbr, n) =>
      game(`g${n}`, {
        away: { id: `a${n}`, abbr, name: `Away ${n}`, color: '#336699', rank: null },
        home: { id: `h${n}`, abbr: 'HOM', name: `Home ${n}`, color: '#996633', rank: null },
      }),
    ),
    tiles: NAMES.map((_, n) => tile(n, `g${n}`, { featured: n === 0, audible: n === 0 })),
    featured: 0,
    audioTile: 0,
    scores: [],
    news: [],
    slots: slotsView([90, 70, 50, 40, 10], [0, 1, 2, 3], slots),
  };
}

type Rect = { left: number; top: number; width: number; height: number };
const at = (left: number, top: number, width: number, height: number): Rect => ({ left, top, width, height });
const WALL = at(0, 0, 390, 844);
let places: Record<string, Rect> = {};
/** Where the tiles are. The disc is a point in the corner the menu is in. */
function arrange(tiles: Rect[], wall = WALL) {
  places = Object.fromEntries(tiles.map((r, i) => [`.m-tile[data-tile="${i}"]`, r]));
  layOut(() => ({
    ...places,
    '.m-wall': wall,
    ".m-rot[data-corner='left'] .m-rot-disc": at(wall.left, wall.top + wall.height, 0, 0),
    ".m-rot[data-corner='right'] .m-rot-disc": at(wall.left + wall.width, wall.top + wall.height, 0, 0),
  }));
}
/** 1×N: every game is as wide as the screen. */
const STACK = [0, 1, 2, 3].map((i) => at(0, 40 + i * 200, 390, 196));
/** One wide game over two columns. */
const COLUMNS = [at(0, 40, 390, 219), at(0, 262, 194, 109), at(196, 262, 194, 109), at(0, 420, 194, 109)];
/** One wide game over a row of three. */
const THIRDS = [at(0, 40, 390, 219), at(0, 262, 129, 73), at(131, 262, 128, 73), at(261, 262, 129, 73)];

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
  const tabs = within(await screen.findByRole('navigation', { name: 'Main' }));
  await user.click(tabs.getByRole('button', { name: /Multiview/ }));
  await screen.findByRole('main', { name: 'Multiview' });
  return { bridge, user, push: (s: UiSnapshot) => act(() => send(s)) };
}
const gameTile = (n: number) => document.querySelector<HTMLElement>(`.m-tile[data-tile="${n - 1}"]`)!;
const menuOf = (n: number) => screen.queryByRole('dialog', { name: new RegExp(`^Tile ${n}, `) });
const app = () => document.querySelector('.m-app')!;
const sent = (bridge: Bridge) => vi.mocked(bridge.command).mock.calls.map(([c]) => c);
const back = () => {
  let handled = false;
  act(() => {
    handled = (window as Window & { __endzoneBack?: () => boolean }).__endzoneBack?.() ?? false;
  });
  return handled;
};
const show = (n: number) => {
  act(() => gameTile(n).focus());
  fireEvent.keyDown(gameTile(n), { key: 'ContextMenu' });
  return menuOf(n)!;
};
const gone = () => waitFor(() => expect(document.querySelector('.m-rot')).toBeNull());
const finger = (el: Element, kind: 'pointerDown' | 'pointerMove' | 'pointerUp', p: object) =>
  fireEvent[kind](el, { pointerId: 1, pointerType: 'touch', button: 0, ...p });
const tap = (el: Element) => {
  finger(el, 'pointerDown', { clientX: 100, clientY: 700 });
  finger(el, 'pointerUp', { clientX: 100, clientY: 700 });
  fireEvent.click(el, { detail: 1 });
};

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 844);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the corner of the menu', () => {
  it.each<[string, Rect[], number, 'left' | 'right']>([
    ['a full-width tile', STACK, 1, 'right'],
    ['a full-width tile at the bottom', STACK, 4, 'right'],
    ['the full-width tile over two columns', COLUMNS, 1, 'right'],
    ['a left-column tile', COLUMNS, 2, 'left'],
    ['a right-column tile', COLUMNS, 3, 'right'],
    ['a left-column tile with no neighbour', COLUMNS, 4, 'left'],
    ['the left one of three', THIRDS, 2, 'left'],
    ['the centre one of three', THIRDS, 3, 'right'],
    ['the right one of three', THIRDS, 4, 'right'],
  ])('for %s', async (_, tiles, n, corner) => {
    arrange(tiles);
    await open();
    expect(show(n)).toHaveAttribute('data-corner', corner);
  });

  it('goes by the same rules sideways', async () => {
    const wall = at(0, 0, 844, 390);
    arrange([at(0, 77, 421, 237), at(423, 77, 421, 237), at(0, 0, 0, 0), at(0, 0, 0, 0)], wall);
    await open();
    expect(show(1)).toHaveAttribute('data-corner', 'left');
    expect(back()).toBe(true);
    await gone();
    expect(show(2)).toHaveAttribute('data-corner', 'right');
  });

  it('stays when the games move while it is open, and is picked again when the screen turns', async () => {
    arrange(COLUMNS);
    const { push } = await open();
    show(2);
    arrange([COLUMNS[0]!, COLUMNS[2]!, COLUMNS[1]!, COLUMNS[3]!]);
    push({ ...board({ order: [0, 2, 1, 3] }), now: 1_001_000 });
    expect(menuOf(2)).toHaveAttribute('data-corner', 'left');
    vi.stubGlobal('innerWidth', 844);
    vi.stubGlobal('innerHeight', 390);
    fireEvent(window, new Event('resize'));
    await waitFor(() => expect(menuOf(2)).toHaveAttribute('data-corner', 'right'));
  });
});

describe('the tile it is for', () => {
  it('lifts 6 px over the scrim, and goes back as the menu closes', async () => {
    arrange(COLUMNS);
    await open();
    show(2);
    expect(app()).toHaveAttribute('data-menu', 'open');
    expect(gameTile(2)).toHaveAttribute('data-rise', 'over');
    expect(gameTile(2).style.getPropertyValue('--m-rise')).toBe('-6px');
    expect(document.querySelectorAll('.m-tile[data-rise]')).toHaveLength(1);
    expect(back()).toBe(true);
    expect(app()).toHaveAttribute('data-menu', 'closing');
    expect(gameTile(2).style.getPropertyValue('--m-rise')).toBe('0px');
    await gone();
    expect(app()).not.toHaveAttribute('data-menu');
    expect(gameTile(2)).not.toHaveAttribute('data-rise');
  });

  it('goes up out of the disc’s way when it is low on the screen', async () => {
    arrange(STACK);
    await open();
    show(4);
    // 640–836 becomes 264–460: 12 px over the disc, which starts at 472.
    expect(gameTile(4).style.getPropertyValue('--m-rise')).toBe('-376px');
    expect(gameTile(4)).toHaveAttribute('data-wide', '1');
  });

  it('stays under the disc when it fills the screen', async () => {
    arrange([at(0, 40, 390, 760), ...STACK.slice(1)]);
    await open();
    show(1);
    expect(gameTile(1)).toHaveAttribute('data-rise', 'under');
  });
});

describe('from the hold to the action', () => {
  it('opens under the finger that held the tile, and its release does nothing', async () => {
    arrange(COLUMNS);
    const { bridge } = await open();
    vi.useFakeTimers();
    const p = { clientX: 90, clientY: 300 };
    finger(gameTile(2), 'pointerDown', p);
    act(() => vi.advanceTimersByTime(1_000));
    expect(menuOf(2)).toHaveAttribute('data-corner', 'left');
    finger(gameTile(2), 'pointerUp', p);
    fireEvent.click(document.querySelector('.m-rot-scrim')!, { detail: 1 });
    expect(app()).toHaveAttribute('data-menu', 'open');
    expect(sent(bridge).filter((c) => c.type !== 'set_slots')).toEqual([]);
  });

  it('runs a neighbour on the first tap', async () => {
    arrange(COLUMNS);
    const { bridge } = await open();
    const menu = show(2);
    const pin = within(menu).getByRole('button', { name: /^Pin tile/ });
    expect(pin).not.toHaveAttribute('data-on');
    tap(pin);
    expect(sent(bridge)).toContainEqual({ type: 'toggle_pin', tile: 1 });
    await gone();
    expect(gameTile(2)).toHaveFocus();
  });

  it('turns to an entry that was out of sight, and runs that', async () => {
    arrange(COLUMNS);
    await open();
    const menu = show(2);
    const wheel = menu.querySelector('.m-rot-wheel')!;
    const slot = () => menu.querySelector('.m-rot-b[data-on]')!;
    for (let i = 0; i < 12 && slot().getAttribute('aria-label') !== 'Swap game'; i += 1) {
      finger(wheel, 'pointerDown', onArc('left', 45));
      finger(wheel, 'pointerMove', onArc('left', 36));
      finger(wheel, 'pointerMove', onArc('left', 27));
      // The finger rests before it lets go: not a flick.
      await act(() => new Promise((done) => setTimeout(done, 110)));
      finger(wheel, 'pointerUp', onArc('left', 27));
    }
    expect(slot()).toHaveAccessibleName('Swap game');
    tap(slot());
    expect(await screen.findByRole('dialog', { name: 'Swap game' })).toBeInTheDocument();
    expect(document.querySelector('.m-rot')).toBeNull();
    // The menu on its way out does not take the sheet with it.
    await act(() => new Promise((done) => setTimeout(done, 300)));
    expect(screen.getByRole('dialog', { name: 'Swap game' })).toBeInTheDocument();
  });

  it('takes the tile off after a hold on the chip, not after a tap', async () => {
    arrange(COLUMNS);
    const { bridge } = await open();
    const chip = within(show(2)).getByRole('button', { name: 'Remove tile' });
    vi.useFakeTimers();
    tap(chip);
    act(() => vi.advanceTimersByTime(1_000));
    const removed = () => sent(bridge).filter((c) => c.type === 'remove_slot');
    expect(removed()).toEqual([]);
    expect(menuOf(2)).toBeInTheDocument();
    finger(chip, 'pointerDown', { clientX: 0, clientY: 0 });
    act(() => vi.advanceTimersByTime(600));
    expect(removed()).toEqual([{ type: 'remove_slot', tile: 1 }]);
  });
});

describe('Android Back', () => {
  it('closes the question, then the menu, and then has the page again', async () => {
    arrange(COLUMNS);
    const { bridge } = await open();
    fireEvent.click(within(show(3)).getByRole('button', { name: 'Remove tile' }));
    expect(screen.getByRole('alertdialog', { name: 'Remove tile?' })).toBeInTheDocument();
    expect(back()).toBe(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(menuOf(3)).toBeInTheDocument();
    expect(back()).toBe(true);
    await gone();
    expect(screen.getByRole('main', { name: 'Multiview' })).toBeInTheDocument();
    expect(sent(bridge).filter((c) => c.type === 'remove_slot')).toEqual([]);
  });
});

it('closes by itself when its game is taken away', async () => {
  arrange(COLUMNS);
  const { push } = await open();
  show(3);
  const next = board({ order: [0, 1, 3] });
  push({ ...next, tiles: next.tiles.filter((t) => t.index !== 2) });
  await gone();
  expect(app()).not.toHaveAttribute('data-menu');
});
