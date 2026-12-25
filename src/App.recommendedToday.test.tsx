import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Bridge } from './bridge';
import { NoNativeMedia } from './bridge/mobileNative';
import { MobileApp } from './mobile/MobileApp';
import { game, mockBridge, slotsView, snapshot, tile } from './test/fixtures';
import type { GameView, UiSnapshot } from './types';

/** Recommended today (ez-021) with Add at game start (ez-020), through both whole apps. */

const KEY = 'endzone.live.addAtStart';
const NAME = 'North Fork at South Fork';
/** Local 3:00 PM on Wed Dec 23, 2026: far from every edge of a part of the day. */
const T0 = new Date(2026, 11, 23, 15).getTime();
const START = T0 + 60_000;

const next = (over: Partial<GameView> = {}): GameView =>
  game('next', {
    away: { id: 'nfk', abbr: 'NFK', name: 'North Fork', color: '#2b6cb0', rank: null },
    home: { id: 'sfk', abbr: 'SFK', name: 'South Fork', color: '#b02b4f', rank: null },
    status: 'scheduled',
    period: 0,
    clockLabel: 'PRE',
    situationLabel: '',
    redZone: false,
    startsAt: START,
    topRank: 2,
    ...over,
  });

/** One live game on tile 0 beside the next game. */
function board(g: GameView, now: number): UiSnapshot {
  return {
    ...snapshot(),
    mode: 'live',
    now,
    games: [game('on0', { startsAt: T0 - 60_000, topRank: 1 }), g],
    tiles: [tile(0, 'on0', { featured: true, audible: true })],
    featured: 0,
    audioTile: 0,
    scores: [],
    slots: slotsView([90], [0]),
  };
}

function fakeBridge(first: UiSnapshot) {
  const bridge = mockBridge(first);
  let send: (s: UiSnapshot) => void = () => undefined;
  (bridge as { subscribe: Bridge['subscribe'] }).subscribe = vi.fn((cb: (s: UiSnapshot) => void) => {
    send = cb;
    cb(first);
    return () => undefined;
  });
  vi.mocked(bridge.watchGame).mockResolvedValue(1);
  const push = async (s: UiSnapshot) => {
    vi.setSystemTime(s.now);
    act(() => send(s));
    await act(async () => undefined);
  };
  return { bridge, push };
}

const today = () => screen.getByRole('region', { name: /^Recommended today/ });
const list = (name: string) => within(today()).queryByRole('region', { name: new RegExp(`^${name}`) });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: T0 });
  localStorage.clear();
});
afterEach(() => vi.useRealTimers());

describe('Add at game start from Recommended today', () => {
  it('desktop: chosen in the card’s menu, added once at the start, then listed under On now', async () => {
    const { bridge, push } = fakeBridge(board(next(), T0));
    const user = userEvent.setup();
    render(<App bridge={bridge} />);
    await screen.findByRole('main', { name: 'Scoreboard' });
    const card = within(list('This afternoon')!).getByRole('listitem', { name: NAME });
    await user.pointer({ keys: '[MouseRight]', target: card });
    await user.click(screen.getByRole('menuitem', { name: 'Add at game start' }));
    expect(within(card).getByText('Adds at start')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(KEY) ?? '')).toEqual(['next']);
    expect(bridge.watchGame).not.toHaveBeenCalled();

    await push(board(next({ status: 'in_progress', period: 1 }), START));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('next');
    // The mapping is the only command: nothing is featured and the audio does not move.
    expect(vi.mocked(bridge.command).mock.calls.map((c) => c[0])).toEqual([
      { type: 'map_tile', tile: 1, game_id: 'next' },
    ]);
    expect(screen.getByRole('main', { name: 'Scoreboard' })).toBeInTheDocument();
    expect(list('This afternoon')).toBeNull();
    expect(within(list('On now')!).getByRole('listitem', { name: NAME })).toBeInTheDocument();
  });

  it('phone: chosen in the sheet, added once at the start, then listed under On now', async () => {
    const { bridge, push } = fakeBridge(board(next(), T0));
    const user = userEvent.setup();
    render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
    await screen.findByRole('navigation', { name: 'Main' });
    await user.click(within(list('This afternoon')!).getByRole('button', { name: /^Details for NFK–SFK/ }));
    const sheet = screen.getByRole('dialog', { name: NAME });
    await user.click(within(sheet).getByRole('button', { name: 'Add at game start' }));
    await user.keyboard('{Escape}');
    expect(within(list('This afternoon')!).getByText('Adds at start')).toBeInTheDocument();

    await push(board(next({ status: 'in_progress', period: 1 }), START));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('next');
    expect(list('This afternoon')).toBeNull();
    expect(within(list('On now')!).getByRole('button', { name: /^Details for NFK–SFK/ })).toBeInTheDocument();
  });
});
