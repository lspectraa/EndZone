import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bridge } from '../bridge';
import { NoNativeMedia } from '../bridge/mobileNative';
import { game, mockBridge, slotsView, snapshot, tile } from '../test/fixtures';
import type { GameView, UiSnapshot } from '../types';
import { PREFS_KEY } from './lib/prefs';
import { MobileApp } from './MobileApp';
import { SwapSheet } from './overlays';

// A stream can't be opened before its game's scheduled start (ez-035): every way in on the phone.

const T0 = Date.now();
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
    ...over,
  });

const board = (g: GameView, now = T0): UiSnapshot => ({
  ...snapshot(),
  mode: 'live',
  now,
  games: [g, game('on0', { startsAt: T0 - 60_000 })],
  tiles: [tile(0, 'on0', { featured: true, audible: true })],
  featured: 0,
  audioTile: 0,
  scores: [],
  slots: slotsView([90], [0]),
});

async function setup(first: UiSnapshot) {
  const bridge = mockBridge(first);
  let send: (s: UiSnapshot) => void = () => undefined;
  (bridge as { subscribe: Bridge['subscribe'] }).subscribe = vi.fn((cb: (s: UiSnapshot) => void) => {
    send = cb;
    cb(first);
    return () => undefined;
  });
  vi.mocked(bridge.watchGame).mockResolvedValue(1);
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

const allGames = () => within(screen.getByRole('region', { name: 'All games' }));
/** The game's `…` menu, which holds what the card's one button does not do (ez-033). */
const openMore = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(allGames().getByRole('button', { name: 'More for NFK–SFK' }));
  return within(screen.getByRole('dialog', { name: 'More for NFK–SFK' }));
};

beforeEach(() => {
  for (const key of ['endzone.live.addAtStart', PREFS_KEY, 'endzone.live.view']) localStorage.removeItem(key);
});

describe('before the scheduled start, on the phone', () => {
  it('there is no Watch, in the list, its menu or on the game page, until the clock gets there', async () => {
    const { bridge, user, push } = await setup(board(next()));
    // The card offers to add it at its start (ez-020) instead, and says when that is.
    const add = allGames().getByRole('button', { name: /^Add feed at game start: NFK–SFK, / });
    expect(allGames().queryByRole('button', { name: /^Watch NFK–SFK/ })).toBeNull();
    await user.click(add);
    expect(allGames().getByRole('button', { name: /^Adds at start: NFK–SFK, / })).toBePressed();
    await user.click(allGames().getByRole('button', { name: /^Adds at start: NFK–SFK, / }));
    const menu = await openMore(user);
    expect(menu.queryByRole('button', { name: /^(Switch stream|Add to Multiview|Select)/ })).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(allGames().getByRole('button', { name: /Details for NFK–SFK/ }));
    const page = within(screen.getByRole('dialog', { name: 'North Fork at South Fork' }));
    expect(page.getByRole('button', { name: /^Starts .*: NFK–SFK$/ })).toBeDisabled();
    expect(page.getByRole('button', { name: 'Add at game start' })).toBeEnabled();
    expect(bridge.watchGame).not.toHaveBeenCalled();
    // The feed still says "scheduled".
    await push(board(next(), START));
    await user.click(page.getByRole('button', { name: 'Watch NFK–SFK, auto-find a stream' }));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('next');
  });

  it('a game delayed before its first play can’t be selected either', async () => {
    const { user, push } = await setup(board(next({ status: 'delayed' })));
    const menu = await openMore(user);
    const select = () => menu.queryByRole('button', { name: /^Select for Multiview/ });
    expect(select()).toBeNull();
    await push(board(next({ status: 'delayed' }), START));
    expect(select()).toBeEnabled();
  });

  it('a game without a start time is not held back', async () => {
    const { bridge, user } = await setup(board(next({ startsAt: null })));
    // Its card offers Add at game start, like any game still to come. Its menu and page can look now.
    const menu = await openMore(user);
    await user.click(menu.getByRole('button', { name: /^Add to Multiview/ }));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('next');
    await user.click(allGames().getByRole('button', { name: /Details for NFK–SFK/ }));
    const page = within(screen.getByRole('dialog', { name: 'North Fork at South Fork' }));
    expect(page.queryByRole('button', { name: /^Starts / })).toBeNull();
  });

  it('the Swap sheet lists it with its start, and it can’t be picked', async () => {
    const onFind = vi.fn();
    const sheet = (now: number) => (
      <SwapSheet
        snap={board(next(), now)}
        tile={null}
        shown={[0]}
        liveOnly={false}
        required={false}
        onPick={vi.fn()}
        onTrade={vi.fn()}
        onFind={onFind}
        onSources={vi.fn()}
        onRemove={null}
        onClose={vi.fn()}
      />
    );
    const user = userEvent.setup();
    const { rerender } = render(sheet(T0));
    const row = () => within(screen.getByRole('list', { name: 'Find a stream' })).getByRole('button');
    expect(row()).toBeDisabled();
    expect(row()).toHaveTextContent(/Starts /);
    await user.click(row());
    expect(onFind).not.toHaveBeenCalled();
    rerender(sheet(START));
    await user.click(row());
    expect(onFind).toHaveBeenCalledOnce();
  });
});
