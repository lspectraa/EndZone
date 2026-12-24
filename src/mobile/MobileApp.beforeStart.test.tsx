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
  const push = async (s: UiSnapshot) => {
    act(() => send(s));
    await act(async () => undefined);
  };
  return { bridge, user, push };
}

const allGames = () => within(screen.getByRole('region', { name: /All games/ }));

beforeEach(() => {
  for (const key of ['endzone.live.addAtStart', PREFS_KEY, 'endzone.live.view']) localStorage.removeItem(key);
});

describe('before the scheduled start, on the phone', () => {
  it('Find shows the start instead, in the list and on the game page, until the clock gets there', async () => {
    const { bridge, user, push } = await setup(board(next()));
    const held = allGames().getByRole('button', { name: /^Starts .*: NFK–SFK$/ });
    expect(held).toBeDisabled();
    await user.click(held);
    await user.click(allGames().getByRole('button', { name: /Details for NFK–SFK/ }));
    const page = within(screen.getByRole('dialog', { name: 'North Fork at South Fork' }));
    expect(page.getByRole('button', { name: /^Starts .*: NFK–SFK$/ })).toBeDisabled();
    expect(page.getByRole('button', { name: 'Add at game start' })).toBeEnabled();
    expect(bridge.watchGame).not.toHaveBeenCalled();
    // The feed still says "scheduled".
    await push(board(next(), START));
    await user.click(page.getByRole('button', { name: 'Find a stream for NFK–SFK' }));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('next');
  });

  it('a game delayed before its first play can’t be selected either', async () => {
    const { push } = await setup(board(next({ status: 'delayed' })));
    const select = () => allGames().queryByRole('checkbox', { name: 'Select North Fork at South Fork' });
    expect(select()).toBeNull();
    await push(board(next({ status: 'delayed' }), START));
    expect(select()).toBeInTheDocument();
  });

  it('a game without a start time is not held back', async () => {
    const { bridge, user } = await setup(board(next({ startsAt: null })));
    await user.click(allGames().getByRole('button', { name: 'Find a stream for NFK–SFK' }));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('next');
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
