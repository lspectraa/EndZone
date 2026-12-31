import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { DEFAULT_SETTINGS, type Bridge } from './bridge';
import { NoNativeMedia } from './bridge/mobileNative';
import { MobileApp } from './mobile/MobileApp';
import type { PadSnapshot } from './lib/input/gamepad';
import { game, mockBridge, slotsView, snapshot, tile } from './test/fixtures';
import { removeByKeys } from './test/rotary';
import type { Command, GameView, UiSnapshot } from './types';

/** Watch a Recommended today list in the multiview (ez-027), through both whole apps. */

const KEY = 'endzone.live.followList';
const MARKS = 'endzone.live.addAtStart';
/** Local 6:00 PM on Wed Dec 23, 2026: evening, and far from every edge of a part of the day. */
const T0 = new Date(2026, 11, 23, 18).getTime();
const SEVEN = new Date(2026, 11, 23, 19).getTime();

const live = (id: string, topRank: number, over: Partial<GameView> = {}): GameView =>
  game(id, {
    sport: 'hockey',
    away: { id, abbr: id.toUpperCase(), name: `${id} away`, color: '#2b6cb0', rank: null },
    home: { id: `${id}h`, abbr: 'HOM', name: `${id} home`, color: '#b02b4f', rank: null },
    startsAt: T0 - 60_000,
    redZone: false,
    topRank,
    ...over,
  });
const later = (id: string, topRank: number, over: Partial<GameView> = {}) =>
  live(id, topRank, { status: 'scheduled', period: 0, clockLabel: 'PRE', startsAt: SEVEN, ...over });

/** A shell with eight tiles, and the phone's four screens when `phone`. */
class Shell {
  readonly bridge: Bridge;
  games: GameView[];
  tiles = new Map<number, string>();
  screens: number[] = [];
  over: Partial<UiSnapshot> = {};
  private send: (s: UiSnapshot) => void = () => undefined;
  private readonly phone: boolean;

  constructor(games: GameView[], { phone = false, on = [] as string[] } = {}) {
    this.phone = phone;
    this.games = games;
    on.forEach((id, i) => {
      this.tiles.set(i, id);
      if (i < 4) this.screens.push(i);
    });
    this.bridge = mockBridge();
    (this.bridge as { subscribe: Bridge['subscribe'] }).subscribe = (cb) => {
      this.send = cb;
      cb(this.view());
      return () => undefined;
    };
    vi.mocked(this.bridge.watchGame).mockImplementation(async (id) => {
      for (const [i, g] of this.tiles) if (g === id) return i;
      const free = [0, 1, 2, 3, 4, 5, 6, 7].find((i) => !this.tiles.has(i));
      if (free == null) throw new Error('All 8 tiles are in use');
      this.tiles.set(free, id);
      return free;
    });
    const drop = (i: number) => {
      this.tiles.delete(i);
      this.screens = this.screens.filter((x) => x !== i);
      return Promise.resolve({ sources: [], tiles: [] });
    };
    vi.mocked(this.bridge.assignSource).mockImplementation(drop);
    vi.mocked(this.bridge.removeSource).mockImplementation((id) => drop(Number(id.slice(1))));
    vi.mocked(this.bridge.command).mockImplementation(async (c: Command) => {
      if (c.type === 'add_slot' && this.screens.length < 4) this.screens.push(c.tile);
      if (c.type === 'remove_slot') this.screens = this.screens.filter((x) => x !== c.tile);
      return { ok: true, message: null };
    });
  }

  view(): UiSnapshot {
    const on = [...this.tiles].sort(([a], [b]) => a - b);
    const first = on[0]?.[0] ?? null;
    return {
      ...snapshot(),
      mode: 'live',
      now: Date.now(),
      games: this.games,
      tiles: on.map(([i, id]) => {
        const t = tile(i, id, { featured: i === first, audible: i === first });
        return { ...t, source: { ...t.source!, id: `s${i}` } };
      }),
      featured: first,
      audioTile: first,
      scores: [],
      slots: this.phone
        ? slotsView([], this.screens, {
            candidates: on.map(([i]) => ({ tile: i, score: 50, phase: 'live', since: 0, keptFinal: false })),
          })
        : null,
      ...this.over,
    };
  }

