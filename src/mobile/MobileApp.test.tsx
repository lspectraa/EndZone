import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NoNativeMedia,
  parseNativeState,
  type MediaCommand,
  type NativeEvent,
  type NativeMedia,
} from '../bridge/mobileNative';
import { breakdown, game, mockBridge, slotsView, snapshot, tile } from '../test/fixtures';
import { removeByKeys } from '../test/rotary';
import { DEFAULT_SETTINGS, type Bridge } from '../bridge';
import { localDay } from '../lib/format';
import type { NewsPage, NewsView, SlotsView, TileScore, UiSnapshot } from '../types';
import { hintAnchor } from './lib/hintAnchor';
import { PREFS_KEY } from './lib/prefs';
import { MobileApp } from './MobileApp';

const { failPlayback, freezePlayback } = vi.hoisted(() => ({
  failPlayback: { tile: null as number | null },
  freezePlayback: {
    tile: null as number | null,
    /** Makes the stream of a tile fail for good. */
    fail: new Map<number, (message: string) => void>(),
  },
}));

vi.mock('../players', async () => {
  const actual = await vi.importActual<typeof import('../players')>('../players');
  return {
    ...actual,
    createPlayer: (
      source: Parameters<typeof actual.createPlayer>[0],
      tile: number,
      opts: Parameters<typeof actual.createPlayer>[2],
    ) => {
      if (freezePlayback.tile != null && source.kind === 'stream_url') {
        const frozen = freezePlayback.tile === tile;
        return {
          backend: 'hls' as const,
          canReadFrames: false,
          attach: (el: HTMLElement) => {
            const video = document.createElement('video');
            Object.defineProperty(video, 'paused', { configurable: true, get: () => false });
            Object.defineProperty(video, 'readyState', { configurable: true, get: () => 4 });
            Object.defineProperty(video, 'currentTime', {
              configurable: true,
              get: () => (frozen ? 12 : Date.now() / 1000),
              set: () => undefined,
            });
            el.append(video);
          },
          isExternalWindow: false,
          setMuted: () => undefined,
          setVolume: () => undefined,
          setQuality: () => undefined,
          onError: (cb: (message: string) => void) => void freezePlayback.fail.set(tile, cb),
          destroy: () => undefined,
        };
      }
      const pl = actual.createPlayer(source, tile, opts);
      if (failPlayback.tile !== tile) return pl;
      let report: ((message: string) => void) | null = null;
      const prev = pl.onError?.bind(pl);
      pl.onError = (cb) => {
        report = cb;
        prev?.(cb);
      };
      const attach = pl.attach.bind(pl);
      pl.attach = (el) => {
        attach(el);
        report?.('The server refused the stream (HTTP 403).');
      };
      return pl;
    },
  };
});

// Fictional placeholder teams only.
const ABBR = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'];
const T0 = 1_000_000;

/**
 * Five live games on five tiles; tile 0 is the program and has the audio. `slots` is the core's
 * slot view (director/slots.rs decides; these tests only check that the phone shows it and sends
 * the user's actions as engine commands). Default: tiles 0–3 on screen.
 */
function five(now: number, scores: number[], slots: Partial<SlotsView> | null = {}): UiSnapshot {
  const base = snapshot();
  const games = scores.map((_, i) =>
    game(`g${i}`, {
      away: { id: `a${i}`, abbr: ABBR[i] ?? 'ZZZ', name: `Away ${i}`, color: '#336699', rank: null },
      home: { id: `h${i}`, abbr: 'HOM', name: `Home ${i}`, color: '#996633', rank: null },
      redZone: false,
    }),
  );
  const rows: TileScore[] = scores.map((score, i) => ({
    tile: i,
    gameId: `g${i}`,
    matchup: `${ABBR[i]}–HOM`,
    score,
    reason: 'close_late',
    reasonText: 'Live',
    content: 'live_gameplay',
    anticipation: false,
    garbage: false,
    excluded: false,
    breakState: 'live',
    breakdown: breakdown(score),
  }));
  return {
    ...base,
    now,
    games,
    tiles: scores.map((_, i) => tile(i, `g${i}`, { featured: i === 0, audible: i === 0 })),
    featured: 0,
    audioTile: 0,
    scores: rows,
    slots: slots && slotsView(scores, [0, 1, 2, 3], { guards: { 0: 'listening' }, ...slots }),
  };
}

function pushBridge(first: UiSnapshot) {
  const bridge = mockBridge(first);
  let cb: ((s: UiSnapshot) => void) | null = null;
  (bridge as { subscribe: Bridge['subscribe'] }).subscribe = vi.fn((f: (s: UiSnapshot) => void) => {
    cb = f;
    f(first);
    return () => undefined;
  });
  const push = (s: UiSnapshot) => act(() => cb?.(s));
  return { bridge, push };
}

async function setup(first: UiSnapshot = five(T0, [100, 70, 50, 40, 10])) {
  const { bridge, push } = pushBridge(first);
  const user = userEvent.setup();
  render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
  await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
  const nav = await screen
    .findByRole('navigation', { name: 'Main' })
    .catch(() => screen.findByRole('navigation', { name: 'Sections' }));
  return { bridge, push, user, nav };
}

const shownTiles = () =>
  Array.from(document.querySelectorAll<HTMLElement>('.m-wall .m-tile'))
    .map((el) => Number(el.dataset.tile))
    .sort();

const commands = (bridge: Bridge) =>
  (
    bridge.command as unknown as { mock: { calls: [{ type: string; [k: string]: unknown }][] } }
  ).mock.calls.map((c) => c[0]);

const cleanupAll = () => cleanup();
const liveTitle = () => screen.queryByRole('heading', { level: 1, name: 'Live' });

/** The phone's hold, and what turns it. */
function hold(landscape: boolean) {
  const on = new Set<() => void>();
  const mq = {
    matches: landscape,
    addEventListener: (_: string, cb: () => void) => void on.add(cb),
    removeEventListener: (_: string, cb: () => void) => void on.delete(cb),
  };
  const other = { matches: false, addEventListener() {}, removeEventListener() {} };
  vi.stubGlobal('matchMedia', (q: string) => (String(q).includes('orientation') ? mq : other));
  return (next: boolean) =>
    act(() => {
      mq.matches = next;
      for (const cb of [...on]) cb();
    });
}
/** jsdom has no layout: the first tile is this large, where the hint measures it. */
function firstTileAt(rect: DOMRect) {
  const real = HTMLElement.prototype.getBoundingClientRect;
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.dataset.pos === '0' ? rect : real.call(this);
  });
}

