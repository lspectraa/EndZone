import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Bridge } from './bridge';
import { mockBridge, snapshot as demo, tile } from './test/fixtures';
import type { LinearChannel, TileView, UiSnapshot } from './types';

// Channel cards on the desktop's Live page (ez-030): Multiview, Watch, and the shell's refusals.

const URL = 'https://addon.example.org/manifest.json';
/** The desktop opens on Live when its data is live. */
const snapshot = (): UiSnapshot => demo({ mode: 'live' });
const channel = (id: string, name: string): LinearChannel => ({
  id,
  type: 'tv',
  name,
  description: '',
  manifestUrl: URL,
});
const HARBOR = channel('hn', 'Harbor Network');
const RIDGE = channel('rn', 'Ridge Network');

/** The tile the shell makes for a channel: no game, its source called after the channel. */
const channelTile = (index: number, name: string): TileView => ({
  ...tile(index, 'x'),
  gameId: null,
  linear: true,
  source: {
    id: `s${index}`,
    label: `Add-on channel · ${name}`,
    typeLabel: 'Add-on channel',
    detail: name,
    kind: { kind: 'demo' },
  },
});
const withTile = (t: TileView): UiSnapshot => ({ ...snapshot(), tiles: [...snapshot().tiles, t] });

async function setup(first: UiSnapshot = snapshot()) {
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
  vi.mocked(bridge.listLinearChannels).mockResolvedValue([HARBOR, RIDGE]);
  vi.mocked(bridge.watchChannel).mockResolvedValue(4);
  const user = userEvent.setup();
  render(<App bridge={bridge} />);
  await screen.findByRole('button', { name: 'Watch Harbor Network' });
  const push = async (s: UiSnapshot) => {
    act(() => send(s));
    await act(async () => undefined);
  };
  const featured = () =>
    vi.mocked(bridge.command).mock.calls.filter(([c]) => (c as { type: string }).type === 'feature');
  return { bridge, user, push, featured };
}
const onLive = () => screen.queryByRole('main', { name: 'Scoreboard' }) != null;

beforeEach(() => {
  for (const key of ['endzone.channels.pinned', 'endzone.live.collapsed']) localStorage.removeItem(key);
});

describe('channel cards on Live, desktop (ez-030)', () => {
  it('Multiview puts the channel on a tile and stays on Live; pressed again it takes the tile away', async () => {
    const { bridge, user, push, featured } = await setup();
    await user.click(screen.getByRole('button', { name: 'Add Harbor Network to Multiview' }));
    expect(bridge.watchChannel).toHaveBeenCalledExactlyOnceWith(URL, 'hn', 'tv', 'Harbor Network');
    expect(await screen.findByText('Harbor Network added · tile 5')).toBeInTheDocument();
    expect(onLive()).toBe(true);
    expect(featured()).toEqual([]);

    await push(withTile(channelTile(4, 'Harbor Network')));
    // Only its own card changes.
    expect(screen.getByRole('button', { name: 'Add Ridge Network to Multiview' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'In Grid: remove Harbor Network from Multiview' }));
    expect(bridge.removeSource).toHaveBeenCalledExactlyOnceWith('s4');
    expect(await screen.findByText('Tile 5 removed')).toBeInTheDocument();
    expect(bridge.watchChannel).toHaveBeenCalledOnce();
    await push(snapshot());
    expect(screen.getByRole('button', { name: 'Add Harbor Network to Multiview' })).toBeEnabled();
  });

  it('Watch still makes it the program and opens the multiview', async () => {
    const { bridge, user, featured } = await setup();
    await user.click(screen.getByRole('button', { name: 'Watch Harbor Network' }));
    await waitFor(() => expect(featured()).toEqual([[{ type: 'feature', tile: 4 }]]));
    expect(bridge.watchChannel).toHaveBeenCalledOnce();
    await waitFor(() => expect(onLive()).toBe(false));
  });

  it('while one is looked up its card says so and every other card waits', async () => {
    const { bridge, user } = await setup();
    let found: (tile: number) => void = () => undefined;
    vi.mocked(bridge.watchChannel).mockImplementation(() => new Promise((ok) => (found = ok)));
    await user.click(screen.getByRole('button', { name: 'Add Harbor Network to Multiview' }));
    expect(screen.getByRole('button', { name: 'Finding a stream for Harbor Network' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Watch Ridge Network' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add Ridge Network to Multiview' })).toBeDisabled();
    await act(async () => found(4));
    expect(screen.getByRole('button', { name: 'Watch Ridge Network' })).toBeEnabled();
  });

  it.each(['Add Harbor Network to Multiview', 'Watch Harbor Network'])(
    '%s: a listing that is really a game before its start is refused by the shell, and the page says why (ez-035)',
    async (name) => {
      const { bridge, user, featured } = await setup();
      vi.mocked(bridge.watchChannel).mockRejectedValue(new Error('This game has not started yet.'));
      await user.click(screen.getByRole('button', { name }));
      expect(await screen.findByText('This game has not started yet.')).toBeInTheDocument();
      expect(onLive()).toBe(true);
      expect(featured()).toEqual([]);
      expect(screen.getByRole('button', { name })).toBeEnabled();
    },
  );

  it('the card is one stop: Enter on it watches', async () => {
    const { bridge, user } = await setup();
    const card = screen.getByRole('listitem', { name: 'Ridge Network' });
    act(() => card.focus());
    await user.keyboard('{Enter}');
    expect(bridge.watchChannel).toHaveBeenCalledExactlyOnceWith(URL, 'rn', 'tv', 'Ridge Network');
  });
});