  /** The next snapshot, and what the app does with it. */
  async push(games?: GameView[]) {
    if (games) this.games = games;
    act(() => this.send(this.view()));
    await act(async () => {
      for (let i = 0; i < 40; i += 1) await Promise.resolve();
    });
  }

  on() {
    return [...this.tiles].sort(([a], [b]) => a - b).map(([, id]) => id);
  }
  onScreen() {
    return this.screens.map((i) => this.tiles.get(i));
  }
  commands() {
    return vi
      .mocked(this.bridge.command)
      .mock.calls.map(([c]) => c.type)
      .filter((t) => t !== 'set_slots');
  }
}

const today = () => screen.getByRole('region', { name: /^Recommended today/ });
/** One part of the day. With only one, its button is in the section's header (ez-067). */
const row = (name: string) => within(today()).getByRole('region', { name: new RegExp(`^${name}`) });
/** The followed list in the desktop's side panel. */
const followed = () => screen.queryByRole('region', { name: 'Recommended list' });
const panel = () => document.querySelector<HTMLElement>('.rail');
const words = (el: HTMLElement | null) => el?.textContent.replace(/\u202f/g, ' ');

async function desktop(shell: Shell) {
  const user = userEvent.setup();
  const view = render(<App bridge={shell.bridge} />);
  await screen.findByRole('main', { name: 'Scoreboard' });
  return { user, view };
}
async function phone(shell: Shell) {
  const user = userEvent.setup();
  const view = render(<MobileApp bridge={shell.bridge} media={new NoNativeMedia()} />);
  await screen.findByRole('navigation', { name: 'Main' });
  return { user, view };
}
/** Open the phone's Controls: its Recommended list card. */
async function controls(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Controls' }));
  const sheet = screen.getByRole('dialog', { name: 'Controls' });
  return within(sheet).getByText('Recommended list').closest<HTMLElement>('.m-card')!;
}
const onMultiview = () => screen.queryByRole('main', { name: 'Multiview grid' }) != null;
const phoneTab = (name: RegExp) =>
  within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: T0 });
  localStorage.clear();
});
afterEach(() => vi.useRealTimers());

const DAY = [live('a', 1), live('b', 2), later('c', 3), live('nba', 4, { sport: 'basketball' })];

/** A full list of NFL games, and a starred NHL team's game that they would push off it (ez-078). */
const NFL = Array.from({ length: 9 }, (_, i) => `n${i + 1}`);
const starTheTeamOf = (shell: Shell, id: string) =>
  vi.mocked(shell.bridge.getSettings).mockResolvedValue({
    ...DEFAULT_SETTINGS,
    favoriteTeams: [{ id, name: `${id} away`, abbr: id.toUpperCase(), sport: 'hockey' }],
  });

