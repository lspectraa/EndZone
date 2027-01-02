import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { mockBridge } from './test/fixtures';
import { playoffSnapshot } from './test/playoff';
import type { Bridge } from './bridge/types';
import type { DataStatus, UiSnapshot } from './types';

// Fictional placeholder data only.
const GAME = 'Quarry Hill at Juniper Flats';

async function setup(snap: UiSnapshot = playoffSnapshot()) {
  let push: (s: UiSnapshot) => void = () => undefined;
  const bridge: Bridge = mockBridge(snap);
  const subscribe = bridge.subscribe.bind(bridge);
  bridge.subscribe = (cb) => {
    push = cb;
    return subscribe(cb);
  };
  const user = userEvent.setup();
  render(<App bridge={bridge} />);
  await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
  const nav = screen.getByRole('navigation', { name: 'Screens' });
  await user.click(within(nav).getByRole('button', { name: 'Live' }));
  const commands = () => vi.mocked(bridge.command).mock.calls.map(([c]) => c);
  return { bridge, user, commands, push: (s: UiSnapshot) => act(async () => push(s)) };
}

const page = () => screen.queryByRole('dialog', { name: 'College Football Playoff' });
const gamePage = (name = GAME) => screen.queryByRole('dialog', { name });
const entry = () => screen.queryByRole('button', { name: /^CFP bracket/ });

beforeEach(() => {
  localStorage.removeItem('endzone.rail');
  localStorage.removeItem('endzone.live.collapsed');
});

describe('the playoff bracket on the desktop (ez-090)', () => {
  it('opens from Live, asks the core for its structure, and Esc closes it', async () => {
    const { user, commands } = await setup();
    expect(entry()).toHaveTextContent('CFP bracket Quarterfinals · 1 live');
    await user.click(entry()!);
    expect(page()).toBeInTheDocument();
    expect(commands()).toEqual([{ type: 'open_bracket' }]);
    await user.keyboard('{Escape}');
    expect(page()).toBeNull();
  });

  it('opens from a playoff game’s page, marks that game, and Back returns to the page', async () => {
    const { user } = await setup();
    await user.click(screen.getAllByRole('button', { name: `Open ${GAME}` })[0]!);
    await user.click(within(gamePage()!).getByRole('button', { name: 'Playoff bracket' }));
    expect(page()!.querySelectorAll('[data-from]')).toHaveLength(1);
    await user.click(within(page()!).getByRole('button', { name: 'Back' }));
    expect(page()).toBeNull();
    expect(gamePage()).toBeInTheDocument();
  });

  it('is not on the page of a game outside the postseason', async () => {
    const { user } = await setup();
    await user.click(screen.getAllByRole('button', { name: 'Open Coldwater Tech at Ironwood State' })[0]!);
    const sheet = gamePage('Coldwater Tech at Ironwood State')!;
    expect(within(sheet).queryByRole('button', { name: 'Playoff bracket' })).toBeNull();
  });

  it('opens a game’s page from a matchup, and that page comes back to the bracket', async () => {
    const { user } = await setup();
    await user.click(entry()!);
    await user.click(within(page()!).getByRole('button', { name: /^Quarterfinals: Northgate, Copper Mesa/ }));
    const sheet = gamePage('Copper Mesa at Northgate')!;
    // A game that has not started can be added when it does. There is no second way into the bracket.
    expect(within(sheet).getByRole('button', { name: /Add at game start/ })).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: 'Playoff bracket' })).toBeNull();
    await user.click(within(sheet).getByRole('button', { name: 'Back to bracket' }));
    expect(gamePage('Copper Mesa at Northgate')).toBeNull();
    expect(page()).toBeInTheDocument();
  });

  it('puts a live game on the multiview and closes, and stays up when there is no stream', async () => {
    const { user, bridge, commands } = await setup();
    vi.mocked(bridge.watchGame).mockRejectedValueOnce(new Error('No stream in your sources for this game'));
    await user.click(entry()!);
    const watch = () => within(page()!).getByRole('button', { name: 'Watch: Juniper Flats, Quarry Hill' });
    await user.click(watch());
    await waitFor(() => expect(bridge.watchGame).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(page()).toBeInTheDocument();

    vi.mocked(bridge.watchGame).mockResolvedValueOnce(4);
    await user.click(watch());
    await waitFor(() => expect(page()).toBeNull());
    expect(commands()).toContainEqual({ type: 'feature', tile: 4 });
  });

  it('leaves the multiview’s keys alone while it is open', async () => {
    const { user, commands } = await setup();
    await user.click(entry()!);
    await user.keyboard('2');
    expect(commands()).toEqual([{ type: 'open_bracket' }]);
  });

  it('follows the board: a new score, then no bracket once its games are gone', async () => {
    const snap = playoffSnapshot();
    const { user, push } = await setup(snap);
    await user.click(entry()!);
    const scores = () => [...page()!.querySelectorAll('.bk-m[data-phase="live"] .bk-score')];
    expect(scores().map((s) => s.textContent)).toEqual(['14', '23']);
    const json = JSON.stringify(snap.brackets).replace('"score":14', '"score":21');
    await push({ ...snap, brackets: JSON.parse(json) as UiSnapshot['brackets'] });
    expect(scores().map((s) => s.textContent)).toEqual(['21', '23']);
    await push({ ...snap, brackets: [] });
    expect(screen.getByRole('dialog', { name: 'Playoff bracket' })).toHaveTextContent(
      'No playoff bracket right now.',
    );
  });

  it('says that its scores may be old while the data feed has trouble', async () => {
    const dataStatus: DataStatus = {
      kind: 'offline',
      severity: 'warning',
      title: 'Offline',
      message: 'Scores are from 3 minutes ago.',
      retryInMs: null,
      dataAgeMs: 180_000,
      actions: [],
    };
    const { user } = await setup(playoffSnapshot('demo', { dataStatus }));
    await user.click(entry()!);
    expect(page()).toHaveTextContent('Offline. Scores are from 3 minutes ago.');
  });

  it('has no button on Live while no bracket is on the boards', async () => {
    await setup(playoffSnapshot('demo', { brackets: [] }));
    expect(entry()).toBeNull();
  });
});
