import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NoNativeMedia } from '../bridge/mobileNative';
import { goBack } from '../lib/backStack';
import { playedDetail } from '../test/details';
import { daySummary, game, mockBridge, moment, slotsView, snapshot } from '../test/fixtures';
import type { UiSnapshot } from '../types';
import { MobileApp } from './MobileApp';

// Fictional placeholder data only.
function slate(over: Partial<UiSnapshot> = {}): UiSnapshot {
  const base = snapshot();
  const off = game('g9', {
    away: { id: 'qhu', abbr: 'QHU', name: 'Quarry Hill', color: '#9ac04a', rank: null },
    home: { id: 'jfs', abbr: 'JFS', name: 'Juniper Falls', color: '#b45ad0', rank: null },
  });
  return {
    ...base,
    games: [...base.games, off],
    slots: slotsView([100, 70, 12, 10], [0, 1, 2, 3]),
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
  render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
  await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  const go = (name: string) => user.click(within(nav).getByRole('button', { name: new RegExp(`^${name}`) }));
  const commands = () => vi.mocked(bridge.command).mock.calls.map(([c]) => c);
  return { bridge, user, go, commands };
}

const sheet = () => screen.queryByRole('dialog', { name: 'Moments' });

beforeEach(() => localStorage.clear());

describe('the Moments timeline on the phone (ez-056)', () => {
  it('has the newest two on Live, and Catch me up opens all of them', async () => {
    const { user, go } = await setup();
    await go('Live');
    const missed = await screen.findByRole('region', { name: /^What you missed/ });
    expect(
      within(missed)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([expect.stringContaining('QHU–JFS'), expect.stringContaining('ERU–LKS')]);
    await user.click(within(missed).getByRole('button', { name: 'Catch me up' }));
    expect(within(sheet()!).getAllByRole('listitem')).toHaveLength(3);
  });

  it('goes to a game’s scoring from a row, and Back returns to the list', async () => {
    const { user, go } = await setup();
    await go('Live');
    const missed = await screen.findByRole('region', { name: /^What you missed/ });
    await user.click(within(missed).getByRole('button', { name: 'Catch me up' }));
    await user.click(within(sheet()!).getByRole('button', { name: 'Scoring plays: QHU–JFS' }));
    const page = await screen.findByRole('dialog', { name: 'Quarry Hill at Juniper Falls' });
    expect(await within(page).findByRole('tab', { name: 'SCORING' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    goBack();
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Quarry Hill at Juniper Falls' })).toBeNull(),
    );
    expect(sheet()).toBeInTheDocument();
    goBack();
    await waitFor(() => expect(sheet()).toBeNull());
  });

  it('opens from the multiview’s Controls and makes a game on screen the program', async () => {
    const { user, go, commands, bridge } = await setup();
    await go('Multiview');
    await user.click(await screen.findByRole('button', { name: /Controls/i }));
    const controls = screen.getByRole('dialog', { name: 'Controls' });
    const card = controls.querySelector<HTMLElement>('[data-card="moments"]')!;
    expect(card).toHaveTextContent('3 moments');
    await user.click(within(card).getByRole('button', { name: 'Catch me up' }));
    await user.click(within(sheet()!).getByRole('button', { name: 'Show this game: ERU–LKS' }));
    await waitFor(() => expect(commands()).toContainEqual({ type: 'feature', tile: 1 }));
    expect(sheet()).toBeNull();
    expect(bridge.watchGame).not.toHaveBeenCalled();
  });

  it('looks for the stream of a game that has no screen', async () => {
    const { user, go, bridge } = await setup();
    let found: (tile: number) => void = () => undefined;
    vi.mocked(bridge.watchGame).mockReturnValueOnce(new Promise((ok) => (found = ok)));
    await go('Live');
    const missed = await screen.findByRole('region', { name: /^What you missed/ });
    await user.click(within(missed).getByRole('button', { name: 'Catch me up' }));
    await user.click(within(sheet()!).getByRole('button', { name: 'Show this game: QHU–JFS' }));
    expect(vi.mocked(bridge.watchGame).mock.calls[0]![0]).toBe('g9');
    expect(await within(sheet()!).findByRole('button', { name: 'Finding a stream: QHU–JFS' })).toBeDisabled();
    found(4);
  });

  it('has the day’s summary on Live, in the sheet and on the empty multiview (ez-065)', async () => {
    const over = { tiles: [], slots: slotsView([], []), daySummary: daySummary() };
    const { user, go } = await setup(slate(over));
    await go('Live');
    const section = await screen.findByRole('region', { name: /^Day summary/ });
    expect(section).toHaveTextContent('12 finals');
    expect(within(section).getByRole('region', { name: 'Biggest swings' })).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: 'Catch me up' }));
    const block = within(sheet()!).getByRole('region', { name: /^Day summary/ });
    expect(within(block).getAllByRole('button', { name: /^Scoring plays/ })).toHaveLength(2);
    goBack();
    await waitFor(() => expect(sheet()).toBeNull());
    await go('Multiview');
    await user.click(await screen.findByRole('button', { name: 'Day summary' }));
    expect(sheet()).toBeInTheDocument();
  });

  it('has nothing on Live before the first moment', async () => {
    const { go } = await setup(slate({ moments: undefined }));
    await go('Live');
    await screen.findByRole('region', { name: 'Clips' }).catch(() => undefined);
    expect(screen.queryByRole('region', { name: /^What you missed/ })).toBeNull();
  });
});