type User = { click: (el: HTMLElement) => Promise<void> };
/** All games is its own view of the board (ez-033). `rows`: every game of it, one to a line. */
async function openAllGames(user: User, rows = false) {
  await user.click(screen.getByRole('button', { name: 'All games' }));
  if (rows) {
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    await user.click(screen.getByRole('button', { name: 'Rows' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
  }
  return within(screen.getByRole('region', { name: 'All games' }));
}
/** What a game's `…` menu holds (ez-033). `name`: "AAA–HOM". */
async function openMore(user: User, name: string) {
  await user.click(screen.getAllByRole('button', { name: `More for ${name}` })[0]!);
  return within(screen.getByRole('dialog', { name: `More for ${name}` }));
}

/** The phone's Settings is six groups; a group's other pages are chips on it (ez-033). */
async function openSettings(user: User, group?: string | RegExp, chip?: string) {
  await user.click(screen.getByRole('button', { name: 'Settings' }));
  const settings = within(screen.getByRole('dialog', { name: 'Settings' }));
  if (group) await user.click(settings.getByRole('button', { name: group }));
  if (chip) await user.click(settings.getByRole('button', { name: chip }));
  return settings;
}

/** One Android back gesture. `act` flushes the layer it closes. */
const backGesture = () => {
  let handled = false;
  act(() => {
    handled = (window as Window & { __endzoneBack?: () => boolean }).__endzoneBack?.() ?? false;
  });
  return handled;
};

describe('MobileApp', () => {
  beforeEach(() => {
    localStorage.removeItem(PREFS_KEY);
    failPlayback.tile = null;
    freezePlayback.tile = null;
  });

  it('opens on Live with three tabs; the gear opens Settings', async () => {
    const { user, nav } = await setup();
    expect(within(nav).getAllByRole('button')).toHaveLength(3);
    expect(within(nav).getByRole('button', { name: /Live/ })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('button', { name: /Multiview/ })).toBeInTheDocument();
    expect(within(nav).queryByRole('button', { name: /Games/ })).toBeNull();
    const settings = await openSettings(user);
    expect(settings.getByRole('button', { name: /Add-on sources/ })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
  });

  it('an empty Multiview says so, and Live still has the games to watch', async () => {
    const { user, nav } = await setup(five(T0, [100, 70], { order: [] }));
    expect(liveTitle()).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Watch / }).length).toBeGreaterThan(0);
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    expect(screen.getByRole('heading', { name: /No games on right now/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go to Live' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Go to Home' })).toBeNull();
  });

  it('shows the director’s reason, never a score, in the queue on the board', async () => {
    const { user, bridge } = await setup();
    const queue = screen.getByRole('region', { name: /^Director’s queue/ });
    expect(within(queue).getByText(/next up, in order/)).toBeInTheDocument();
    // In words, on every game in it.
    for (const why of queue.querySelectorAll('.m-queue-why')) expect(why.textContent).toMatch(/[a-z]{3}/);
    expect(queue.querySelectorAll('.m-queue-why')).toHaveLength(4);
    expect(queue.textContent).not.toMatch(/\d+\.\d/);
    // A game picked there is the program.
    await user.click(within(queue).getByRole('button', { name: /BBB/ }));
    expect(commands(bridge)).toContainEqual({ type: 'feature', tile: 1 });
  });

  it('lists all games on Live (no Games tab), one tap in and one Back out', async () => {
    const { user, nav } = await setup();
    expect(within(nav).queryByRole('button', { name: /Games/ })).toBeNull();
    const rail = () => within(screen.getByRole('region', { name: 'Filters for this page' }));
    expect(liveTitle()).toBeInTheDocument();
    await openAllGames(user);
    expect(screen.getByRole('heading', { level: 1, name: 'All games' })).toBeInTheDocument();
    expect(rail().getByRole('group', { name: 'Status' })).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: /Live/ })).toHaveAttribute('aria-current', 'page');
    expect(backGesture()).toBe(true);
    expect(liveTitle()).toBeInTheDocument();
  });

  it('turns the core slot layer on and shows the tiles it picks, the program on the big screen', async () => {
    const { bridge } = await setup();
    await waitFor(() =>
      expect(commands(bridge)).toContainEqual({ type: 'set_slots', capacity: 4, unplayable: [] }),
    );
    expect(shownTiles()).toEqual([0, 1, 2, 3]);
    expect(document.querySelector('.m-tile.r-main')).toHaveAttribute('data-tile', '0');
  });

  it('asks again when a snapshot arrives without the slot layer (rebuilt engine)', async () => {
    const { bridge, push } = await setup();
    await waitFor(() => expect(commands(bridge).filter((c) => c.type === 'set_slots')).toHaveLength(1));
    push(five(T0 + 2_000, [100, 70, 50, 40, 10], null));
    expect(shownTiles()).toEqual([]);
    await waitFor(() => expect(commands(bridge).filter((c) => c.type === 'set_slots')).toHaveLength(2));
  });

  it('1 game only fills the wall, and auto does that when one game is on', async () => {
    // Sideways it is picked already, so this makes it one game both ways.
    localStorage.setItem(PREFS_KEY, JSON.stringify({ layouts: { portrait: 'auto', landscape: 'single' } }));
    const { user, push, bridge, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    const wall = document.querySelector('.m-wall');
    expect(wall).toHaveAttribute('data-view', 'stack');
    const lastSetSlots = () =>
      commands(bridge)
        .filter((c) => c.type === 'set_slots')
        .at(-1);
    // One way only: the others play on unseen, for when the phone turns.
    expect(lastSetSlots()).toMatchObject({ capacity: 4 });
    await user.click(screen.getByRole('button', { name: 'Controls' }));
    expect(screen.getByRole('radio', { name: 'Auto layout' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'Two by two' }));
    expect(wall).toHaveAttribute('data-view', 'grid');
    expect(lastSetSlots()).toMatchObject({ capacity: 4 });
    push(five(T0 + 1_000, [100, 70, 50, 40, 10], { order: [0], capacity: 1 }));
    expect(wall).toHaveAttribute('data-view', 'grid');
    expect(document.querySelectorAll('.m-tile:not(.r-hidden)')).toHaveLength(1);
    expect(document.querySelector('.m-tile:not(.r-hidden)')).toHaveAttribute('data-tile', '0');
    expect(document.querySelector('.m-aud, .m-audb')).toBeNull();
    expect(document.querySelectorAll('.m-tile.r-hidden')).toHaveLength(0);
    await user.click(screen.getByRole('radio', { name: 'Auto layout' }));
    expect(lastSetSlots()).toMatchObject({ capacity: 4 });
    push(five(T0 + 2_000, [100, 70, 50, 40, 10]));
    expect(wall).toHaveAttribute('data-view', 'stack');
    expect(document.querySelector('.m-tile.bare')).toBeNull();
    expect(document.querySelector('.m-aud, .m-audb')).toBeNull();
    push(five(T0 + 5_000, [100, 70, 50, 40, 10], { order: [2] }));
    expect(wall).toHaveAttribute('data-view', 'single');
    expect(document.querySelector('.m-tile.r-main')).toHaveAttribute('data-tile', '2');
  });

  it('a tap on the picture hides the control bar, and a tap on the bar does not', async () => {
    const { user, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    const dock = document.querySelector('.m-dock');
    await user.click(screen.getByRole('button', { name: /^Tile 1:/ }));
    expect(dock).not.toHaveAttribute('data-hidden');
    await user.click(within(dock as HTMLElement).getByRole('button', { name: /^Audio, / }));
    expect(dock).not.toHaveAttribute('data-hidden');
    // Later than a double tap.
    const later = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1_000);
    await user.click(screen.getByRole('button', { name: /^Tile 1:/ }));
    later.mockRestore();
    expect(dock).toHaveAttribute('data-hidden', '1');
  });

  it('the multiview opens with its controls hidden; a tap only brings them back (D6, E12)', async () => {
    const { user, nav, bridge } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    const dock = document.querySelector('.m-dock');
    expect(dock).toHaveAttribute('data-hidden', '1');
    // The tabs are not among them (ez-040).
    expect(document.querySelector('.m-nav')).not.toHaveAttribute('data-hidden');
    await user.click(screen.getByRole('button', { name: /^Tile 2:/ }));
    expect(dock).not.toHaveAttribute('data-hidden');
    expect(commands(bridge).filter((c) => c.type === 'feature')).toEqual([]);
  });

  it('switches between 1+3 and 2×2 and remembers it', async () => {
    const { user, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    const wall = document.querySelector('.m-wall');
    expect(wall).toHaveAttribute('data-view', 'stack');
    await user.click(screen.getByRole('button', { name: 'Controls' }));
    await user.click(screen.getByRole('radio', { name: 'Two by two' }));
    expect(wall).toHaveAttribute('data-view', 'grid');
    expect(document.querySelectorAll('.m-tile.r-grid')).toHaveLength(4);
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}')).toMatchObject({
      layouts: { portrait: 'grid', landscape: 'auto' },
    });
  });

  it('long-press (context-menu key) opens the tile menu; Escape closes it', async () => {
    const { user, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    const t2 = screen.getByRole('button', { name: /^Tile 3:/ });
    t2.focus();
    await user.keyboard('{ContextMenu}');
    const menu = screen.getByRole('dialog', { name: /Tile 3/ });
    expect(within(menu).getByRole('button', { name: /Listen/ })).toHaveFocus();
    expect(within(menu).getByRole('button', { name: /Pin tile/ })).toBeEnabled();
    // The program can't be swapped or removed; tile 3 can.
    expect(within(menu).getByRole('button', { name: /Remove tile/ })).toBeEnabled();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /Tile 3/ })).not.toBeInTheDocument();
  });

  it('a director promotion is read out; Keep sends keep_slot and the core puts the old game back', async () => {
    const { push, user, nav, bridge } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    // The core promoted tile 4 over tile 3 (it beat the weakest screen by the margin).
    const last = { id: 7, at: T0 + 25_000, kind: 'margin' as const, incoming: 4, outgoing: 3 };
    push(five(T0 + 25_000, [100, 70, 50, 40, 80], { order: [0, 1, 2, 4], last }));
    expect(shownTiles()).toEqual([0, 1, 2, 4]);
    expect(screen.getByText('Director: EEE–HOM in, DDD–HOM out')).toHaveClass('sr-only');
    await user.click(screen.getByRole('button', { name: 'Keep DDD' }));
    expect(commands(bridge)).toContainEqual({ type: 'keep_slot', id: 7 });
    expect(screen.queryByRole('button', { name: 'Keep DDD' })).toBeNull();
    // The core's answer arrives with the next snapshot.
    push(five(T0 + 26_000, [100, 70, 50, 40, 80], { order: [0, 1, 2, 3] }));
    expect(shownTiles()).toEqual([0, 1, 2, 3]);
  });

  it('a promotion from before the app opened has no Keep and is not read out', async () => {
    const last = { id: 3, at: T0 - 60_000, kind: 'margin' as const, incoming: 3, outgoing: 4 };
    await setup(five(T0, [100, 70, 50, 40, 10], { last }));
    expect(screen.queryByText(/^Director:/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Keep/ })).toBeNull();
  });

  it('pins through the engine and shows its refusal', async () => {
    const { user, nav, bridge } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    const refusal = 'Screens stay free for the director and the audio tile. Unpin a tile first';
    (bridge.command as ReturnType<typeof vi.fn>).mockImplementation(async (c: { type: string }) =>
      c.type === 'pin_slot' ? { ok: false, message: refusal } : { ok: true, message: null },
    );
    const t3 = screen.getByRole('button', { name: /^Tile 3:/ });
    t3.focus();
    await user.keyboard('{ContextMenu}');
    const menu = screen.getByRole('dialog', { name: /Tile 3/ });
    await user.click(within(menu).getByRole('button', { name: /Pin tile/ }));
    await waitFor(() => expect(commands(bridge)).toContainEqual({ type: 'toggle_pin', tile: 2 }));
    await waitFor(() => expect(commands(bridge)).toContainEqual({ type: 'pin_slot', tile: 2 }));
    expect(await screen.findByText(refusal)).toBeInTheDocument();
    // Slot pin refused: the director pin is released so the tile is not left half-pinned.
    expect(commands(bridge).filter((c) => c.type === 'toggle_pin' && c.tile === 2)).toHaveLength(2);
  });

  it('a pinned game takes focus and audio back when it returns from a commercial', async () => {
    const { user, nav, bridge, push } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    screen.getByRole('button', { name: /^Tile 3:/ }).focus();
    await user.keyboard('{ContextMenu}');
    await user.click(screen.getByRole('button', { name: /Pin tile/ }));
    await waitFor(() => expect(commands(bridge)).toContainEqual({ type: 'toggle_pin', tile: 2 }));
    await waitFor(() => expect(commands(bridge)).toContainEqual({ type: 'pin_slot', tile: 2 }));

    const featuredOn = (s: UiSnapshot, tile: number, audio: number): UiSnapshot => ({
      ...s,
      featured: tile,
      pinned: 2,
      audioTile: audio,
      tiles: s.tiles.map((t) => ({
        ...t,
        featured: t.index === tile,
        audible: t.index === audio,
        pinned: t.index === 2,
      })),
      slots: slotsView([100, 70, 50, 40, 10], [0, 1, 2, 3], {
        guards: { 0: 'listening' },
        pins: [2],
      }),
    });

    const live = featuredOn(five(T0 + 1_000, [100, 70, 50, 40, 10]), 2, 2);
    push(live);
    expect(document.querySelector('.m-tile.r-main')).toHaveAttribute('data-tile', '2');
    expect(document.querySelector('.m-tile.heard')).toHaveAttribute('data-tile', '2');

    const brk = five(T0 + 2_000, [100, 70, 50, 40, 10]);
    brk.tiles = brk.tiles.map((t) =>
      t.index === 2 ? { ...t, brk: { ...t.brk, state: 'break', muted: true } } : t,
    );
    push(featuredOn(brk, 0, 0));
    expect(document.querySelector('.m-tile.r-main')).toHaveAttribute('data-tile', '0');
    expect(document.querySelector('.m-tile.heard')).toHaveAttribute('data-tile', '0');

    push(featuredOn(five(T0 + 3_000, [100, 70, 50, 40, 10]), 2, 2));
    expect(document.querySelector('.m-tile.r-main')).toHaveAttribute('data-tile', '2');
    expect(document.querySelector('.m-tile.heard')).toHaveAttribute('data-tile', '2');
    expect(document.querySelector('.m-tile[data-tile="2"] .m-pinb')).not.toBeNull();
  });

  it('removing a tile is an engine command too', async () => {
    const { user, nav, bridge } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    const t3 = screen.getByRole('button', { name: /^Tile 3:/ });
    t3.focus();
    await user.keyboard('{ContextMenu}');
    await removeByKeys(user);
    expect(commands(bridge)).toContainEqual({ type: 'remove_slot', tile: 2 });
    expect(await screen.findByText('CCC–HOM off screen · the next best game fills it')).toBeInTheDocument();
  });

  it('Multiview page: the switch margin is the shared directorMargin setting, no sensitivity dial', async () => {
    const { user, bridge } = await setup();
    await openSettings(user, /Multiview/);
    const group = screen.getByRole('group', { name: 'Switch margin' });
    expect(within(group).getByText('12')).toBeInTheDocument();
    await user.click(within(group).getByRole('button', { name: 'Larger switch margin' }));
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith({ directorMargin: 14 }));
    expect(within(group).getByText('14')).toBeInTheDocument();
    // The core's timings, not hard-coded UI numbers.
    expect(screen.getByText('A game that just came on stays at least 20 s.')).toBeInTheDocument();
    expect(screen.queryByText(/sensitivity/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /^[1-7]$/ })).not.toBeInTheDocument();
  });

  it('the master mute saves to the shared settings', async () => {
    const { user, nav, bridge } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    await user.click(screen.getByRole('button', { name: /Mute all streams$/ }));
    expect(screen.getByRole('button', { name: /Unmute all streams$/ })).toBeInTheDocument();
    await waitFor(() =>
      expect(bridge.saveSettings).toHaveBeenCalledWith({ masterVolume: 100, masterMuted: true }),
    );
  });

  it('on the phone: a session for the heard game, PiP when allowed, and events mute', async () => {
    const sent: MediaCommand[] = [];
    let emit: (e: NativeEvent) => void = () => undefined;
    const phone: NativeMedia = {
      available: true,
      lastError: null,
      command: vi.fn(async (c: MediaCommand) => {
        sent.push(c);
        return parseNativeState({ pipSupported: true, systemVolume: 7, systemMax: 15 });
      }),
      subscribe: (f) => {
        emit = f;
        return () => undefined;
      },
    };
    const { bridge } = pushBridge(five(T0, [100, 70, 50, 40, 10]));
    const user = userEvent.setup();
    render(<MobileApp bridge={bridge} media={phone} />);
    await screen.findByRole('navigation', { name: 'Main' });
    await waitFor(() =>
      expect(sent).toContainEqual({
        type: 'set_session',
        active: true,
        title: 'AAA–HOM',
        subtitle: 'AAA 17 · HOM 20 · Live',
        muted: false,
      }),
    );
    expect(sent).toContainEqual({ type: 'set_pip', allowed: true });
    // Headphones out: everything mutes, and the session says so.
    act(() => emit({ type: 'noisy' }));
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ type: 'set_session', muted: true }));
    // The phone's bars go away by themselves sideways: there is no button for it.
    await user.click(
      within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: /Multiview/ }),
    );
    await user.click(screen.getByRole('button', { name: 'Controls' }));
    expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Two by two' })).toBeInTheDocument();
  });

  it('on the phone: the screen stays on over Multiview while a stream plays (ez-055)', async () => {
    freezePlayback.tile = 99;
    const awake: boolean[] = [];
    let emit: (e: NativeEvent) => void = () => undefined;
    const phone: NativeMedia = {
      available: true,
      lastError: null,
      command: vi.fn(async (c: MediaCommand) => {
        if (c.type === 'set_keep_awake') awake.push(c.on);
        return parseNativeState({ pipSupported: true });
      }),
      subscribe: (f) => {
        emit = f;
        return () => undefined;
      },
    };
    const first = five(T0, [100, 70, 50, 40, 10]);
    first.tiles = first.tiles.map((row) => ({
      ...row,
      source: {
        id: `s${row.index}`,
        label: 'Live',
        typeLabel: 'HLS',
        detail: '',
        kind: { kind: 'stream_url' as const, url: `https://example.test/${row.index}.m3u8` },
      },
    }));
    const { bridge } = pushBridge(first);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<MobileApp bridge={bridge} media={phone} />);
      const nav = await screen.findByRole('navigation', { name: 'Main' });
      const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
      await wait(12_000);
      // Live is in front: the phone may time out.
      expect(awake).toEqual([false]);
      await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
      await wait(6_000);
      expect(awake).toEqual([false, true]);
      act(() => emit({ type: 'lifecycle', state: 'background' }));
      expect(awake.at(-1)).toBe(false);
      act(() => emit({ type: 'lifecycle', state: 'foreground' }));
      await wait(6_000);
      expect(awake.at(-1)).toBe(true);
      await user.click(within(nav).getByRole('button', { name: /News/ }));
      expect(awake.at(-1)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('on the phone: no session or PiP calls while the plugin does not answer get_state', async () => {
    const sent: MediaCommand[] = [];
    const phone: NativeMedia = {
      available: true,
      lastError: 'The phone media plugin isn’t loaded',
      command: vi.fn(async (c: MediaCommand) => {
        sent.push(c);
        return null;
      }),
      subscribe: () => () => undefined,
    };
    const { bridge } = pushBridge(five(T0, [100, 70, 50, 40, 10]));
    render(<MobileApp bridge={bridge} media={phone} />);
    await screen.findByRole('navigation', { name: 'Main' });
    await waitFor(() => expect(sent).toEqual([{ type: 'get_state' }]));
    await new Promise((r) => setTimeout(r, 20));
    expect(sent.map((c) => c.type)).toEqual(['get_state']);
  });

  it('the board hides a score the stream has not shown yet (Dec6-E9)', async () => {
    const first = five(T0, [100, 70, 50, 40, 10]);
    // The engine sends 0–0 for a pending score; the page must not read it as a real 0–0.
    first.games = first.games.map((g, i) =>
      i === 0 ? { ...g, scorePending: true, awayScore: 0, homeScore: 0 } : g,
    );
    const { user } = await setup(first);
    const hero = screen.getByRole('article', { name: 'Featured: AAA–HOM' });
    expect(hero.querySelector('.bb-score')).toHaveTextContent('–––');
    const games = await openAllGames(user);
    const scores = (abbr: string) =>
      [
        ...games
          .getByRole('button', { name: `Watch ${abbr}–HOM, on screen` })
          .closest('li')!
          .querySelectorAll('.mq-sc'),
      ].map((el) => el.textContent);
    expect(scores('AAA')).toEqual(['–', '–']);
    expect(scores('BBB')).toEqual(['17', '20']);
  });

  it('shows the director’s reason in the phone game sheet, and never a score', async () => {
    const { user, nav } = await setup();
    expect(screen.queryByText('Director score')).toBeNull();
    const games = await openAllGames(user);
    await user.click(games.getByRole('button', { name: /Details for BBB–HOM/ }));
    const sheet = screen.getByRole('dialog', { name: 'Away 1 at Home 1' });
    const block = within(sheet).getByRole('region', { name: 'Director' });
    expect(block.querySelector('.dscore-v b')).not.toHaveTextContent(/70/);
    expect(block).not.toHaveTextContent(/\d+\.\d/);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Away 1 at Home 1' })).toBeNull();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    expect(screen.queryByText('Director score')).toBeNull();
    expect(document.querySelector('.dscore')).toBeNull();
  });

  it('removes a broken program tile by taking it off the screens', async () => {
    failPlayback.tile = 0;
    const { user, nav, bridge } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    expect(await screen.findByText(/HTTP 403/)).toBeInTheDocument();
    const t1 = screen.getByRole('button', { name: /^Tile 1:/ });
    t1.focus();
    await user.keyboard('{ContextMenu}');
    const remove = within(screen.getByRole('dialog', { name: /Tile 1/ })).getByRole('button', {
      name: /Remove tile/,
    });
    expect(remove).toBeEnabled();
    await removeByKeys(user);
    await waitFor(() =>
      expect(commands(bridge)).toContainEqual({ type: 'set_slots', capacity: 4, unplayable: [0] }),
    );
    expect(commands(bridge).some((c) => c.type === 'remove_slot')).toBe(false);
    expect(screen.getByText('AAA–HOM off screen · the next best game fills it')).toBeInTheDocument();
  });

  it('the back gesture closes the open page and leaves the app only from Live', async () => {
    const { user, nav } = await setup();
    expect(backGesture()).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(backGesture()).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();

    await openSettings(user, /Live & Scores/);
    expect(screen.getByRole('heading', { level: 3, name: 'Data' })).toBeInTheDocument();
    expect(backGesture()).toBe(true);
    expect(screen.queryByRole('heading', { level: 3, name: 'Data' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(backGesture()).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();

    // The game page, then All games, then the app (ez-033).
    const games = await openAllGames(user);
    await user.click(games.getByRole('button', { name: /Details for BBB–HOM/ }));
    expect(screen.getByRole('dialog', { name: 'Away 1 at Home 1' })).toBeInTheDocument();
    expect(backGesture()).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'Away 1 at Home 1' })).not.toBeInTheDocument();
    await openMore(user, 'BBB–HOM');
    expect(backGesture()).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'More for BBB–HOM' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'All games' })).toBeInTheDocument();
    expect(backGesture()).toBe(true);
    expect(liveTitle()).toBeInTheDocument();
    expect(backGesture()).toBe(false);

    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    const t1 = screen.getByRole('button', { name: /^Tile 1:/ });
    t1.focus();
    await user.keyboard('{ContextMenu}');
    expect(screen.getByRole('dialog', { name: /Tile 1/ })).toBeInTheDocument();
    expect(backGesture()).toBe(true);
    expect(screen.queryByRole('dialog', { name: /Tile 1/ })).not.toBeInTheDocument();
    expect(backGesture()).toBe(true);
    expect(liveTitle()).toBeInTheDocument();
    expect(backGesture()).toBe(false);

    // News is one Back from Live.
    await user.click(within(nav).getByRole('button', { name: /News/ }));
    expect(backGesture()).toBe(true);
    expect(within(nav).getByRole('button', { name: /Live/ })).toHaveAttribute('aria-current', 'page');
    expect(backGesture()).toBe(false);
  });
});

