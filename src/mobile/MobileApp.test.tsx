import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NoNativeMedia, type MediaCommand, type NativeEvent, type NativeMedia } from '../bridge/mobileNative';
import { breakdown, game, mockBridge, snapshot, tile } from '../test/fixtures';
import type { Bridge } from '../bridge';
import type { TileScore, UiSnapshot } from '../types';
import { PREFS_KEY } from './lib/prefs';
import { MobileApp } from './MobileApp';

// Fictional placeholder teams only.
const ABBR = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'];
const T0 = 1_000_000;

/** Five live games on five tiles; tile 0 is the program and has the audio. */
function five(now: number, scores: number[]): UiSnapshot {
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
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  return { bridge, push, user, nav };
}

const shownTiles = () =>
  Array.from(document.querySelectorAll<HTMLElement>('.m-wall .m-tile'))
    .map((el) => Number(el.dataset.tile))
    .sort();

const commands = (bridge: Bridge) =>
  (bridge.command as unknown as { mock: { calls: [{ type: string; tile?: number }][] } }).mock.calls.map(
    (c) => c[0],
  );

describe('MobileApp', () => {
  beforeEach(() => {
    localStorage.removeItem(PREFS_KEY);
  });

  it('opens on On now and moves between the four tabs', async () => {
    const { user, nav } = await setup();
    expect(within(nav).getByRole('button', { name: /On now/ })).toHaveAttribute('aria-current', 'page');
    await user.click(within(nav).getByRole('button', { name: /Games/ }));
    expect(within(nav).getByRole('button', { name: /Games/ })).toHaveAttribute('aria-current', 'page');
    const filters = screen.getByRole('group', { name: 'Filter games' });
    await user.click(within(filters).getByRole('button', { name: /Favorites/ }));
    expect(screen.getByText('No games here.')).toBeInTheDocument();
    await user.click(within(nav).getByRole('button', { name: /Settings/ }));
    expect(screen.getByRole('button', { name: /Sources/ })).toBeInTheDocument();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    expect(screen.getByRole('main', { name: 'Multiview' })).not.toHaveAttribute('aria-hidden');
  });

  it('plays four tiles at most: the best four, with the program and audio tile on screen', async () => {
    await setup();
    expect(shownTiles()).toEqual([0, 1, 2, 3]);
    expect(document.querySelector('.m-tile.r-main')).toHaveAttribute('data-tile', '0');
  });

  it('switches between 1+3 and 2×2 and remembers it', async () => {
    const { user, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    const wall = document.querySelector('.m-wall');
    expect(wall).toHaveAttribute('data-view', 'p13');
    await user.click(screen.getByRole('radio', { name: 'Two by two' }));
    expect(wall).toHaveAttribute('data-view', 'grid');
    expect(document.querySelectorAll('.m-tile.r-grid')).toHaveLength(4);
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}')).toMatchObject({ layout: 'grid' });
  });

  it('long-press (context-menu key) opens the slab menu; Escape closes it', async () => {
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

  it('double-tap opens the player for that tile', async () => {
    const { user, nav } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    const t1 = screen.getByRole('button', { name: /^Tile 1:/ });
    t1.focus();
    await user.keyboard('{Enter}{Enter}');
    expect(await screen.findByRole('main', { name: 'Player' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to multiview' })).toBeInTheDocument();
  });

  it('a director promotion shows a toast; Keep puts the old game back', async () => {
    const { push, user, nav, bridge } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    // 25 s later the game off screen beats the weakest screen by more than the margin.
    push(five(T0 + 25_000, [100, 70, 50, 40, 80]));
    expect(shownTiles()).toEqual([0, 1, 2, 4]);
    expect(screen.getByText('Director: EEE–HOM in, DDD–HOM out')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep DDD' }));
    expect(shownTiles()).toEqual([0, 1, 2, 3]);
    // Kept: the same game doesn't come straight back.
    push(five(T0 + 30_000, [100, 70, 50, 40, 85]));
    expect(shownTiles()).toEqual([0, 1, 2, 3]);
    // The phone layer never sends engine commands for its own swaps.
    expect(commands(bridge).filter((c) => c.type !== 'observe_frame')).toEqual([]);
  });

  it('the master mute saves to the shared settings', async () => {
    const { user, nav, bridge } = await setup();
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    await user.click(screen.getByRole('button', { name: 'Mute all streams' }));
    expect(screen.getByRole('button', { name: 'Unmute all streams' })).toBeInTheDocument();
    await waitFor(() =>
      expect(bridge.saveSettings).toHaveBeenCalledWith({ masterVolume: 100, masterMuted: true }),
    );
  });

  it('on the phone: a session for the heard game, PiP when allowed, events mute, Full screen hides the bars', async () => {
    const sent: MediaCommand[] = [];
    let emit: (e: NativeEvent) => void = () => undefined;
    const phone: NativeMedia = {
      available: true,
      command: vi.fn(async (c: MediaCommand) => {
        sent.push(c);
        return null;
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
    // Full screen (Player) uses the phone's immersive mode.
    const nav = screen.getByRole('navigation', { name: 'Main' });
    await user.click(within(nav).getByRole('button', { name: /Multiview/ }));
    const t1 = screen.getByRole('button', { name: /^Tile 1:/ });
    t1.focus();
    await user.keyboard('{Enter}{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Full screen' }));
    expect(sent).toContainEqual({ type: 'set_immersive', on: true });
  });
});