describe('Watch a list on the desktop', () => {
  it('from On now: opens its games in rank order, says so in the panel, and adds a game as it starts', async () => {
    const shell = new Shell(DAY);
    const { user } = await desktop(shell);
    await user.click(within(row('On now')).getByRole('button', { name: 'Watch in multiview: On now' }));
    await shell.push();
    expect(onMultiview()).toBe(true);
    expect(shell.on()).toEqual(['a', 'b', 'nba']);
    expect(words(followed())).toContain('FollowingOn now3 games on');
    expect(panel()).toContainElement(followed());
    // It opens streams and maps them. Nothing is featured, pinned or heard.
    expect(new Set(shell.commands())).toEqual(new Set(['map_tile']));

    await shell.push([live('a', 1), live('b', 2), live('c', 3), DAY[3]!]);
    await shell.push();
    expect(shell.on()).toEqual(['a', 'b', 'nba', 'c']);
    expect(words(followed())).toContain('4 games on');
    expect(screen.getByText('C–HOM started · tile 4')).toBeInTheDocument();
  });

  it('has a favorite team’s game on a full list, and opens it with the rest (ez-078)', async () => {
    const nfl = NFL.map((id, i) => live(id, i + 2, { sport: 'pro_football' }));
    const shell = new Shell([...nfl, live('star', 1)]);
    starTheTeamOf(shell, 'star');
    const { user } = await desktop(shell);
    await waitFor(() => expect(row('On now')).toHaveTextContent('star away'));
    expect(row('On now')).toHaveTextContent('8 of 10 games');
    await user.click(within(today()).getByRole('button', { name: /^Watch in multiview/ }));
    for (let i = 0; i < 2; i += 1) await shell.push();
    expect(shell.on()).toEqual([...NFL.slice(0, 7), 'star']);
    expect(words(followed())).toContain('8 games on');
    // It is a tile like the others: not featured, pinned or heard by itself.
    expect(new Set(shell.commands())).toEqual(new Set(['map_tile']));
  });

  it('from This evening: waits on the multiview, then opens each game when it starts', async () => {
    const shell = new Shell(DAY);
    const { user } = await desktop(shell);
    await user.click(within(row('This evening')).getByRole('button', { name: /^Watch in multiview/ }));
    expect(onMultiview()).toBe(true);
    expect(shell.on()).toEqual([]);
    expect(words(followed())).toContain('This eveningNone on yet · next 7:00 PM');
    await shell.push([live('a', 1), live('b', 2), live('c', 3)]);
    await shell.push();
    expect(shell.on()).toEqual(['c']);
    expect(words(followed())).toContain('1 game on');
  });

  it('follows what the row shows: the page’s sport chip narrows the list', async () => {
    localStorage.setItem('endzone.live.view', JSON.stringify({ sport: 'pbb' }));
    const shell = new Shell(DAY);
    const { user } = await desktop(shell);
    expect(row('On now')).toHaveTextContent('1 game');
    await user.click(within(today()).getByRole('button', { name: /^Watch in multiview/ }));
    await shell.push();
    expect(shell.on()).toEqual(['nba']);
    expect(words(followed())).toContain('On now · NBA');
  });

  it('the row says it is being watched, goes back to it, and stops with the games left on', async () => {
    const shell = new Shell(DAY);
    const { user } = await desktop(shell);
    await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
    await shell.push();
    await user.click(screen.getByRole('button', { name: 'Live' }));
    expect(within(row('This evening')).getByRole('button', { name: /^Watch in multiview/ })).toBeVisible();
    await user.click(
      within(row('On now')).getByRole('button', { name: 'Watching On now, go to the multiview' }),
    );
    expect(onMultiview()).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Live' }));
    await user.click(within(row('On now')).getByRole('button', { name: 'Stop following On now' }));
    expect(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ })).toBeVisible();
    await shell.push([live('a', 1), live('b', 2), live('c', 3), DAY[3]!]);
    expect(shell.on()).toEqual(['a', 'b', 'nba']);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('switches and stops from the side panel', async () => {
    const shell = new Shell(DAY);
    const { user } = await desktop(shell);
    await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
    await shell.push();
    expect(panel()).toContainElement(followed());
    await user.click(within(followed()!).getByRole('button', { name: 'Switch list' }));
    // The picker is in the panel too, not over the video.
    const menu = within(followed()!).getByRole('dialog', { name: 'Recommended list' });
    expect(
      within(menu)
        .getAllByRole('radio')
        .map((r) => words(r)),
    ).toEqual(['Offyou pick the games', 'On now3 games', 'This evening1 game · from 7:00 PM']);
    expect(within(menu).getByRole('radio', { name: /^On now/ })).toBeChecked();
    await user.click(within(menu).getByRole('radio', { name: /^This evening/ }));
    expect(screen.queryByRole('dialog', { name: 'Recommended list' })).toBeNull();
    expect(words(followed())).toContain('This evening');
    // The old list's games stay on while there is room.
    expect(shell.on()).toEqual(['a', 'b', 'nba']);
    await user.click(within(followed()!).getByRole('button', { name: 'Stop following This evening' }));
    expect(followed()).toBeNull();
    expect(shell.on()).toEqual(['a', 'b', 'nba']);
  });

  it('is picked with L and the arrow keys, from the control bar’s List menu', async () => {
    const shell = new Shell(DAY, { on: ['b'] });
    const { user } = await desktop(shell);
    // Not a key on the other pages.
    await user.keyboard('l');
    await user.click(screen.getByRole('button', { name: 'Multiview' }));
    expect(screen.queryByRole('dialog', { name: 'Recommended list' })).toBeNull();
    const button = screen.getByRole('button', { name: 'Recommended list: Off' });
    expect(button).toHaveAttribute('aria-keyshortcuts', 'L');
    await user.keyboard('l');
    expect(screen.getByRole('radio', { name: /^Off/ })).toHaveFocus();
    await user.keyboard('{ArrowDown}{Enter}');
    await shell.push();
    expect(shell.on()).toEqual(['b', 'a', 'nba']);
    expect(screen.getByRole('button', { name: 'Recommended list: On now' })).toBeInTheDocument();
    await user.keyboard('l');
    expect(within(followed()!).getByRole('radio', { name: /^On now/ })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Recommended list' })).toBeNull();
    expect(followed()).not.toBeNull();
  });

  it('offers the lists with no game on the multiview, and closes on a press elsewhere', async () => {
    const shell = new Shell(DAY);
    const { user } = await desktop(shell);
    await user.click(screen.getByRole('button', { name: 'Multiview' }));
    expect(followed()).toBeNull();
    await user.keyboard('l');
    expect(words(followed())).toContain('No list followed');
    await user.click(screen.getByRole('heading', { name: /No games/ }));
    expect(followed()).toBeNull();
  });

  it('keeps a picked layout’s size, and a game closed from its tile stays closed', async () => {
    localStorage.setItem('endzone.layout', 'quad');
    const shell = new Shell([...DAY, live('d', 5), live('e', 6)], { on: ['mine'] });
    const { user } = await desktop(shell);
    await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
    await shell.push();
    expect(shell.on()).toEqual(['mine', 'a', 'b', 'nba']);
    expect(words(followed())).toContain('3 of 5 games on · 2 waiting for a tile');
    // Remove in the side panel, on the tile with the game b.
    const panel = document.querySelector<HTMLElement>('.rail')!;
    await user.click(within(panel).getAllByRole('button', { name: /^Remove/ })[2]!);
    await shell.push();
    await shell.push();
    expect(shell.on()).toEqual(['mine', 'a', 'd', 'nba']);
    expect(shell.bridge.removeSource).toHaveBeenCalledTimes(1);
  });

  it('goes with the panel in game fullscreen, where L opens the picker from the control bar', async () => {
    const shell = new Shell(DAY);
    const { user } = await desktop(shell);
    await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
    await shell.push();
    await user.keyboard('f');
    // The rest of the app's chrome is hidden there, the panel with it.
    expect(document.querySelector('.app')).toHaveAttribute('data-fullscreen', '1');
    expect(panel()).toContainElement(followed());
    await user.keyboard('l');
    expect(within(followed()!).queryByRole('dialog')).toBeNull();
    const bar = screen.getByRole('region', { name: 'Player controls' });
    expect(within(bar).getByRole('radio', { name: /^On now/ })).toBeChecked();
    await user.keyboard('{Escape}');
    await shell.push([live('a', 1), live('b', 2), live('c', 3), DAY[3]!]);
    expect(shell.on()).toContain('c');
  });

  it('goes on after a reload', async () => {
    const shell = new Shell(DAY);
    const { user, view } = await desktop(shell);
    await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
    await shell.push();
    view.unmount();
    const again = new Shell([live('a', 1), live('b', 2), live('c', 3), DAY[3]!], { on: shell.on() });
    await desktop(again);
    expect(within(today()).getByRole('button', { name: /^Watching On now/ })).toBeInTheDocument();
    await again.push();
    expect(again.on()).toEqual(['a', 'b', 'nba', 'c']);
  });

  it('puts nothing over the grid: the stage is what it is with no list', async () => {
    const shell = new Shell(DAY, { on: ['a', 'b', 'nba'] });
    const { user } = await desktop(shell);
    await user.click(screen.getByRole('button', { name: 'Multiview' }));
    const app = document.querySelector('.app')!;
    const stage = () => screen.getByRole('main', { name: 'Multiview grid' });
    /** The app's classes, and all it draws up to and including the stage. */
    const drawn = () => {
      const parts = [...app.children].map((el) => `${el.tagName}.${el.className}`);
      return [app.className, ...parts.slice(0, [...app.children].indexOf(stage()) + 1)];
    };
    expect(followed()).toBeNull();
    const before = drawn();
    await user.click(screen.getByRole('button', { name: 'Live' }));
    await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
    await shell.push();
    expect(panel()).toContainElement(followed());
    expect(drawn()).toEqual(before);
    expect(stage()).not.toContainElement(followed());
    // Only the multiview's panel has it. On Live the list's own row does.
    await user.click(screen.getByRole('button', { name: 'Live' }));
    expect(panel()).not.toBeNull();
    expect(followed()).toBeNull();
  });

  it('with the panel hidden, switches and stops from the control bar', async () => {
    const shell = new Shell(DAY);
    const { user } = await desktop(shell);
    await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
    await shell.push();
    await user.click(screen.getByRole('button', { name: 'Panel' }));
    expect(panel()).toBeNull();
    const bar = screen.getByRole('region', { name: 'Player controls' });
    await user.keyboard('l');
    expect(panel()).toBeNull();
    expect(within(bar).getByRole('radio', { name: /^On now/ })).toHaveFocus();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(JSON.parse(localStorage.getItem(KEY)!)).toMatchObject({ list: 'evening' });
    await user.click(within(bar).getByRole('button', { name: 'Recommended list: This evening' }));
    await user.click(within(bar).getByRole('radio', { name: /^Off/ }));
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(shell.on()).toEqual(['a', 'b', 'nba']);
    expect(localStorage.getItem('endzone.rail')).toBe('0');
  });

  it('with the panel hidden and no control bar, L shows the panel while the picker is open', async () => {
    const shell = new Shell(DAY);
    const { user } = await desktop(shell);
    await user.click(within(row('This evening')).getByRole('button', { name: /^Watch in multiview/ }));
    await user.click(screen.getByRole('button', { name: 'Panel' }));
    expect(panel()).toBeNull();
    expect(screen.queryByRole('region', { name: 'Player controls' })).toBeNull();
    await user.keyboard('l');
    expect(words(followed())).toContain('This eveningNone on yet');
    expect(within(panel()!).getByRole('radio', { name: /^This evening/ })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(panel()).toBeNull();
    await user.keyboard('l{Home}{Enter}');
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(panel()).toBeNull();
    // The choice to hide it is as it was.
    expect(localStorage.getItem('endzone.rail')).toBe('0');
  });

  it('keeps focus in the panel after Stop, and after Off', async () => {
    const shell = new Shell(DAY);
    const { user } = await desktop(shell);
    await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
    await shell.push();
    act(() => within(followed()!).getByRole('button', { name: 'Stop following On now' }).focus());
    await user.keyboard('{Enter}');
    expect(followed()).toBeNull();
    expect(within(panel()!).getByRole('button', { name: 'Show A–HOM' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Live' }));
    await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
    act(() => within(followed()!).getByRole('button', { name: 'Switch list' }).focus());
    await user.keyboard('{Enter}{Home}{Enter}');
    expect(followed()).toBeNull();
    expect(within(panel()!).getByRole('button', { name: 'Show A–HOM' })).toHaveFocus();
  });

  it('is reached, switched and stopped with a controller', async () => {
    const shell = new Shell(DAY);
    let send: (pads: PadSnapshot[]) => void = () => undefined;
    shell.bridge.onPads = (cb) => {
      send = cb;
      return () => undefined;
    };
    const press = (button: number) => {
      const pad = (on: boolean): PadSnapshot => ({
        id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)',
        index: 0,
        connected: true,
        mapping: 'standard',
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, (_, i) => ({
          pressed: on && i === button,
          value: on && i === button ? 1 : 0,
        })),
      });
      act(() => send([pad(true)]));
      act(() => send([pad(false)]));
    };
    const [A, VIEW, UP, DOWN, RIGHT] = [0, 8, 12, 13, 15] as const;
    // jsdom has no layout. These are the boxes Chrome gives at 1440x900; the rest have no size.
    const boxes: [string, number, number, number, number][] = [
      ['[data-tile="1"]', 767, 98, 373, 209],
      ['.rail-list .rl-a button:first-child', 1161, 197, 103, 30],
      ['.rail-list .rl-a button:last-child', 1274, 197, 56, 30],
      ['.rail-streams li:first-child button:first-child', 1157, 325, 46, 21],
    ];
    const rects = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const [, x, y, w, h] = boxes.find(([sel]) => this.matches(sel)) ?? ['', 0, 0, 0, 0];
      return new DOMRect(x, y, w, h);
    });
    try {
      const { user } = await desktop(shell);
      await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
      await shell.push();
      const button = (name: string) => within(followed()!).getByRole('button', { name });
      act(() => document.querySelector<HTMLElement>('[data-tile="1"]')!.focus());
      press(RIGHT);
      expect(button('Switch list')).toHaveFocus();
      press(RIGHT);
      expect(button('Stop following On now')).toHaveFocus();
      // From the first stream under it, Up comes back, though the tile is nearer.
      act(() => within(panel()!).getByRole('button', { name: 'Show A–HOM' }).focus());
      press(UP);
      expect(button('Switch list')).toHaveFocus();

      press(A);
      expect(within(followed()!).getByRole('radio', { name: /^On now/ })).toHaveFocus();
      press(DOWN);
      press(A);
      expect(words(followed())).toContain('FollowingThis evening');
      expect(button('Switch list')).toHaveFocus();
      // View hides the panel, and a picker open in it.
      press(A);
      press(VIEW);
      expect(panel()).toBeNull();
      press(VIEW);
      expect(within(followed()!).queryByRole('dialog')).toBeNull();

      act(() => button('Stop following This evening').focus());
      press(A);
      expect(localStorage.getItem(KEY)).toBeNull();
      expect(shell.on()).toEqual(['a', 'b', 'nba']);
    } finally {
      rects.mockRestore();
    }
  });

  it('changes nothing until a list is picked', async () => {
    const shell = new Shell(DAY, { on: ['a'] });
    const { user } = await desktop(shell);
    await user.click(screen.getByRole('button', { name: 'Multiview' }));
    await shell.push([live('a', 1), live('b', 2), live('c', 3)]);
    expect(followed()).toBeNull();
    expect(shell.bridge.watchGame).not.toHaveBeenCalled();
    expect(shell.bridge.assignSource).not.toHaveBeenCalled();
  });
});

describe('Watch a list on the phone', () => {
  it('from On now: fills the free screens in rank order, and Controls says where it stands', async () => {
    const games = [...DAY, live('d', 5), live('e', 6)];
    const shell = new Shell(games, { phone: true, on: ['mine'] });
    const { user } = await phone(shell);
    await user.click(within(row('On now')).getByRole('button', { name: 'Watch in multiview: On now' }));
    expect(phoneTab(/Multiview/)).toHaveAttribute('aria-current', 'page');
    await shell.push();
    await shell.push();
    // The row shows all five live games; three screens are free. "mine" is not touched.
    expect(shell.onScreen()).toEqual(['mine', 'a', 'b', 'nba']);
    await shell.push();
    expect(words(await controls(user))).toContain('FollowingOn now3 of 5 games on · 2 waiting for a tile');
    expect(shell.commands().filter((c) => c !== 'map_tile')).toEqual(['add_slot', 'add_slot', 'add_slot']);
  });

  it('a game that starts takes the screen of the lowest-ranked list game', async () => {
    const shell = new Shell([...DAY, live('d', 5)], { phone: true });
    const { user } = await phone(shell);
    await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
    for (let i = 0; i < 3; i += 1) await shell.push();
    expect(shell.onScreen()).toEqual(['a', 'b', 'nba', 'd']);
    await shell.push([live('a', 1), live('b', 2), live('c', 3), DAY[3]!, live('d', 5)]);
    for (let i = 0; i < 3; i += 1) await shell.push();
    expect(shell.onScreen()).toEqual(['a', 'b', 'nba', 'c']);
  });

  it('a favorite team’s game on a full list opens when it starts (ez-078)', async () => {
    const nfl = NFL.map((id, i) => later(id, i + 2, { sport: 'pro_football' }));
    const shell = new Shell([...nfl, later('star', 1)], { phone: true });
    starTheTeamOf(shell, 'star');
    const { user } = await phone(shell);
    await waitFor(() => expect(row('This evening')).toHaveTextContent('star away'));
    expect(row('This evening')).toHaveTextContent('8 of 10 games');
    await user.click(within(row('This evening')).getByRole('button', { name: /^Watch in multiview/ }));
    // The ninth NFL game is not on the list, so it does not open.
    const started = nfl.map((g) => (g.id === 'n9' ? live('n9', 10, { sport: 'pro_football' }) : g));
    await shell.push([...started, live('star', 1)]);
    for (let i = 0; i < 2; i += 1) await shell.push();
    expect(shell.onScreen()).toEqual(['star']);
  });

  it('waits for the old game to leave the screen, when the engine takes a moment', async () => {
    const shell = new Shell([...DAY, live('d', 5)], { phone: true });
    const { user } = await phone(shell);
    await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
    for (let i = 0; i < 3; i += 1) await shell.push();
    await shell.push([live('a', 1), live('b', 2), live('c', 3), DAY[3]!, live('d', 5)]);
    // "c" has a stream, and "d" is still on screen in this snapshot.
    shell.over = { slots: { ...shell.view().slots!, order: [0, 1, 2, 3] } };
    await shell.push();
    shell.over = {};
    for (let i = 0; i < 2; i += 1) await shell.push();
    expect(shell.onScreen()).toEqual(['a', 'b', 'nba', 'c']);
  });

  it('a game taken off the screen stays off, and the next one takes its place', async () => {
    const shell = new Shell([live('a', 1), live('b', 2), live('d', 3), live('e', 4), live('f', 5)], {
      phone: true,
    });
    const { user } = await phone(shell);
    await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
    for (let i = 0; i < 3; i += 1) await shell.push();
    expect(shell.onScreen()).toEqual(['a', 'b', 'd', 'e']);
    // The menu of the fourth tile.
    screen.getByRole('button', { name: /^Tile 4:/ }).focus();
    await user.keyboard('{ContextMenu}');
    await screen.findByRole('button', { name: /^Remove/ });
    await removeByKeys(user);
    // "f" is on the list once "e" has ended.
    await shell.push([live('a', 1), live('b', 2), live('d', 3), live('f', 4), live('e', 5)]);
    for (let i = 0; i < 3; i += 1) await shell.push();
    expect(shell.onScreen()).toEqual(['a', 'b', 'd', 'f']);
  });

  it('switches and stops from Controls, with the games left on', async () => {
    const shell = new Shell(DAY, { phone: true });
    const { user } = await phone(shell);
    await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
    for (let i = 0; i < 3; i += 1) await shell.push();
    await user.click(within(await controls(user)).getByRole('button', { name: 'Switch list' }));
    const sheet = screen.getByRole('dialog', { name: 'Recommended list' });
    expect(within(sheet).getByRole('radio', { name: /^On now/ })).toBeChecked();
    await user.click(within(sheet).getByRole('radio', { name: /^This evening/ }));
    const card = await controls(user);
    expect(words(card)).toContain('FollowingThis evening');
    await user.click(within(card).getByRole('button', { name: 'Stop following This evening' }));
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(shell.onScreen()).toEqual(['a', 'b', 'nba']);
    // The sheet stays open, and focus stays on the card.
    expect(words(card)).toContain('No list followed');
    expect(within(card).queryByRole('button', { name: /^Stop/ })).toBeNull();
    expect(within(card).getByRole('button', { name: 'Choose a list' })).toHaveFocus();
  });

  it('puts nothing over the wall: the stage is what it is with no list', async () => {
    const shell = new Shell(DAY, { phone: true, on: ['a', 'b', 'nba'] });
    const { user } = await phone(shell);
    await user.click(phoneTab(/Multiview/));
    const stage = screen.getByRole('main', { name: 'Multiview' });
    const wall = stage.querySelector<HTMLElement>('.m-wall')!;
    const drawn = () =>
      [stage, wall].map((at) => [...at.children].map((el) => `${el.tagName}.${el.className}`));
    const before = drawn();
    await user.click(phoneTab(/Live/));
    await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
    await shell.push();
    expect(localStorage.getItem(KEY)).not.toBeNull();
    expect(drawn()).toEqual(before);
    expect(within(wall).queryByText(/Following/)).toBeNull();
    expect(within(wall).queryByRole('button', { name: /^(Switch list|Stop)/ })).toBeNull();
  });

  it('has one place in Controls, first, with a list followed or not', async () => {
    const shell = new Shell(DAY, { phone: true, on: ['a'] });
    const { user } = await phone(shell);
    await user.click(phoneTab(/Multiview/));
    const first = () => screen.getByRole('dialog', { name: 'Controls' }).querySelector('.m-card');
    let card = await controls(user);
    expect(first()).toBe(card);
    expect(within(card).queryByRole('button', { name: /^Stop/ })).toBeNull();
    await user.click(within(card).getByRole('button', { name: 'Choose a list' }));
    await user.click(screen.getByRole('radio', { name: /^This evening/ }));
    card = await controls(user);
    expect(first()).toBe(card);
    expect(words(card)).toContain('FollowingThis eveningNone on yet · next 7:00 PM');
    expect(screen.getAllByRole('button', { name: 'Switch list' })).toHaveLength(1);
  });

  it('the row says it is being watched; a list is picked from Controls too', async () => {
    const shell = new Shell(DAY, { phone: true, on: ['a'] });
    const { user } = await phone(shell);
    await user.click(phoneTab(/Multiview/));
    await user.click(screen.getByRole('button', { name: /Controls/ }));
    const card = screen.getByText('Recommended list').closest<HTMLElement>('.m-card')!;
    expect(card).toHaveTextContent('No list followed');
    await user.click(within(card).getByRole('button', { name: 'Choose a list' }));
    await user.click(screen.getByRole('radio', { name: /^On now/ }));
    for (let i = 0; i < 3; i += 1) await shell.push();
    expect(shell.onScreen()).toEqual(['a', 'b', 'nba']);
    await user.click(phoneTab(/Live/));
    expect(within(row('On now')).getByRole('button', { name: /^Watching On now/ })).toBeInTheDocument();
    await user.click(within(row('On now')).getByRole('button', { name: 'Stop following On now' }));
    expect(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ })).toBeInTheDocument();
  });
});