describe('MobileApp tile menu (desktop TileMenu parity)', () => {
  beforeEach(() => {
    localStorage.removeItem(PREFS_KEY);
    localStorage.removeItem('endzone.picture');
    failPlayback.tile = null;
    freezePlayback.tile = null;
  });

  async function menuFor(n: number, first?: UiSnapshot) {
    const ctx = await setup(first);
    await ctx.user.click(within(ctx.nav).getByRole('button', { name: /Multiview/ }));
    screen.getByRole('button', { name: new RegExp(`^Tile ${n}:`) }).focus();
    await ctx.user.keyboard('{ContextMenu}');
    const menu = screen.getByRole('dialog', { name: new RegExp(`Tile ${n}`) });
    const labels = () =>
      within(menu)
        .getAllByRole('button')
        .map((b) => b.querySelector('b')?.textContent ?? '');
    return { ...ctx, menu, labels };
  }

  it('a live tile has every desktop action that applies to it', async () => {
    const { labels } = await menuFor(3);
    expect(labels()).toEqual([
      'Listen',
      'Show only this game',
      'Pin tile',
      'Swap game',
      'Picture',
      'Score sync',
      'Reset scorebug',
      'Turn off commercial detection',
      'Find another stream',
      'Sources',
      'Back',
      // Not on the ring (ez-072).
      'Remove tile',
    ]);
  });

  it('sends the desktop commands: reset scorebug, commercial detection, find another stream', async () => {
    const { user, menu, bridge } = await menuFor(3);
    await user.click(within(menu).getByRole('button', { name: /Reset scorebug/ }));
    expect(commands(bridge)).toContainEqual({ type: 'reset_scorebug', tile: 2 });
    screen.getByRole('button', { name: /^Tile 3:/ }).focus();
    await user.keyboard('{ContextMenu}');
    await user.click(screen.getByRole('button', { name: /Turn off commercial detection/ }));
    expect(commands(bridge)).toContainEqual({ type: 'set_commercials', tile: 2, on: false });
    screen.getByRole('button', { name: /^Tile 3:/ }).focus();
    await user.keyboard('{ContextMenu}');
    let found: () => void = () => undefined;
    vi.mocked(bridge.findAnother).mockImplementation(
      () => new Promise((resolve) => (found = () => resolve(undefined as never))),
    );
    await user.click(screen.getByRole('button', { name: /Find another stream/ }));
    expect(bridge.findAnother).toHaveBeenCalledWith(2);
    // The tile says so while it runs (ez-084).
    const note = await screen.findByText('Finding a new stream…');
    expect(note.closest('.m-tile')).toHaveAttribute('data-tile', '2');
    await act(async () => found());
    // That went as asked, so it is read out only.
    expect(await screen.findByText('Found another stream')).toHaveClass('sr-only');
  });

  it('a stream with detection off offers to turn it back on', async () => {
    const s = five(T0, [100, 70, 50, 40, 10]);
    s.tiles[2] = { ...s.tiles[2]!, breaksOff: true };
    const { user, menu, bridge } = await menuFor(3, s);
    await user.click(within(menu).getByRole('button', { name: /Turn on commercial detection/ }));
    expect(commands(bridge)).toContainEqual({ type: 'set_commercials', tile: 2, on: true });
  });

  it('likely break, break and final get Not a break, It’s back, and the final actions', async () => {
    const s = five(T0, [100, 70, 50, 40, 10]);
    const brk = s.tiles[1]!.brk;
    s.tiles[1] = { ...s.tiles[1]!, brk: { ...brk, state: 'likely_break', chip: 'Likely break' } };
    s.tiles[2] = { ...s.tiles[2]!, brk: { ...brk, state: 'halftime', muted: true } };
    s.tiles[3] = { ...s.tiles[3]!, brk: { ...brk, state: 'final', muted: true }, closesAt: T0 + 200_000 };
    const { user, menu, bridge } = await menuFor(2, s);
    await user.click(within(menu).getByRole('button', { name: /Not a break/ }));
    expect(commands(bridge)).toContainEqual({ type: 'not_a_break', tile: 1 });
    screen.getByRole('button', { name: /^Tile 3:/ }).focus();
    await user.keyboard('{ContextMenu}');
    await user.click(
      within(screen.getByRole('dialog', { name: /Tile 3/ })).getByRole('button', { name: /It’s back/ }),
    );
    expect(commands(bridge)).toContainEqual({ type: 'its_back', tile: 2 });
    screen.getByRole('button', { name: /^Tile 4:/ }).focus();
    await user.keyboard('{ContextMenu}');
    const fin = screen.getByRole('dialog', { name: /Tile 4/ });
    expect(within(fin).getByRole('button', { name: /Swap in a live game/ })).toBeEnabled();
    expect(within(fin).getByRole('button', { name: /Close final/ })).toBeEnabled();
    await user.click(within(fin).getByRole('button', { name: /Keep watching/ }));
    expect(commands(bridge)).toContainEqual({ type: 'keep_stream', tile: 3 });
  });

  it('Mute clears the audio with the director off, and is explained with it on', async () => {
    const on = await menuFor(1);
    const mute = within(on.menu).getByRole('button', { name: /Mute/ });
    expect(mute).toBeDisabled();
    expect(mute).toHaveTextContent('The director has the audio');
    cleanupAll();
    const s = five(T0, [100, 70, 50, 40, 10]);
    const { user, menu, bridge } = await menuFor(1, { ...s, directorOn: false });
    await user.click(within(menu).getByRole('button', { name: /Mute/ }));
    expect(commands(bridge)).toContainEqual({ type: 'clear_audio' });
  });

  it('Remove works on the program too: its audio moves to the next best game first', async () => {
    const { user, menu, bridge, push } = await menuFor(1);
    const remove = within(menu).getByRole('button', { name: /Remove tile/ });
    expect(remove).toBeEnabled();
    expect(remove).toHaveAccessibleDescription('Its audio moves to the next best game');
    await removeByKeys(user);
    expect(commands(bridge)).toContainEqual({ type: 'feature', tile: 1 });
    expect(commands(bridge).some((c) => c.type === 'remove_slot')).toBe(false);
    // The core sees the hand-off on the next tick; then tile 1 can leave.
    const next = five(T0 + 1_000, [100, 70, 50, 40, 10]);
    next.featured = 1;
    next.audioTile = 1;
    push(next);
    await waitFor(() => expect(commands(bridge)).toContainEqual({ type: 'remove_slot', tile: 0 }));
  });

  it('a second listening or program removal waits for the first hand-off (2026-12-12 E4)', async () => {
    // The audio on tile 1 (index 0), the program on tile 2 (index 1).
    const s = five(T0, [100, 70, 50, 40, 10]);
    s.featured = 1;
    s.audioTile = 0;
    s.tiles = s.tiles.map((t) => ({ ...t, featured: t.index === 1 }));
    // With the director off, the audio hands over with set_audio_tile and the program with feature.
    s.directorOn = false;
    const { user, bridge, push } = await menuFor(1, s);
    await removeByKeys(user);
    expect(commands(bridge)).toContainEqual({ type: 'set_audio_tile', tile: 1 });
    const removeTile = async (n: number) => {
      screen.getByRole('button', { name: new RegExp(`^Tile ${n}:`) }).focus();
      await user.keyboard('{ContextMenu}');
      expect(screen.getByRole('dialog', { name: new RegExp(`Tile ${n}`) })).toBeInTheDocument();
      await removeByKeys(user);
    };
    // Before the next snapshot, the program is refused with a message instead of overwriting
    // tile 1's leave.
    await removeTile(2);
    expect(await screen.findByText('AAA–HOM is still leaving · try again in a moment')).toBeInTheDocument();
    expect(commands(bridge).filter((c) => c.type === 'feature')).toEqual([]);
    // The core sees the hand-off: tile 1 leaves, and the program can go next.
    const next = five(T0 + 1_000, [100, 70, 50, 40, 10]);
    next.featured = 1;
    next.audioTile = 1;
    next.tiles = next.tiles.map((t) => ({ ...t, featured: t.index === 1, audible: t.index === 1 }));
    next.directorOn = false;
    push(next);
    await waitFor(() => expect(commands(bridge)).toContainEqual({ type: 'remove_slot', tile: 0 }));
    await removeTile(2);
    await waitFor(() => expect(commands(bridge).some((c) => c.type === 'feature')).toBe(true));
  });

  it('Score sync opens Controls for the long-pressed tile', async () => {
    const { user, menu, bridge } = await menuFor(3);
    await user.click(within(menu).getByRole('button', { name: /Score sync/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Controls' });
    expect(within(sheet).getByText('Score sync · CCC–HOM')).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Scores half a second later, tile 3' }));
    expect(commands(bridge)).toContainEqual({ type: 'nudge_delay', tile: 2, delta_ms: 500 });
  });

  it('Picture sets how the tile scales its stream and remembers it', async () => {
    const { user, menu, push } = await menuFor(3);
    await user.click(within(menu).getByRole('button', { name: /Picture/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Picture' });
    // No pick yet: the tile follows the default, which is Fit on the phone (ez-071).
    const byDefault = within(sheet).getByRole('radio', { name: /^Use default/ });
    expect(byDefault).toHaveAttribute('aria-checked', 'true');
    expect(byDefault).toHaveTextContent('Fit');
    expect(within(sheet).queryByRole('button', { name: /^Set as default/ })).toBeNull();
    await user.click(within(sheet).getByRole('radio', { name: /4:3/ }));
    const cropOf = (i: number) =>
      document.querySelector(`.m-tile[data-tile="${i}"]`)?.getAttribute('data-crop');
    expect(cropOf(2)).toBe('43');
    // 2026-12-12 audit E2: the other tiles on screen keep their crop, as on the desktop.
    expect(cropOf(1)).toBe('fit');
    expect(cropOf(0)).toBe('fit');
    expect(JSON.parse(localStorage.getItem('endzone.picture') ?? '{}').bySource['tile:2']).toBe('43');
    // A later snapshot doesn't change that.
    push(five(T0 + 1_000, [100, 70, 50, 40, 10]));
    expect(cropOf(1)).toBe('fit');
    // The next stream opened is on the default, not on another tile's pick (ez-071).
    const next = five(T0 + 2_000, [100, 70, 50, 40, 10]);
    next.tiles[1] = tile(1, 'g1', {
      source: {
        id: 'src-new',
        label: 'Demo',
        typeLabel: 'Demo graphics',
        detail: '',
        kind: { kind: 'demo' },
      },
    });
    push(next);
    expect(cropOf(1)).toBe('fit');
    expect(cropOf(2)).toBe('43');
    expect(cropOf(0)).toBe('fit');

    // Set as default reaches the tiles without their own; Use default puts this one back with them.
    const openPicture = async () => {
      screen.getByRole('button', { name: /^Tile 3:/ }).focus();
      await user.keyboard('{ContextMenu}');
      await user.click(
        within(screen.getByRole('dialog', { name: /Tile 3/ })).getByRole('button', { name: /Picture/ }),
      );
      return within(await screen.findByRole('dialog', { name: 'Picture' }));
    };
    await user.click((await openPicture()).getByRole('button', { name: 'Set as default: 4:3' }));
    expect([0, 1, 2].map(cropOf)).toEqual(['43', '43', '43']);
    await user.click((await openPicture()).getByRole('radio', { name: /^Stretch/ }));
    expect([0, 1, 2].map(cropOf)).toEqual(['43', '43', 'stretch']);
    await user.click((await openPicture()).getByRole('radio', { name: /^Use default/ }));
    expect([0, 1, 2].map(cropOf)).toEqual(['43', '43', '43']);
    expect(JSON.parse(localStorage.getItem('endzone.picture') ?? '{}')).toEqual({ mode: '43', bySource: {} });
  });

  it('Swap game trades places with a tile on screen and has Sources and Remove', async () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ layouts: { portrait: 'grid', landscape: 'auto' } }));
    const { user, menu, bridge } = await menuFor(3);
    await user.click(within(menu).getByRole('button', { name: /Swap game/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Swap game' });
    const trade = within(sheet).getByRole('list', { name: 'Trade places with a tile on screen' });
    await user.click(within(trade).getByRole('button', { name: /BBB/ }));
    expect(commands(bridge)).toContainEqual({ type: 'trade_slots', a: 2, b: 1 });
    screen.getByRole('button', { name: /^Tile 3:/ }).focus();
    await user.keyboard('{ContextMenu}');
    await user.click(screen.getByRole('button', { name: /Swap game/ }));
    const again = await screen.findByRole('dialog', { name: 'Swap game' });
    expect(within(again).getByRole('button', { name: 'Sources' })).toBeInTheDocument();
    await user.click(within(again).getByRole('button', { name: 'Remove tile' }));
    expect(commands(bridge)).toContainEqual({ type: 'remove_slot', tile: 2 });
  });

  it('swapping the program hands its audio to the picked game, which lands on that screen', async () => {
    const { user, menu, bridge, push } = await menuFor(1);
    await user.click(within(menu).getByRole('button', { name: /Swap game/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Swap game' });
    expect(within(sheet).getByText(/The one you pick takes that over/)).toBeInTheDocument();
    await user.click(
      within(within(sheet).getByRole('list', { name: 'Streams off screen' })).getByRole('button'),
    );
    expect(commands(bridge)).toContainEqual({ type: 'feature', tile: 4 });
    // The core forced the new program in over the weakest screen; it trades into tile 1's place.
    const next = five(T0 + 1_000, [100, 70, 50, 40, 10], { order: [0, 1, 2, 4] });
    next.featured = 4;
    next.audioTile = 4;
    push(next);
    await waitFor(() => expect(commands(bridge)).toContainEqual({ type: 'remove_slot', tile: 0 }));
    expect(commands(bridge)).toContainEqual({ type: 'trade_slots', a: 0, b: 4 });
  });

  it('the stream error card has Sources next to Retry', async () => {
    failPlayback.tile = 0;
    const { user, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    const card = (await screen.findByText(/HTTP 403/)).closest('.m-note') as HTMLElement;
    expect(within(card).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Sources' }));
    expect(await screen.findByRole('heading', { level: 3, name: 'Sources' })).toBeInTheDocument();
  });

  it('Sources in the menu opens the Sources settings', async () => {
    const { user, menu } = await menuFor(3);
    await user.click(within(menu).getByRole('button', { name: /^\d*Sources/ }));
    expect(await screen.findByRole('heading', { level: 3, name: 'Sources' })).toBeInTheDocument();
  });

  it('Controls has the closed-captions switch', async () => {
    const { user, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    await user.click(screen.getByRole('button', { name: 'Controls' }));
    const cc = within(screen.getByRole('dialog', { name: 'Controls' })).getByRole('switch', {
      name: /Captions/,
    });
    expect(cc).toHaveAttribute('aria-checked', 'false');
    await user.click(cc);
    expect(cc).toHaveAttribute('aria-checked', 'true');
  });

  it('Controls has the layout of the way the phone is held, with the phone’s 4-tile cap', async () => {
    const { user, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    await user.click(screen.getByRole('button', { name: 'Controls' }));
    const sheet = screen.getByRole('dialog', { name: 'Controls' });
    expect(sheet).toHaveTextContent(/Layout · upright/i);
    expect(sheet).toHaveTextContent(/4 of 4 games/);
    expect(within(sheet).getByRole('radio', { name: 'Vertical stack' })).toBeInTheDocument();
    expect(document.querySelectorAll('.m-tile:not(.r-hidden)').length).toBeLessThanOrEqual(4);
  });
});

describe('MobileApp game board (desktop Live parity)', () => {
  beforeEach(() => {
    localStorage.removeItem(PREFS_KEY);
    localStorage.removeItem('endzone.live.view');
    localStorage.removeItem('endzone.channels.pinned');
    failPlayback.tile = null;
    freezePlayback.tile = null;
  });

  /** Five games on tiles 0–4 (0–3 on screen) and one game with no stream yet. */
  function withSpare(over: Partial<UiSnapshot> = {}): UiSnapshot {
    const s = five(T0, [100, 70, 50, 40, 10]);
    const spare = game('g9', {
      away: { id: 'a9', abbr: 'NEW', name: 'New Away', color: '#335577', rank: 7 },
      home: { id: 'h9', abbr: 'NHM', name: 'New Home', color: '#775533', rank: null },
      redZone: false,
    });
    return { ...s, games: [...s.games, spare], ...over };
  }

  it('opens on a grid of TV cards that carry no controller focus stops', async () => {
    const { user } = await setup(withSpare());
    const games = await openAllGames(user);
    const cards = [...document.querySelectorAll<HTMLElement>('#m-sec-games ul.m-cardgrid > li.m-tv')];
    expect(cards.length).toBeGreaterThan(0);
    expect(games.getAllByRole('button', { name: /Details for/ })).toHaveLength(cards.length);
    // Touch replaces controller focus on the phone: no focus-row markers on unfocusable boxes.
    expect(document.querySelector('[data-focus-row], [data-focus-card]')).toBeNull();
  });

  it('a game has one button and a menu, not five controls (ez-033)', async () => {
    const { user } = await setup(withSpare());
    const games = await openAllGames(user);
    await user.click(games.getByRole('button', { name: /Show 2 more/ }));
    for (const li of document.querySelectorAll<HTMLElement>('#m-sec-games li.m-tv'))
      expect(
        within(li)
          .getAllByRole('button')
          .map((b) => b.className.split(' ')[0]),
      ).toEqual(['m-tv-open', 'm-watch', 'm-more']);
    expect(games.getByRole('button', { name: 'Watch AAA–HOM, on screen' })).toBeEnabled();
    expect(games.getByRole('button', { name: 'Watch NEW–NHM, auto-find a stream' })).toBeEnabled();
    expect(games.queryByRole('button', { name: /^(Find|Add) / })).toBeNull();
  });

  it('the filters narrow All games, and Clear filters brings them back', async () => {
    const { user } = await setup(withSpare());
    const games = await openAllGames(user, true);
    const rail = within(screen.getByRole('region', { name: 'Filters for this page' }));
    await user.click(rail.getByRole('button', { name: 'Filters' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Filters' }));
    expect(sheet.getByRole('button', { name: 'Live 6' })).toBeInTheDocument();
    await user.click(sheet.getByRole('button', { name: 'Top 25' }));
    await user.click(sheet.getByRole('button', { name: 'Done' }));
    expect(games.getAllByRole('button', { name: /Details for/ })).toHaveLength(1);
    // A filter that is on has its own chip, which takes it off.
    await user.click(rail.getByRole('button', { name: 'Remove filter Top 25' }));
    expect(games.getAllByRole('button', { name: /Details for/ })).toHaveLength(6);
    await user.click(rail.getByRole('button', { name: 'Final' }));
    expect(games.queryAllByRole('button', { name: /Details for/ })).toHaveLength(0);
    await user.click(games.getByRole('button', { name: 'Clear filters' }));
    expect(games.getAllByRole('button', { name: /Details for/ })).toHaveLength(6);
  });

  it('selects games and adds them together: a stream goes on screen, a streamless game gets one found', async () => {
    const { user, bridge } = await setup(withSpare());
    await openAllGames(user, true);
    // On-screen games can't be selected; tile 5 (EEE) and the new game can.
    const first = await openMore(user, 'AAA–HOM');
    expect(first.queryByRole('button', { name: /^Select for Multiview/ })).toBeNull();
    await user.click(first.getByRole('button', { name: /^Close/ }));
    for (const name of ['EEE–HOM', 'NEW–NHM'])
      await user.click((await openMore(user, name)).getByRole('button', { name: /^Select for Multiview/ }));
    const bar = screen.getByRole('region', { name: 'Selected games' });
    expect(bar).toHaveTextContent('2selected');
    await user.click(within(bar).getByRole('button', { name: 'Add to multiview' }));
    await waitFor(() => expect(bridge.watchGame).toHaveBeenCalledWith('g9'));
    expect(commands(bridge)).toContainEqual({ type: 'add_slot', tile: 4 });
    expect(screen.queryByRole('region', { name: 'Selected games' })).toBeNull();
  });

  it('takes no more picks than free screens, then makes the first pick the program (2026-12-12 E3)', async () => {
    // Four screens: the audio on tile 0 and the program on tile 1 stay, so two picks fit.
    const s = five(T0, [100, 70, 50, 40, 10, 5]);
    s.featured = 1;
    s.audioTile = 0;
    s.tiles = s.tiles.map((t) => ({ ...t, featured: t.index === 1 }));
    const spare = withSpare().games.at(-1)!;
    const { user, bridge } = await setup({ ...s, games: [...s.games, spare] });
    const games = await openAllGames(user, true);
    await user.click(games.getByRole('button', { name: /Show 1 more/ }));
    const select = async (name: string) =>
      (await openMore(user, name)).getByRole('button', { name: /^Select for Multiview/ });
    await user.click(await select('EEE–HOM'));
    await user.click(await select('ZZZ–HOM'));
    const third = await select('NEW–NHM');
    expect(third).toHaveTextContent('No other screen is free');
    await user.click(third);
    expect(await screen.findByText('Only 2 games fit on screen')).toBeInTheDocument();
    const bar = screen.getByRole('region', { name: 'Selected games' });
    expect(bar).toHaveTextContent('2selected');
    await user.click(within(bar).getByRole('button', { name: 'Add to multiview' }));
    await waitFor(() => expect(commands(bridge)).toContainEqual({ type: 'feature', tile: 4 }));
    const sent = commands(bridge).filter((c) => c.type === 'add_slot' || c.type === 'feature');
    expect(sent).toEqual([
      { type: 'add_slot', tile: 4 },
      { type: 'add_slot', tile: 5 },
      { type: 'feature', tile: 4 },
    ]);
    expect(bridge.watchGame).not.toHaveBeenCalled();
  });

  /** `withSpare` a moment later, with tile 5 a slot candidate carrying `gameId`. */
  function tileFiveUp(now: number, gameId: string, over: Partial<ReturnType<typeof tile>> = {}) {
    const s = five(now, [100, 70, 50, 40, 10, 5]);
    s.tiles[5] = tile(5, gameId, over);
    return { ...s, games: [...s.games, withSpare().games.at(-1)!] };
  }
  /** Find a stream without making it the program: the menu's Add to Multiview. */
  const findNew = async (user: User) =>
    user.click((await openMore(user, 'NEW–NHM')).getByRole('button', { name: /^Add to Multiview/ }));
  const pendingSent = (bridge: Bridge) =>
    commands(bridge).filter(
      (c) => (c.type === 'add_slot' && c.tile === 5) || (c.type === 'swap_slot' && c.incoming === 5),
    );

  it('a found stream goes on screen for its own game only, and lapses after 10 s (2026-12-12 E4)', async () => {
    const { user, bridge, push } = await setup(withSpare());
    await openAllGames(user, true);
    vi.mocked(bridge.watchGame).mockResolvedValue(5);
    await findNew(user);
    await waitFor(() => expect(bridge.watchGame).toHaveBeenCalledWith('g9'));
    // Tile 5 comes up with another game: not the one that was found, so it stays off.
    push(tileFiveUp(T0 + 2_000, 'g5'));
    // Past 10 s nothing waits any more, even for the right game.
    push(tileFiveUp(T0 + 11_000, 'g9'));
    push(tileFiveUp(T0 + 12_000, 'g9'));
    expect(pendingSent(bridge)).toEqual([]);
  });

  it('a found stream goes on screen when it comes up, and is dropped with a message when it cannot play here', async () => {
    const { user, bridge, push } = await setup(withSpare());
    await openAllGames(user, true);
    vi.mocked(bridge.watchGame).mockResolvedValue(5);
    await findNew(user);
    await waitFor(() => expect(bridge.watchGame).toHaveBeenCalledWith('g9'));
    push(tileFiveUp(T0 + 1_000, 'g9'));
    await waitFor(() => expect(pendingSent(bridge)).toEqual([{ type: 'add_slot', tile: 5 }]));
    cleanupAll();
    const again = await setup(withSpare());
    await openAllGames(again.user);
    vi.mocked(again.bridge.watchGame).mockResolvedValue(5);
    await findNew(again.user);
    await waitFor(() => expect(again.bridge.watchGame).toHaveBeenCalledWith('g9'));
    const desktopOnly = {
      source: {
        label: 'Provider',
        typeLabel: 'Provider window',
        detail: '',
        kind: { kind: 'provider_window' as const, external_url: 'https://provider.example/watch' },
      },
    };
    again.push(tileFiveUp(T0 + 1_000, 'g9', desktopOnly));
    expect(await screen.findByText("NEW–NHM can't play here · Opens on the desktop")).toBeInTheDocument();
    // Even if the engine lists it later, it doesn't come on screen.
    again.push(tileFiveUp(T0 + 2_000, 'g9'));
    expect(pendingSent(again.bridge)).toEqual([]);
  });

  it('Watch finds a stream and plays it in one tap (ez-033)', async () => {
    const { user, bridge, push } = await setup(withSpare());
    const games = await openAllGames(user, true);
    let found: (tile: number) => void = () => undefined;
    vi.mocked(bridge.watchGame).mockImplementation(() => new Promise((r) => (found = r)));
    await user.click(games.getByRole('button', { name: 'Watch NEW–NHM, auto-find a stream' }));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('g9');
    // The same button waits, until the stream is up.
    const waiting = () => games.queryByRole('button', { name: 'Finding a stream for NEW–NHM' });
    expect(waiting()).toBeDisabled();
    await act(async () => found(5));
    expect(waiting()).toBeDisabled();
    push(tileFiveUp(T0 + 1_000, 'g9'));
    // Making it the program is what puts it on screen.
    await waitFor(() => expect(commands(bridge)).toContainEqual({ type: 'feature', tile: 5 }));
    expect(pendingSent(bridge)).toEqual([]);
    // Watch opens Multiview. There is no player of its own.
    expect(screen.getByRole('main', { name: 'Multiview' })).not.toHaveAttribute('aria-hidden');
    expect(screen.queryByRole('main', { name: 'Player' })).toBeNull();
    expect(screen.queryByRole('heading', { level: 1, name: 'All games' })).toBeNull();
  });

  it('a stream found after the user went on to something else goes on screen, and takes no screen over (ez-033)', async () => {
    const { user, bridge, push, nav } = await setup(withSpare());
    const games = await openAllGames(user, true);
    vi.mocked(bridge.watchGame).mockResolvedValue(5);
    await user.click(games.getByRole('button', { name: 'Watch NEW–NHM, auto-find a stream' }));
    await user.click(within(nav).getByRole('button', { name: /News/ }));
    push(tileFiveUp(T0 + 1_000, 'g9'));
    await waitFor(() => expect(pendingSent(bridge)).toEqual([{ type: 'add_slot', tile: 5 }]));
    expect(commands(bridge).some((c) => c.type === 'feature')).toBe(false);
    expect(within(nav).getByRole('button', { name: /News/ })).toHaveAttribute('aria-current', 'page');
  });

  it('Watch on a tile’s game plays it at once', async () => {
    const { user, bridge } = await setup(withSpare());
    const games = await openAllGames(user, true);
    await user.click(games.getByRole('button', { name: 'Watch CCC–HOM, on screen' }));
    expect(commands(bridge)).toContainEqual({ type: 'feature', tile: 2 });
    expect(bridge.watchGame).not.toHaveBeenCalled();
    expect(screen.getByRole('main', { name: 'Multiview' })).not.toHaveAttribute('aria-hidden');
    expect(screen.queryByRole('main', { name: 'Player' })).toBeNull();
  });

  it('Live pressed again goes back to its top, out of All games (ez-033)', async () => {
    const { user, nav } = await setup();
    await openAllGames(user);
    document.querySelector('.m-page')!.scrollTop = 700;
    await user.click(within(nav).getByRole('button', { name: /Live/ }));
    expect(liveTitle()).toBeInTheDocument();
    expect(document.querySelector('.m-page')).toHaveProperty('scrollTop', 0);
  });

  it('All games: group by, cards or rows, your teams first; a star saves the team', async () => {
    const { user, bridge } = await setup(withSpare());
    const games = await openAllGames(user);
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Filters' }));
    await user.click(sheet.getByRole('button', { name: 'Start time' }));
    expect(sheet.getByRole('button', { name: 'Start time' })).toBePressed();
    const mine = sheet.getByRole('switch', { name: /^Your teams first/ });
    await user.click(mine);
    expect(mine).toBeChecked();
    await user.click(sheet.getByRole('button', { name: 'Rows' }));
    await user.click(sheet.getByRole('button', { name: 'Cards' }));
    expect(JSON.parse(localStorage.getItem('endzone.live.view') ?? '{}')).toMatchObject({
      group: 'time',
      density: 'cards',
      mineFirst: true,
    });
    await user.click(sheet.getByRole('button', { name: 'Done' }));
    // Cards show four games a group; the rest is behind Show more.
    await user.click(games.getByRole('button', { name: /Show 2 more/ }));
    await user.click((await openMore(user, 'NEW–NHM')).getByRole('button', { name: /^Favorite New Away/ }));
    await waitFor(() =>
      expect(bridge.saveSettings).toHaveBeenCalledWith({
        favoriteTeams: [expect.objectContaining({ id: 'a9', name: 'New Away' })],
      }),
    );
    // The menu stays open for the other team, and shows the star.
    expect(screen.getByRole('button', { name: /^Favorite New Away/ })).toBePressed();
    backGesture();
    backGesture();
    expect(
      within(screen.getByRole('region', { name: /^Your teams/ })).getByRole('button', {
        name: /Details for NEW–NHM/,
      }),
    ).toBeInTheDocument();
  });

  it('All games: Day groups a board with games on more than one day (ez-070)', async () => {
    const later = game('g9', {
      status: 'scheduled',
      startsAt: localDay(T0, 1) + 12 * 60 * 60 * 1000,
      redZone: false,
    });
    const one = five(T0, [100, 70, 50, 40, 10]);
    const { user, push } = await setup(one);
    await openAllGames(user);
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Filters' }));
    // Every game is on, so there is one day and nothing to group by it.
    expect(sheet.queryByRole('button', { name: 'Day' })).toBeNull();
    push({ ...one, now: T0 + 1_000, games: [...one.games, later] });
    await user.click(sheet.getByRole('button', { name: 'Day' }));
    expect(sheet.getByRole('button', { name: 'Day' })).toBePressed();
    expect(JSON.parse(localStorage.getItem('endzone.live.view') ?? '{}')).toMatchObject({ group: 'day' });
    // Live only: the games are all today's, and Day is still the choice.
    await user.click(sheet.getByRole('button', { name: /^Live \d/ }));
    expect(sheet.getByRole('button', { name: 'Day' })).toBePressed();
    await user.click(sheet.getByRole('button', { name: 'Clear filters' }));
    await user.click(sheet.getByRole('button', { name: 'Done' }));
    const titles = [...document.querySelectorAll('#m-sec-games .m-gsec h2')].map((h) => h.textContent);
    expect(titles).toEqual(['Today', 'Tomorrow']);
  });

  it('a tap on the featured game or on a card opens the game page (ez-032)', async () => {
    const { user } = await setup();
    const hero = within(screen.getByRole('article', { name: 'Featured: AAA–HOM' }));
    await user.click(hero.getByRole('button', { name: /^Details for AAA–HOM/ }));
    expect(screen.getByRole('dialog', { name: 'Away 0 at Home 0' })).toHaveClass('m-gsheet');
    backGesture();
    const games = await openAllGames(user);
    await user.click(games.getByRole('button', { name: /^Details for BBB–HOM/ }));
    const page = screen.getByRole('dialog', { name: 'Away 1 at Home 1' });
    expect(page).toHaveClass('m-gsheet');
    expect(within(page).getByRole('button', { name: 'Watch BBB–HOM, on screen' })).toHaveTextContent(
      /^Watch$/,
    );
  });

  it('has no list of the games on screen: they are right above it (ez-040)', async () => {
    await setup();
    expect(screen.queryByRole('region', { name: /On the multiview/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^(Show|Remove) tile/ })).toBeNull();
    expect(screen.getByRole('heading', { name: /^Director’s queue/ })).toBeInTheDocument();
  });

  it('Retry now dismisses a connection failure', async () => {
    const ds = {
      kind: 'offline' as const,
      severity: 'warning' as const,
      title: 'Offline',
      message: "Can't reach site.api.espn.com. No scores yet. Check your connection.",
      retryInMs: 25_000,
      dataAgeMs: null,
      actions: ['retry_now' as const],
    };
    const { user, bridge } = await setup({ ...five(T0, [100, 70, 50, 40, 10]), dataStatus: ds });
    expect(screen.getByText('Offline')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry now' }));
    expect(bridge.retryData).toHaveBeenCalled();
    expect(screen.queryByText('Offline')).toBeNull();
    expect(screen.queryByText(/Can't reach/)).toBeNull();
  });

  it('a refused scoreboard retries from the banner', async () => {
    const ds = {
      kind: 'adapter_error' as const,
      severity: 'warning' as const,
      title: 'Data error',
      message: 'site.example.org answered 403. EndZone will retry.',
      retryInMs: 15_000,
      dataAgeMs: null,
      actions: ['retry_now' as const],
    };
    const { user, bridge } = await setup({ ...five(T0, [100, 70, 50, 40, 10]), dataStatus: ds });
    expect(screen.queryByRole('button', { name: 'Open settings' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Retry now' }));
    expect(bridge.retryData).toHaveBeenCalled();
  });

  it('Channels lists a saved add-on’s networks: pin one, watch one', async () => {
    const s = five(T0, [100, 70, 50, 40, 10]);
    const { bridge, push } = pushBridge(s);
    const ch = {
      id: 'hn',
      type: 'tv',
      name: 'Harbor Network',
      description: '',
      manifestUrl: 'https://addon.example.org/manifest.json',
    };
    (bridge.getSettings as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...(await bridge.getSettings()),
      savedAddons: [{ name: 'Example', url: 'https://addon.example.org/manifest.json' }],
    });
    (bridge.listLinearChannels as ReturnType<typeof vi.fn>).mockResolvedValue([ch]);
    (bridge.watchChannel as ReturnType<typeof vi.fn>).mockResolvedValue(6);
    const user = userEvent.setup();
    render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
    push(s);
    const section = await screen.findByRole('region', { name: /Channels/ });
    await waitFor(() => expect(within(section).getByText('Harbor Network')).toBeInTheDocument());
    await user.click(within(section).getByRole('button', { name: 'Pin Harbor Network' }));
    expect(within(section).getByRole('button', { name: 'Unpin Harbor Network' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(within(section).getByRole('button', { name: 'Watch Harbor Network' }));
    await waitFor(() =>
      expect(bridge.watchChannel).toHaveBeenCalledWith(
        'https://addon.example.org/manifest.json',
        'hn',
        'tv',
        'Harbor Network',
      ),
    );
    await waitFor(() => expect(commands(bridge)).toContainEqual({ type: 'feature', tile: 6 }));
  });

  it('one channel lookup at a time: Watch waits while another channel is being found (2026-12-12 E7)', async () => {
    const s = five(T0, [100, 70, 50, 40, 10]);
    const { bridge, push } = pushBridge(s);
    const url = 'https://addon.example.org/manifest.json';
    const chs = [
      { id: 'hn', type: 'tv', name: 'Harbor Network', description: '', manifestUrl: url },
      { id: 'rn', type: 'tv', name: 'Ridge Network', description: '', manifestUrl: url },
    ];
    (bridge.getSettings as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...(await bridge.getSettings()),
      savedAddons: [{ name: 'Example', url }],
    });
    (bridge.listLinearChannels as ReturnType<typeof vi.fn>).mockResolvedValue(chs);
    (bridge.watchChannel as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise<number>(() => {}));
    const user = userEvent.setup();
    render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
    push(s);
    const section = await screen.findByRole('region', { name: /Channels/ });
    await waitFor(() => expect(within(section).getByText('Ridge Network')).toBeInTheDocument());
    await user.click(within(section).getByRole('button', { name: 'Watch Harbor Network' }));
    expect(within(section).getByRole('button', { name: 'Finding Harbor Network' })).toBeDisabled();
    const second = within(section).getByRole('button', { name: 'Watch Ridge Network' });
    expect(second).toBeDisabled();
    await user.click(second);
    expect(bridge.watchChannel).toHaveBeenCalledTimes(1);
    expect(commands(bridge).filter((c) => c.type === 'feature')).toEqual([]);
  });

  it('pulls add-on channels only on Live with the app in front (2026-12-12 E5)', async () => {
    let hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    try {
      const s = five(T0, [100, 70, 50, 40, 10]);
      const { bridge, push } = pushBridge(s);
      (bridge.getSettings as ReturnType<typeof vi.fn>).mockResolvedValue({
        ...(await bridge.getSettings()),
        savedAddons: [{ name: 'Example', url: 'https://addon.example.org/manifest.json' }],
      });
      const list = bridge.listLinearChannels as ReturnType<typeof vi.fn>;
      const user = userEvent.setup();
      render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
      push(s);
      const nav = await screen.findByRole('navigation', { name: 'Main' });
      await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
      await screen.findByRole('region', { name: /Channels/ });
      // On the board, but in the background: no catalog walk.
      await new Promise((r) => setTimeout(r, 20));
      expect(list).not.toHaveBeenCalled();
      // In front, on the News tab: still none.
      await user.click(within(nav).getByRole('button', { name: /News/ }));
      hidden = false;
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
      await new Promise((r) => setTimeout(r, 20));
      expect(list).not.toHaveBeenCalled();
      // Back on Live: one pull.
      await user.click(within(nav).getByRole('button', { name: /Live/ }));
      await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    } finally {
      delete (document as { hidden?: boolean }).hidden;
    }
  });
});

describe('MobileApp news, feeds and settings (desktop parity)', () => {
  beforeEach(() => {
    localStorage.removeItem(PREFS_KEY);
  });
  afterEach(cleanupAll);

  it('Settings › General › News & clips opens the shared section; Manage feeds goes to Feeds', async () => {
    const { user } = await setup();
    await openSettings(user, /General/, 'News & clips');
    expect(await screen.findByRole('heading', { level: 3, name: 'News & clips' })).toBeInTheDocument();
    expect(screen.getByLabelText('Video API key')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'YouTube channel or playlist link' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Manage feeds' }));
    expect(await screen.findByRole('heading', { name: 'Feeds' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3, name: 'News & clips' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Where stories show' })).toBeInTheDocument();
  });

  it('Settings › Playback › Phone has Pictures on mobile data', async () => {
    const { bridge, user } = await setup();
    await openSettings(user, /Playback Phone/);
    const pictures = screen.getByRole('switch', { name: /Pictures on mobile data/ });
    expect(pictures).toHaveAttribute('aria-checked', 'false');
    expect(pictures).toHaveTextContent(/no new feed pictures download on mobile data/);
    await user.click(pictures);
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ newsImagesOnMetered: true });
  });

  it('Settings › Playback › Phone: a refused Pictures on mobile data save shows why (2026-12-12 E6)', async () => {
    const { bridge, user } = await setup();
    vi.mocked(bridge.saveSettings).mockRejectedValue(new Error('Settings could not be saved'));
    await openSettings(user, /Playback Phone/);
    const pictures = screen.getByRole('switch', { name: /Pictures on mobile data/ });
    await user.click(pictures);
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ newsImagesOnMetered: true });
    expect(await screen.findByText('Settings could not be saved')).toBeInTheDocument();
    expect(pictures).toHaveAttribute('aria-checked', 'false');
  });

  it('the News filters survive Manage feeds and other tabs', async () => {
    const { user, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: /News/ }));
    const newsRail = () => within(screen.getByRole('region', { name: 'News pages' }));
    await user.click(await newsRail().findByRole('button', { name: 'My teams' }));
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Filters' }));
    await user.click(sheet.getByRole('button', { name: 'Yahoo' }));
    await user.click(sheet.getByRole('button', { name: 'NCAA Football' }));
    await user.click(sheet.getByRole('button', { name: 'Done' }));
    const kept = () => {
      expect(newsRail().getByRole('button', { name: 'My teams' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'Remove filter Yahoo' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove filter NCAA Football' })).toBeInTheDocument();
    };
    kept();
    await user.click(screen.getByRole('button', { name: 'Feeds' }));
    expect(await screen.findByRole('heading', { name: 'Feeds' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Feeds' })).toHaveAttribute('aria-pressed', 'true');
    // The rail is the same one, so any of its lists is the way back.
    await user.click(
      within(document.querySelector<HTMLElement>('.m-feeds')!).getByRole('button', { name: 'My teams' }),
    );
    expect(screen.queryByRole('heading', { name: 'Feeds' })).toBeNull();
    kept();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    await user.click(within(nav).getByRole('button', { name: /News/ }));
    kept();
  });

  it('News plays a clip, and My teams leads to Favorites (ez-033)', async () => {
    const { user, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: /News/ }));
    await user.click(await screen.findByRole('button', { name: /^Play clip: ERU 61-yd catch-and-run/ }));
    expect(screen.getByRole('dialog', { name: 'Clip' })).toBeInTheDocument();
    expect(backGesture()).toBe(true);
    await user.click(
      within(screen.getByRole('region', { name: 'News pages' })).getByRole('button', { name: 'My teams' }),
    );
    await user.click(await screen.findByRole('button', { name: 'Open Favorites' }));
    expect(await screen.findByRole('heading', { level: 3, name: 'Favorites' })).toBeInTheDocument();
  });

  it('Feed status opens over News; back closes it, Manage feeds goes to Feeds', async () => {
    const { user, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: /News/ }));
    await user.click(await screen.findByRole('button', { name: 'Feed status' }));
    expect(screen.getByRole('dialog', { name: 'Your feeds' })).toBeInTheDocument();
    expect(backGesture()).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'Your feeds' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Feed status' }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Your feeds' })).getByRole('button', {
        name: 'Manage feeds',
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Feeds' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Your feeds' })).toBeNull();
  });
});

describe('MobileApp updates (TM2 banner and Settings › About)', () => {
  beforeEach(() => {
    localStorage.removeItem(PREFS_KEY);
  });
  afterEach(() => {
    localStorage.removeItem('endzone.simulateUpdate');
  });

  it('a plain browser has no Updates and no banner', async () => {
    const { user } = await setup();
    const settings = await openSettings(user);
    const about = settings.getByRole('button', { name: /About/ });
    expect(about).not.toHaveTextContent(/updates/i);
    await user.click(about);
    expect(settings.queryByRole('heading', { name: 'Updates' })).toBeNull();
    expect(settings.queryByRole('button', { name: /updates/i })).toBeNull();
    expect(settings.getByRole('heading', { level: 2, name: 'EndZone' })).toBeInTheDocument();
    expect(screen.queryByText('Update available')).toBeNull();
  });

  it('simulate mode: the launch check shows the banner, and Settings › About has Updates', async () => {
    localStorage.setItem('endzone.simulateUpdate', '1');
    const { user } = await setup();
    expect(await screen.findByText('Update available', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Install and restart/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Dismiss update' }));
    expect(screen.queryByText('Update available')).toBeNull();
    const row = (await openSettings(user)).getByRole('button', { name: /updates/ });
    expect(row).toHaveTextContent(/^06 About v\d+\.\d+\.\d+, updates$/);
    await user.click(row);
    expect(await screen.findByRole('heading', { level: 3, name: 'Updates' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Check for updates/ })).toBeInTheDocument();
  });

  it('MobileNav › News tab', async () => {
    const { user, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: /News/ }));
    expect(within(nav).getByRole('button', { name: /News/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('heading', { name: 'News' })).toBeInTheDocument();
  });

  it('Live › headlines under the featured game, then today’s list, and Clips right after them (ez-067)', async () => {
    await setup();
    const watch = document.querySelector('.m-cta .m-watch') as HTMLElement;
    const headlines = screen.getByRole('region', { name: 'Headlines' });
    expect(headlines).toHaveTextContent('walk-on');
    expect(watch.compareDocumentPosition(headlines) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // No second card about the featured game between them (ez-040).
    const today = screen.getByRole('region', { name: /^Recommended today/ });
    expect(headlines.nextElementSibling).toBe(today);
    expect(today.nextElementSibling).toBeNull();
    const lead = today.closest('.m-lead')!;
    expect(lead.nextElementSibling).toBe(screen.getByRole('region', { name: /^Clips/ }));
  });

  it('MobileApp landscape › Live still shows the clock, scores and matchup', async () => {
    hold(true);
    try {
      await setup();
      const hero = screen.getByRole('article', { name: /^Featured: / });
      expect(hero.querySelector('.bb-score')).toHaveTextContent(/\d/);
      expect(hero).toHaveTextContent(/Q\d|:\d/);
      expect(hero.querySelector('.bb-names, .bb-match')).not.toBeNull();
      const card = document.querySelector('.m-tv');
      if (card) {
        expect(card.querySelector('.mq-clk, .mq-time')).not.toBeNull();
        expect(card.querySelector('.mq-sc')).not.toBeNull();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('MobileApp landscape › the rail is beside Live, News and Settings, never beside the games (ez-040)', async () => {
    const turn = hold(false);
    try {
      const { user, nav } = await setup();
      const rail = () => screen.queryByRole('navigation', { name: 'Sections' });
      expect(rail()).toBeNull();
      await user.click(within(nav).getByRole('button', { name: /News/ }));
      turn(true);
      expect(within(rail()!).getByRole('button', { name: 'News' })).toHaveAttribute('aria-current', 'page');
      expect(document.querySelector('.m-nav')).toHaveAttribute('data-hidden', '1');
      await user.click(within(rail()!).getByRole('button', { name: 'Settings' }));
      expect(rail()).toBeInTheDocument();
      await user.click(within(rail()!).getByRole('button', { name: /Multiview/ }));
      expect(rail()).toBeNull();
      expect(document.querySelector('.m-app')).toHaveAttribute('data-landscape', '1');
      for (const tile of document.querySelectorAll('.m-wall .m-tile:not(.r-hidden)')) {
        expect(tile.querySelector('.m-bug .clk')).not.toBeNull();
        expect(tile.querySelectorAll('.m-bug .tm').length).toBe(2);
      }
      await user.click(screen.getByRole('button', { name: /^Tile 1:/ }));
      expect(rail()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ['upright', false, new DOMRect(0, 100, 390, 220)],
    ['sideways', true, new DOMRect(0, 0, 400, 180)],
  ])('TapHint › %s it is inside the first game, never on a seam', async (_, landscape, rect) => {
    const anchor = hintAnchor(rect);
    expect(anchor.x).toBe(rect.x + rect.width / 2);
    // Not on the bottom edge: a break has its label and button there.
    expect(anchor.y).toBe(rect.y + rect.height / 2);
    expect(anchor.maxW).toBeLessThan(rect.width);
    const previous = `${window.location.pathname}${window.location.search}`;
    window.history.replaceState({}, '', `${window.location.pathname}?tab=multiview&hint=1`);
    hold(landscape);
    const spy = firstTileAt(rect);
    try {
      const bridge = mockBridge(five(T0, [100, 70, 50, 40]));
      (bridge as { kind: string }).kind = 'browser';
      render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
      // The fade starts at opacity 0, so the role query treats the pill as hidden.
      const pill = await waitFor(() => {
        const el = document.querySelector<HTMLElement>('.m-hintbar');
        expect(el).not.toBeNull();
        return el!;
      });
      expect(pill).toHaveTextContent('Tap a game for controls');
      expect(pill).toHaveAttribute('role', 'status');
      expect(pill.style.getPropertyValue('--hint-x')).toBe(`${anchor.x}px`);
      expect(pill.style.getPropertyValue('--hint-y')).toBe(`${anchor.y}px`);
      expect(pill.style.getPropertyValue('--hint-w')).toBe(`${anchor.maxW}px`);
      expect(document.querySelector('.m-wall')).not.toContainElement(pill);
    } finally {
      spy.mockRestore();
      vi.unstubAllGlobals();
      window.history.replaceState({}, '', previous);
    }
  });
});

describe('MobileApp phone audit (ez-025)', () => {
  beforeEach(() => {
    localStorage.removeItem(PREFS_KEY);
    failPlayback.tile = null;
    freezePlayback.tile = null;
  });
  afterEach(cleanupAll);

  const dock = () => document.querySelector('.m-dock');

  it('a button on a game only does its own job: the controls neither slide in nor go away', async () => {
    const s = five(T0, [100, 70, 50, 40, 10]);
    s.tiles[1] = { ...s.tiles[1]!, brk: { ...s.tiles[1]!.brk, state: 'break', muted: true } };
    localStorage.setItem(PREFS_KEY, JSON.stringify({ layouts: { portrait: 'grid', landscape: 'grid' } }));
    const { user, nav, bridge } = await setup(s);
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    const back = screen.getByRole('button', { name: 'It’s back, tile 2' });
    // The controls are away. Sideways they would slide over the button under the finger.
    expect(dock()).toHaveAttribute('data-hidden', '1');
    await user.click(back);
    expect(commands(bridge)).toContainEqual({ type: 'its_back', tile: 1 });
    expect(dock()).toHaveAttribute('data-hidden', '1');
    // With the controls up, the same press leaves them up.
    await user.click(screen.getByRole('button', { name: /^Tile 1:/ }));
    expect(dock()).not.toHaveAttribute('data-hidden');
    await user.click(back);
    expect(commands(bridge).filter((c) => c.type === 'its_back')).toHaveLength(2);
    expect(dock()).not.toHaveAttribute('data-hidden');
  });

  const app = () => document.querySelector('.m-app');
  const lane = () => document.querySelector('.m-lane');
  /** The core promoted tile 5 over tile 4: Keep DDD is on tile 5. */
  const promoted = (over: Partial<UiSnapshot> = {}): UiSnapshot => ({
    ...five(T0 + 25_000, [100, 70, 50, 40, 80], {
      order: [0, 1, 2, 4],
      last: { id: 7, at: T0 + 25_000, kind: 'margin', incoming: 4, outgoing: 3 },
    }),
    ...over,
  });
  const engineSays = (...errors: string[]) => ({
    toasts: errors.map((text, i) => ({ id: i + 1, at: T0, kind: 'error' as const, text })),
  });

  it('a refused command shows its message on top of the open Controls sheet, not under it', async () => {
    const { user, nav, bridge } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    await user.click(screen.getByRole('button', { name: 'Controls' }));
    vi.mocked(bridge.command).mockRejectedValue(new Error('The engine is busy'));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Controls' })).getByRole('switch', { name: /Director/ }),
    );
    expect(await screen.findByText('The engine is busy')).toBeInTheDocument();
    expect(lane()).toHaveAttribute('data-over', '1');
    // The band under the sheet stays closed, so the games do not move.
    expect(app()).not.toHaveAttribute('data-toast');
    await user.click(screen.getByRole('button', { name: 'Close controls' }));
    expect(lane()).not.toHaveAttribute('data-over');
    expect(app()).toHaveAttribute('data-toast', '1');
  });

  it('errors show over Settings and a story too', async () => {
    const { user, push } = await setup();
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    push({ ...five(T0 + 1_000, [100, 70, 50, 40, 10]), ...engineSays('The feed did not answer') });
    expect(within(lane() as HTMLElement).getByText('The feed did not answer')).toBeInTheDocument();
    expect(lane()).toHaveAttribute('data-over', '1');
    await user.click(screen.getByRole('button', { name: 'Close settings' }));
    expect(lane()).not.toHaveAttribute('data-over');
    await user.click(
      within(screen.getByRole('region', { name: 'Headlines' })).getByRole('button', { name: /walk-on QB/ }),
    );
    expect(await screen.findByRole('dialog', { name: 'Story' })).toBeInTheDocument();
    expect(lane()).toHaveAttribute('data-over', '1');
  });

  it('two errors show one after the other, 6 s each, and a cut by the director delays neither (ez-040)', async () => {
    const { push } = await setup();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // In steps, as time passes: in one jump the next message's own time would only start at its end.
    const pass = (ms: number) => {
      for (let t = 0; t < ms; t += 500) act(() => vi.advanceTimersByTime(500));
    };
    try {
      push(promoted(engineSays('The first', 'The second')));
      expect(lane()).toHaveTextContent(/^The first$/);
      pass(5_500);
      expect(lane()).toHaveTextContent(/^The first$/);
      pass(500);
      expect(lane()).toHaveTextContent(/^The second$/);
      pass(6_000);
      expect(lane()).toBeEmptyDOMElement();
    } finally {
      vi.useRealTimers();
    }
  });

  /** A phone that answers, with its events. `session()` is the last session the app asked for. */
  async function onPhone() {
    const sent: MediaCommand[] = [];
    let emit: (e: NativeEvent) => void = () => undefined;
    const media: NativeMedia = {
      available: true,
      lastError: null,
      command: vi.fn(async (c: MediaCommand) => {
        sent.push(c);
        return parseNativeState({ pipSupported: true, systemVolume: 7, systemMax: 15 });
      }),
      subscribe: (f) => {
        emit = f;
        return () => undefined;
      },
    };
    const { bridge, push } = pushBridge(five(T0, [100, 70, 50, 40, 10]));
    const user = userEvent.setup();
    render(<MobileApp bridge={bridge} media={media} />);
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    const session = () => sent.filter((c) => c.type === 'set_session').at(-1);
    await waitFor(() => expect(session()).toMatchObject({ active: true, muted: false }));
    const phone = async (...events: NativeEvent[]) => {
      for (const e of events) await act(async () => emit(e));
    };
    return { bridge, push, user, nav, session, phone };
  }
  const CALL: NativeEvent = { type: 'focus', state: 'loss_transient' };
  const CALL_OVER: NativeEvent = { type: 'focus', state: 'gain' };

  it('the sound comes back after a call, unless the user muted meanwhile', async () => {
    const { session, phone } = await onPhone();
    await phone(CALL);
    expect(session()).toMatchObject({ muted: true });
    await phone(CALL_OVER);
    expect(session()).toMatchObject({ muted: false });
    // Mute in the notification during the call.
    await phone(CALL, { type: 'media_action', action: 'mute' }, CALL_OVER);
    expect(session()).toMatchObject({ active: true, muted: true });
    await phone({ type: 'media_action', action: 'unmute' });
    expect(session()).toMatchObject({ muted: false });
    // Headphones pulled out during the call: the speaker stays quiet.
    await phone(CALL, { type: 'noisy' }, CALL_OVER);
    expect(session()).toMatchObject({ muted: true });
  });

  it('Stop ends the phone’s session, also during a call; the sound back on starts it again', async () => {
    const { user, nav, session, phone } = await onPhone();
    await phone(CALL, { type: 'media_action', action: 'stop' }, CALL_OVER);
    expect(session()).toMatchObject({ active: false, muted: true });
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    await user.click(screen.getByRole('button', { name: /Unmute all streams$/ }));
    expect(session()).toMatchObject({ active: true, muted: false });
    // Mute alone keeps the session, so the notification can unmute.
    await user.click(screen.getByRole('button', { name: /Mute all streams$/ }));
    expect(session()).toMatchObject({ active: true, muted: true });
  });

  it('a tile menu, Picture or Swap whose tile goes away closes, so Back and the controls work', async () => {
    const { user, nav, push } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    const menu = async () => {
      screen.getByRole('button', { name: /^Tile 4:/ }).focus();
      await user.keyboard('{ContextMenu}');
      return screen.getByRole('dialog', { name: /Tile 4/ });
    };
    const without4 = (now: number) => {
      const s = five(now, [100, 70, 50, 40, 10], { order: [0, 1, 2] });
      return { ...s, tiles: s.tiles.filter((t) => t.index !== 3) };
    };
    let at = T0;
    for (const item of [null, /Picture/, /Swap game/]) {
      at += 1_000;
      push(five(at, [100, 70, 50, 40, 10]));
      const open = await menu();
      if (item) await user.click(within(open).getByRole('button', { name: item }));
      await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
      at += 1_000;
      push(without4(at));
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    // Back from Multiview goes to Live; it used to close the menu nobody could see.
    expect(backGesture()).toBe(true);
    expect(liveTitle()).toBeInTheDocument();
    expect(backGesture()).toBe(false);
  });

  it('the tap hint shows once, for 4 seconds or until the controls are up', async () => {
    const hint = () => document.querySelector('.m-hintbar');
    const spy = firstTileAt(new DOMRect(0, 60, 390, 220));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { nav } = await setup();
      const go = (name: RegExp) => act(() => within(nav).getByRole('button', { name }).click());
      go(/Multiview/);
      expect(hint()).toHaveTextContent('Tap a game for controls');
      act(() => vi.advanceTimersByTime(4_000));
      expect(hint()).toBeNull();
      go(/News/);
      go(/Multiview/);
      expect(hint()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
    cleanupAll();
    localStorage.removeItem(PREFS_KEY);
    const again = await setup();
    await again.user.click(within(again.nav).getByRole('button', { name: /Multiview/ }));
    expect(hint()).not.toBeNull();
    await again.user.click(screen.getByRole('button', { name: /^Tile 1:/ }));
    expect(dock()).not.toHaveAttribute('data-hidden');
    expect(hint()).toBeNull();
    spy.mockRestore();
  });

  /** A story whose article can't be opened. */
  const story = (over: Partial<NewsView> = {}): NewsView => ({
    id: 'n1',
    feedId: 'espn-ncf',
    source: 'ESPN',
    builtin: true,
    headline: 'A saved headline',
    teaser: null,
    author: null,
    categories: [],
    via: null,
    at: 1,
    atFromFeed: true,
    firstSeen: 1,
    url: 'https://news.example.org/a',
    image: null,
    sport: 'college_football',
    teams: [],
    gameId: null,
    alsoIn: [],
    yourTeam: false,
    onTile: null,
    ...over,
  });
  const newsPage = (items: NewsView[]): NewsPage => ({
    items,
    rev: 1,
    counts: { stories: items.length, feedsOn: 1, forYourTeams: 0 },
    updatedAt: 1,
    failing: 0,
    stale: false,
  });

  it('an article that can’t be opened says why', async () => {
    const { bridge, user } = await setup();
    vi.mocked(bridge.getNews).mockResolvedValue(newsPage([story()]));
    vi.mocked(bridge.openNews).mockRejectedValue(new Error('No app can open this link'));
    await user.click(
      within(screen.getByRole('region', { name: 'Headlines' })).getByRole('button', { name: /walk-on QB/ }),
    );
    await user.click(await screen.findByRole('button', { name: 'Open article' }));
    expect(await screen.findByText('No app can open this link')).toBeInTheDocument();
  });

  it('a refused Keep watching shows only the reason, and moves no sound', async () => {
    const s = five(T0, [100, 70, 50, 40, 10]);
    s.tiles[0] = { ...s.tiles[0]!, hadAudio: true, brk: { ...s.tiles[0]!.brk, state: 'final' } };
    const { bridge, user, nav } = await setup(s);
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    vi.mocked(bridge.command).mockImplementation(async (c) =>
      c.type === 'keep_stream'
        ? { ok: false, message: 'That stream has ended' }
        : { ok: true, message: null },
    );
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await act(async () => screen.getByRole('button', { name: /^Keep watching/ }).click());
      expect(screen.getByText('That stream has ended')).toBeInTheDocument();
      // One message shows at a time: the next one would come up when this one's time is over.
      act(() => vi.advanceTimersByTime(6_000));
      expect(document.querySelector('.m-toast')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
    expect(commands(bridge)).toContainEqual({ type: 'keep_stream', tile: 0 });
    expect(commands(bridge).some((c) => c.type === 'set_audio_tile')).toBe(false);
  });

  it('Manage feeds from Settings opened from a game goes to News', async () => {
    const { user, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    screen.getByRole('button', { name: /^Tile 1:/ }).focus();
    await user.keyboard('{ContextMenu}');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^\d*Sources/ }));
    expect(await screen.findByRole('heading', { level: 3, name: 'Sources' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to settings' }));
    await user.click(screen.getByRole('button', { name: /General/ }));
    await user.click(screen.getByRole('button', { name: 'News & clips' }));
    await user.click(await screen.findByRole('button', { name: 'Manage feeds' }));
    expect(await screen.findByRole('heading', { name: 'Feeds' })).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: 'News' })).toHaveAttribute('aria-current', 'page');
  });

  it('two games being looked for are both marked until their own search ends', async () => {
    const base = five(T0, [100, 70, 50, 40, 10]);
    const off = ['NEW', 'OTH'].map((abbr) =>
      game(abbr, {
        away: { id: abbr, abbr, name: `${abbr} away`, color: '#123456', rank: null },
        home: { id: `${abbr}-h`, abbr: 'HOM', name: `${abbr} home`, color: '#654321', rank: null },
      }),
    );
    const first = { ...base, games: [...base.games.slice(0, 4), ...off] };
    const { bridge, push, user } = await setup(first);
    const done = new Map<string, (tile: number) => void>();
    const failed = new Map<string, (e: Error) => void>();
    vi.mocked(bridge.watchGame).mockImplementation(
      (id) =>
        new Promise((r, j) => {
          done.set(id, r);
          failed.set(id, j);
        }),
    );
    const games = await openAllGames(user, true);
    const button = (abbr: string) =>
      games.getByRole('button', { name: new RegExp(`^(Watch|Finding a stream for) ${abbr}–HOM`) });
    await user.click(button('NEW'));
    await user.click(button('OTH'));
    expect(button('NEW')).toBeDisabled();
    expect(button('OTH')).toBeDisabled();
    // Found, and up: its button plays it. The other one is still looking.
    await act(async () => done.get('NEW')?.(4));
    push({
      ...first,
      now: T0 + 1_000,
      tiles: [...first.tiles.slice(0, 4), tile(4, 'NEW')],
    });
    expect(button('NEW')).toBeEnabled();
    expect(button('NEW')).toHaveAccessibleName('Watch NEW–HOM, stream ready');
    expect(button('OTH')).toBeDisabled();
    // Only the last game asked for becomes the program; this one only went on screen.
    expect(commands(bridge)).toContainEqual({ type: 'add_slot', tile: 4 });
    expect(commands(bridge).some((c) => c.type === 'feature')).toBe(false);
    await act(async () => failed.get('OTH')?.(new Error('No stream in your sources')));
    expect(button('OTH')).toBeEnabled();
    expect(screen.getByText('No stream in your sources')).toBeInTheDocument();
  });

  it('a save’s late reply never puts older settings back', async () => {
    const { bridge, user, nav } = await setup();
    const replies: (() => void)[] = [];
    vi.mocked(bridge.saveSettings).mockImplementation(
      (patch) => new Promise((r) => replies.push(() => r({ ...DEFAULT_SETTINGS, ...patch }))),
    );
    await openSettings(user, /Multiview/);
    const margin = within(screen.getByRole('group', { name: 'Switch margin' }));
    const larger = margin.getByRole('button', { name: 'Larger switch margin' });
    await user.click(larger);
    await user.click(larger);
    expect(margin.getByText('16')).toBeInTheDocument();
    // The first save's reply still says 14.
    await act(async () => replies[0]?.());
    expect(margin.getByText('16')).toBeInTheDocument();
    await act(async () => replies[1]?.());
    expect(margin.getByText('16')).toBeInTheDocument();
    // A mute during a save: the mute is saved a moment later, so the reply still has the sound on.
    await user.click(larger);
    await user.click(screen.getByRole('button', { name: 'Close settings' }));
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    await user.click(screen.getByRole('button', { name: /Mute all streams$/ }));
    await act(async () => replies[2]?.());
    expect(screen.getByRole('button', { name: /Unmute all streams$/ })).toBeInTheDocument();
  });

  it('a team can be starred only once the saved list has loaded', async () => {
    const { bridge } = pushBridge(five(T0, [100, 70, 50, 40, 10]));
    let loaded: () => void = () => undefined;
    const saved = [{ id: 'x', name: 'Saved team', abbr: 'SVD', sport: 'college_football' }];
    vi.mocked(bridge.getSettings).mockReturnValue(
      new Promise((r) => (loaded = () => r({ ...DEFAULT_SETTINGS, favoriteTeams: saved }))),
    );
    const user = userEvent.setup();
    render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
    await waitFor(() => screen.getByRole('button', { name: 'All games' }));
    await openMore(user, 'BBB–HOM');
    // Until then the menu has no star to press.
    const star = () => screen.queryByRole('button', { name: /^Favorite Away 1/ });
    expect(star()).toBeNull();
    await act(async () => loaded());
    await user.click(star()!);
    // The saved team stays in the list.
    expect(bridge.saveSettings).toHaveBeenCalledWith({
      favoriteTeams: [saved[0], expect.objectContaining({ id: 'a1' })],
    });
  });

  it('Manage feeds opens at its own top, and Back finds News where it was', async () => {
    const { bridge, user, nav } = await setup();
    vi.mocked(bridge.getNews).mockResolvedValue(newsPage([story()]));
    await user.click(within(nav).getByRole('button', { name: 'News' }));
    expect(await screen.findByText('A saved headline')).toBeInTheDocument();
    const news = document.querySelector('.m-page') as HTMLElement;
    news.scrollTop = 500;
    await user.click(screen.getByRole('button', { name: 'Feeds' }));
    const feeds = (await screen.findByRole('heading', { name: 'Feeds' })).closest('.m-page') as HTMLElement;
    expect(feeds).not.toBe(news);
    expect(feeds.scrollTop).toBe(0);
    // News waits underneath, out of reach.
    expect(news).toHaveAttribute('inert');
    expect(news).toHaveAttribute('aria-hidden', 'true');
    expect(backGesture()).toBe(true);
    expect(feeds).not.toBeInTheDocument();
    expect(document.querySelector('.m-page')).toBe(news);
    expect(news).not.toHaveAttribute('inert');
    expect(news.scrollTop).toBe(500);
  });

  it('a refused change in Manage feeds shows its reason on screen', async () => {
    const { bridge, user, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: 'News' }));
    await user.click(screen.getByRole('button', { name: 'Feeds' }));
    vi.mocked(bridge.saveSettings).mockRejectedValue(new Error('Settings could not be saved'));
    await user.click(screen.getAllByRole('switch', { name: /^On: / })[0]!);
    expect(lane()).toHaveTextContent('Settings could not be saved');
  });

  it('the control bar stays while it is used: 4 s run from the last touch on it', async () => {
    const { user, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    await user.click(screen.getByRole('button', { name: /^Tile 1:/ }));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const away = () => dock()?.getAttribute('data-hidden') === '1';
      const mute = screen.getByRole('button', { name: /Mute all streams$/ });
      act(() => void fireEvent.pointerDown(mute));
      act(() => vi.advanceTimersByTime(3_000));
      // The finger is still on the bar.
      act(() => void fireEvent.pointerMove(screen.getByRole('button', { name: /^Layout: / })));
      act(() => vi.advanceTimersByTime(3_000));
      expect(away()).toBe(false);
      act(() => vi.advanceTimersByTime(1_000));
      expect(away()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  /** The frozen game has no saved mirror and nothing in the catalogs. */
  const noOtherStream = (bridge: Bridge) => {
    const none = async () => Promise.reject(new Error('No other stream for this game'));
    vi.mocked(bridge.tryMirror).mockImplementation(none);
    vi.mocked(bridge.findAnother).mockImplementation(none);
  };

  it('keeps a frozen game on its tile when it has another stream (ez-054)', async () => {
    freezePlayback.tile = 0;
    const first = five(T0, [100, 70, 50, 40, 90]);
    first.tiles = first.tiles.map((row) => ({
      ...row,
      source: {
        id: `s${row.index}`,
        label: 'Live',
        typeLabel: 'HLS',
        detail: '',
        kind: { kind: 'stream_url' as const, url: `https://example.test/${row.index}.m3u8` },
      },
    }));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { bridge } = await setup(first);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_000);
      });
      expect(bridge.tryMirror).toHaveBeenCalledWith(0, { gameId: 'g0', sourceId: 's0' });
      expect(bridge.assignSource).not.toHaveBeenCalled();
      expect(commands(bridge).some((cmd) => cmd.type === 'swap_slot' || cmd.type === 'feature')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops the search when its tile gets another game, and reports no error (ez-075)', async () => {
    freezePlayback.tile = 99;
    const first = five(T0, [100, 70, 50, 40, 90]);
    first.tiles = first.tiles.map((row) => ({
      ...row,
      source: {
        id: `s${row.index}`,
        label: 'Live',
        typeLabel: 'HLS',
        detail: '',
        kind: { kind: 'stream_url' as const, url: `https://example.test/${row.index}.m3u8` },
      },
    }));
    const { bridge, push } = await setup(first);
    let gone: () => void = () => undefined;
    vi.mocked(bridge.tryMirror).mockImplementation(
      () => new Promise((_, reject) => (gone = () => reject(new Error('No other stream for this game')))),
    );
    // It fails to load. An empty search for a stream like that is reported.
    act(() => freezePlayback.fail.get(0)?.('The server refused the stream (HTTP 403).'));
    expect(bridge.tryMirror).toHaveBeenCalledTimes(1);
    push({
      ...first,
      now: first.now + 1,
      tiles: first.tiles.map((row) => (row.index === 0 ? { ...row, gameId: 'g4' } : row)),
    });
    await act(async () => gone());
    expect(bridge.assignSource).not.toHaveBeenCalled();
    expect(bridge.findAnother).not.toHaveBeenCalled();
    expect(lane()).toBeEmptyDOMElement();
  });

  it('replaces a frozen featured and audio tile after handing those roles over', async () => {
    freezePlayback.tile = 0;
    const stream = {
      id: 'live',
      label: 'Live',
      typeLabel: 'HLS',
      detail: '',
      kind: { kind: 'stream_url' as const, url: 'https://example.test/live.m3u8' },
    };
    const first = five(T0, [100, 70, 50, 40, 90]);
    first.tiles = first.tiles.map((row) => ({ ...row, source: { ...stream, id: `s${row.index}` } }));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { bridge, push } = await setup(first);
      noOtherStream(bridge);
      vi.mocked(bridge.command).mockImplementation(async (cmd) => {
        if (cmd.type === 'feature') {
          push({
            ...first,
            now: first.now + 1,
            featured: cmd.tile,
            audioTile: cmd.tile,
          });
        }
        return { ok: true, message: null };
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_000);
      });
      await waitFor(() =>
        expect(commands(bridge)).toContainEqual({ type: 'swap_slot', outgoing: 0, incoming: 4 }),
      );
      expect(commands(bridge)).toContainEqual({ type: 'feature', tile: 4 });
      expect(bridge.assignSource).toHaveBeenCalledWith(0, null);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a newly opened stream when the hand-off already promoted it onto the wall', async () => {
    freezePlayback.tile = 0;
    const stream = {
      id: 'live',
      label: 'Live',
      typeLabel: 'HLS',
      detail: '',
      kind: { kind: 'stream_url' as const, url: 'https://example.test/live.m3u8' },
    };
    const first = five(T0, [100, 70, 50, 40, 10]);
    first.tiles = first.tiles.map((row) => ({ ...row, source: { ...stream, id: `s${row.index}` } }));
    first.games = [
      ...first.games,
      game('g5', {
        away: { id: 'a5', abbr: 'FFF', name: 'Away 5', color: '#336699', rank: null },
        home: { id: 'h5', abbr: 'HOM', name: 'Home 5', color: '#996633', rank: null },
        redZone: false,
      }),
    ];
    first.scores = [
      ...first.scores,
      {
        tile: 5,
        gameId: 'g5',
        matchup: 'FFF–HOM',
        score: 95,
        reason: 'close_late',
        reasonText: 'Live',
        content: 'live_gameplay',
        anticipation: false,
        garbage: false,
        excluded: false,
        breakState: 'live',
        breakdown: breakdown(95),
      },
    ];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { bridge, push } = await setup(first);
      noOtherStream(bridge);
      vi.mocked(bridge.watchGame).mockResolvedValue(5);
      vi.mocked(bridge.command).mockImplementation(async (cmd) => {
        if (cmd.type === 'feature' && cmd.tile === 5) {
          // The command tick promoted the new stream and took the frozen tile off before React painted.
          push({
            ...first,
            now: first.now + 1,
            featured: 5,
            audioTile: 5,
            tiles: [
              ...first.tiles.map((row) => ({ ...row, featured: false, audible: false })),
              tile(5, 'g5', { featured: true, audible: true, source: { ...stream, id: 's5' } }),
            ],
            slots: slotsView([100, 70, 50, 40, 10, 95], [5, 1, 2, 3], { guards: { 5: 'listening' } }),
          });
        }
        if (cmd.type === 'swap_slot') return { ok: false, message: 'Already on screen' };
        return { ok: true, message: null };
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_000);
      });
      await waitFor(() => expect(commands(bridge)).toContainEqual({ type: 'feature', tile: 5 }));
      expect(commands(bridge).some((cmd) => cmd.type === 'swap_slot')).toBe(false);
      expect(bridge.assignSource).not.toHaveBeenCalledWith(5, null);
      expect(document.querySelector('.m-lane')).not.toHaveAttribute('data-on');
      expect(screen.queryByText('Already on screen')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('Settings › Playback › Stream delay can be set by touch', async () => {
    const { user, bridge } = await setup();
    await openSettings(user, /Playback Phone/, 'Stream delay');
    const steps = await screen.findByRole('group', { name: 'Change the delay for tile 1' });
    const later = within(steps).getByRole('button', { name: '+5 s' });
    // The delay follows the picture until the switch hands it over. The dial itself answers keys only.
    expect(later).toBeDisabled();
    await user.click(screen.getByRole('switch', { name: 'Follow picture (auto)' }));
    await user.click(later);
    expect(commands(bridge)).toContainEqual({ type: 'nudge_delay', tile: 0, delta_ms: 5_000 });
  });
});
