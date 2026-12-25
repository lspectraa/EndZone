import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bridge } from '../bridge';
import { NoNativeMedia } from '../bridge/mobileNative';
import { mockBridge, slotsView, snapshot, tile } from '../test/fixtures';
import type { LinearChannel, TileView, UiSnapshot } from '../types';
import { PREFS_KEY } from './lib/prefs';
import { MobileApp } from './MobileApp';

// Channel cards on the phone's Live tab (ez-030). "In Grid" means on one of the phone's screens.

const URL = 'https://addon.example.org/manifest.json';
const channel = (id: string, name: string): LinearChannel => ({
  id,
  type: 'tv',
  name,
  description: '',
  manifestUrl: URL,
});

const channelTile = (index: number, over: Partial<TileView> = {}): TileView => ({
  ...tile(index, 'x'),
  gameId: null,
  linear: true,
  source: {
    id: `s${index}`,
    label: 'Add-on channel · Harbor Network',
    typeLabel: 'Add-on channel',
    detail: 'Harbor Network',
    kind: { kind: 'demo' },
  },
  ...over,
});
/** Four games on tiles 0–3; `order` is what is on screen. */
const board = (order: number[], extra: TileView[] = []): UiSnapshot => ({
  ...snapshot(),
  mode: 'live',
  tiles: [...snapshot().tiles, ...extra],
  slots: slotsView([90, 70, 12, 10, 5], order),
});

async function setup(first: UiSnapshot) {
  const bridge = mockBridge(first);
  let send: (s: UiSnapshot) => void = () => undefined;
  (bridge as { subscribe: Bridge['subscribe'] }).subscribe = vi.fn((cb: (s: UiSnapshot) => void) => {
    send = cb;
    cb(first);
    return () => undefined;
  });
  vi.mocked(bridge.getSettings).mockResolvedValue({
    ...(await bridge.getSettings()),
    savedAddons: [{ name: 'Example', url: URL }],
  });
  vi.mocked(bridge.listLinearChannels).mockResolvedValue([
    channel('hn', 'Harbor Network'),
    channel('rn', 'Ridge Network'),
  ]);
  vi.mocked(bridge.watchChannel).mockResolvedValue(4);
  const user = userEvent.setup();
  render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
  const section = within(await screen.findByRole('region', { name: /Channels/ }));
  await section.findByRole('button', { name: 'Watch Harbor Network' });
  const push = async (s: UiSnapshot) => {
    act(() => send(s));
    await act(async () => undefined);
  };
  const sent = (type: string) =>
    vi
      .mocked(bridge.command)
      .mock.calls.map(([c]) => c as { type: string })
      .filter((c) => c.type === type);
  return { bridge, user, push, sent, section };
}
const ADD = 'Add Harbor Network to Multiview';
const ON = 'In Grid: remove Harbor Network from Multiview';
const live = () =>
  within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: /Live/ });

beforeEach(() => {
  for (const key of [PREFS_KEY, 'endzone.channels.pinned']) localStorage.removeItem(key);
});

describe('channel cards on the phone (ez-030)', () => {
  it('Multiview finds the stream, puts it on screen once its tile is there, and stays on Live', async () => {
    const { bridge, user, push, sent, section } = await setup(board([0, 1, 2]));
    await user.click(section.getByRole('button', { name: ADD }));
    expect(bridge.watchChannel).toHaveBeenCalledExactlyOnceWith(URL, 'hn', 'tv', 'Harbor Network');
    // Not before the engine shows the tile with this channel on it.
    expect(sent('add_slot')).toEqual([]);
    await push(board([0, 1, 2], [channelTile(4)]));
    await waitFor(() => expect(sent('add_slot')).toEqual([{ type: 'add_slot', tile: 4 }]));
    expect(await screen.findByText('Harbor Network added · tile 5')).toBeInTheDocument();
    expect(sent('feature')).toEqual([]);
    expect(live()).toHaveAttribute('aria-current', 'page');
    await push(board([0, 1, 2, 4], [channelTile(4)]));
    expect(section.getByRole('button', { name: ON })).toBeEnabled();
    expect(sent('add_slot')).toHaveLength(1);
  });

  it('pressed twice before its tile shows up, it is still added once', async () => {
    const { bridge, user, push, sent, section } = await setup(board([0, 1, 2]));
    await user.click(section.getByRole('button', { name: ADD }));
    await user.click(section.getByRole('button', { name: ADD }));
    expect(bridge.watchChannel).toHaveBeenCalledTimes(2);
    await push(board([0, 1, 2], [channelTile(4)]));
    await waitFor(() => expect(sent('add_slot')).not.toEqual([]));
    await push(board([0, 1, 2], [channelTile(4)]));
    expect(sent('add_slot')).toEqual([{ type: 'add_slot', tile: 4 }]);
  });

  it('a channel that is on screen comes off, like Remove tile', async () => {
    const { bridge, user, sent, section } = await setup(board([0, 1, 4], [channelTile(4)]));
    await user.click(section.getByRole('button', { name: ON }));
    await waitFor(() => expect(sent('remove_slot')).toEqual([{ type: 'remove_slot', tile: 4 }]));
    expect(bridge.watchChannel).not.toHaveBeenCalled();
    expect(bridge.removeSource).not.toHaveBeenCalled();
  });

  it('a channel with a tile that is off screen goes on without a second lookup', async () => {
    const { bridge, user, sent, section } = await setup(board([0, 1], [channelTile(4)]));
    await user.click(section.getByRole('button', { name: ADD }));
    await waitFor(() => expect(sent('add_slot')).toEqual([{ type: 'add_slot', tile: 4 }]));
    expect(await screen.findByText('Harbor Network added · tile 5')).toBeInTheDocument();
    expect(bridge.watchChannel).not.toHaveBeenCalled();
  });

  it('a listing the shell refuses before its start says why and leaves the screens alone (ez-035)', async () => {
    const { bridge, user, sent, section } = await setup(board([0, 1]));
    vi.mocked(bridge.watchChannel).mockRejectedValue(new Error('This game has not started yet.'));
    await user.click(section.getByRole('button', { name: ADD }));
    expect(await screen.findByText('This game has not started yet.')).toBeInTheDocument();
    expect(sent('add_slot')).toEqual([]);
    expect(section.getByRole('button', { name: ADD })).toBeEnabled();
  });
});