describe('Add at game start (ez-020) beside a followed list', () => {
  const full = [live('a', 1), live('b', 2), live('d', 3), live('e', 4)];

  it.each([
    ['desktop', false],
    ['phone', true],
  ])('%s: a marked game still opens at its start, on a tile the list gives up', async (_, isPhone) => {
    localStorage.setItem(MARKS, '["mark"]');
    localStorage.setItem('endzone.layout', 'quad');
    const shell = new Shell([...full, later('mark', 9)], { phone: isPhone });
    const { user } = await (isPhone ? phone(shell) : desktop(shell));
    await user.click(within(row('On now')).getByRole('button', { name: /^Watch in multiview/ }));
    for (let i = 0; i < 3; i += 1) await shell.push();
    expect(shell.on()).toEqual(['a', 'b', 'd', 'e']);
    await shell.push([...full, live('mark', 9)]);
    for (let i = 0; i < 4; i += 1) await shell.push();
    expect(shell.on()).toEqual(['a', 'b', 'd', 'mark']);
    expect(localStorage.getItem(MARKS)).toBeNull();
    if (isPhone) {
      expect(shell.onScreen()).toEqual(['a', 'b', 'd', 'mark']);
      return;
    }
    // Added by its own mark, not by the list. The phone shows one toast at a time.
    expect(screen.getAllByText(/^MARK–HOM added · tile \d$/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/every tile is busy/)).toBeNull();
  });
});
