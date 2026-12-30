import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { playedDetail } from './test/details';
import { daySummary, game, mockBridge, moment, snapshot, tile } from './test/fixtures';
import type { UiSnapshot } from './types';

/** Moments of two games: the program's, and one that has no tile. */
function slate(over: Partial<UiSnapshot> = {}): UiSnapshot {
  const base = snapshot();
  const off = game('g9', {
    away: { id: 'qhu', abbr: 'QHU', name: 'Quarry Hill', color: '#9ac04a', rank: null },
    home: { id: 'jfs', abbr: 'JFS', name: 'Juniper Falls', color: '#b45ad0', rank: null },
  });
  return {
    ...base,
    games: [...base.games, off],
    moments: [
      moment(1),
      moment(2, { gameId: 'g2', matchup: 'ERU–LKS' }),
      moment(3, { gameId: 'g9', matchup: 'QHU–JFS' }),
    ],
    ...over,
  };
}

async function setup(snap = slate()) {
  const bridge = mockBridge(snap);
  vi.mocked(bridge.gameDetail!).mockResolvedValue(playedDetail());
  const user = userEvent.setup();
  render(<App bridge={bridge} />);
  await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
  const commands = () => vi.mocked(bridge.command).mock.calls.map(([c]) => c);
  return { bridge, user, commands };
}

const list = () => screen.queryByRole('dialog', { name: 'Moments' });
const rail = () => screen.getByRole('region', { name: /^Moments/ });
const on = () =>
  within(screen.getByRole('navigation', { name: 'Screens' })).getByRole('button', { current: 'page' })
    .textContent;

beforeEach(() => {
  localStorage.removeItem('endzone.rail');
  localStorage.removeItem('endzone.live.collapsed');
});

describe('the Moments timeline on the desktop (ez-056)', () => {
  it('opens from the side panel, goes to the scoring plays, and Esc comes back to the list', async () => {
    const { user, bridge } = await setup();
    await user.click(within(rail()).getByRole('button', { name: 'All moments' }));
    await user.click(within(list()!).getByRole('button', { name: 'Scoring plays: QHU–JFS' }));
    const page = await screen.findByRole('dialog', { name: 'Quarry Hill at Juniper Falls' });
    expect(bridge.gameDetail).toHaveBeenCalledWith('g9');
    expect(await within(page).findByRole('region', { name: 'Scoring plays' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Quarry Hill at Juniper Falls' })).toBeNull();
    expect(list()).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(list()).toBeNull();
    expect(on()).toMatch(/Multiview/);
  });

  it('makes a game that has a tile the main one, and closes', async () => {
    const { user, commands, bridge } = await setup();
    await user.click(within(rail()).getByRole('button', { name: 'All moments' }));
    await user.click(within(list()!).getByRole('button', { name: 'Show this game: ERU–LKS' }));
    await waitFor(() => expect(list()).toBeNull());
    expect(commands()).toContainEqual({ type: 'feature', tile: 1 });
    expect(bridge.watchGame).not.toHaveBeenCalled();
  });

  it('finds a stream for one that has none, and stays up when there is none', async () => {
    const { user, bridge, commands } = await setup();
    vi.mocked(bridge.watchGame).mockRejectedValueOnce(new Error('No stream in your sources for this game'));
    await user.click(within(rail()).getByRole('button', { name: 'All moments' }));
    const show = () => within(list()!).getByRole('button', { name: 'Show this game: QHU–JFS' });
    await user.click(show());
    await waitFor(() => expect(bridge.watchGame).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(list()).toBeInTheDocument();
    expect(commands()).not.toContainEqual(expect.objectContaining({ type: 'feature' }));

    vi.mocked(bridge.watchGame).mockResolvedValueOnce(4);
    await user.click(show());
    await waitFor(() => expect(list()).toBeNull());
    expect(commands()).toContainEqual({ type: 'feature', tile: 4 });
  });

  it('leaves the multiview’s keys alone while it is open', async () => {
    const { user, commands } = await setup();
    await user.click(within(rail()).getByRole('button', { name: 'All moments' }));
    await user.keyboard('2');
    expect(commands()).toEqual([]);
  });

  it('is behind Catch me up on Live, and a tab of the page’s bar leaves both', async () => {
    const { user } = await setup();
    const nav = screen.getByRole('navigation', { name: 'Screens' });
    await user.click(within(nav).getByRole('button', { name: 'Live' }));
    await user.click(screen.getByRole('button', { name: 'Catch me up' }));
    await user.click(within(list()!).getByRole('button', { name: 'Scoring plays: CWT–IWS' }));
    const page = await screen.findByRole('dialog', { name: 'Coldwater Tech at Ironwood State' });
    await user.click(
      within(within(page).getByRole('navigation', { name: 'Screens' })).getByRole('button', { name: 'Live' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(on()).toBe('Live');
  });

  it('has the day’s summary behind the empty multiview and on Live (ez-065)', async () => {
    const { user } = await setup(slate({ tiles: [], daySummary: daySummary() }));
    expect(within(rail()).getByRole('button', { name: 'Day summary and all moments' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Day summary' }));
    expect(within(list()!).getByRole('region', { name: /^Day summary/ })).toHaveTextContent('Upsets');
    await user.keyboard('{Escape}');
    const nav = screen.getByRole('navigation', { name: 'Screens' });
    await user.click(within(nav).getByRole('button', { name: 'Live' }));
    expect(screen.getByRole('region', { name: 'Day summary' })).toBeInTheDocument();
  });

  it('is empty, not gone, before the first moment', async () => {
    await setup(slate({ moments: undefined, tiles: [tile(0, 'g1', { featured: true })] }));
    expect(rail()).toHaveTextContent('none yet');
  });
});
