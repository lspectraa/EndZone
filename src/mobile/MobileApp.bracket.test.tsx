import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoNativeMedia } from '../bridge/mobileNative';
import { goBack } from '../lib/backStack';
import { mockBridge, slotsView, tile } from '../test/fixtures';
import { playoffSnapshot } from '../test/playoff';
import type { UiSnapshot } from '../types';
import { MobileApp } from './MobileApp';

// Fictional placeholder data only.
const GAME = 'Quarry Hill at Juniper Flats';

function hold(landscape: boolean) {
  const mq = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal('matchMedia', (q: string) => ({
    ...mq,
    matches: landscape && q.includes('orientation'),
  }));
}

async function setup(snap: UiSnapshot = playoffSnapshot()) {
  let push: (s: UiSnapshot) => void = () => undefined;
  const bridge = mockBridge(snap);
  const subscribe = bridge.subscribe.bind(bridge);
  bridge.subscribe = (cb) => {
    push = cb;
    return subscribe(cb);
  };
  const user = userEvent.setup();
  render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
  await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  await user.click(within(nav).getByRole('button', { name: /^Live/ }));
  const commands = () => vi.mocked(bridge.command).mock.calls.map(([c]) => c);
  return { bridge, user, commands, push: (s: UiSnapshot) => act(async () => push(s)) };
}

const sheet = () => screen.queryByRole('dialog', { name: 'College Football Playoff' });
const gamePage = (name = GAME) => screen.queryByRole('dialog', { name });
const entry = () => screen.queryByRole('region', { name: /^CFP bracket/ });
const openIt = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(within(entry()!).getByRole('button', { name: 'Open playoff bracket' }));
const games = () => within(sheet()!).getAllByRole('listitem');

beforeEach(() => {
  localStorage.clear();
  hold(false);
});
afterEach(() => vi.unstubAllGlobals());

describe('the playoff bracket on the phone (ez-090)', () => {
  it('opens from Live on the round that is on, one round at a time', async () => {
    const { user, commands } = await setup();
    expect(entry()).toHaveTextContent('Quarterfinals · 1 live');
    await openIt(user);
    expect(commands()).toContainEqual({ type: 'open_bracket' });
    expect(games()).toHaveLength(4);
    expect(games()[1]).toHaveTextContent('Winner goes to Semifinals, Orchard Bowl');
    await user.click(within(sheet()!).getByRole('button', { name: 'Semifinals' }));
    expect(games()).toHaveLength(2);
    expect(games()[0]).toHaveTextContent('Winner of NGT–CPM');
    goBack();
    await waitFor(() => expect(sheet()).toBeNull());
  });

  it('is the whole tree on its side, with abbreviations', async () => {
    hold(true);
    const { user } = await setup();
    await openIt(user);
    const rounds = within(sheet()!).getAllByRole('region');
    expect(rounds.map((r) => r.getAttribute('aria-label'))).toEqual([
      'First Round',
      'Quarterfinals',
      'Semifinals',
      'National Championship',
    ]);
    expect(games()).toHaveLength(11);
    expect(rounds[2]!.querySelector('.bk-name')).toHaveTextContent('NGT–CPM');
    expect(sheet()!.querySelector('.bk-lines path')).not.toBeNull();
  });

  it('opens from a playoff game’s page on that game’s round, and Back returns to the page', async () => {
    const snap = playoffSnapshot();
    const { user } = await setup(snap);
    await user.click(screen.getAllByRole('button', { name: /^Details for QHU–JFS/ })[0]!);
    await user.click(within(gamePage()!).getByRole('button', { name: 'Playoff bracket' }));
    expect(sheet()!.querySelectorAll('[data-from]')).toHaveLength(1);
    goBack();
    await waitFor(() => expect(sheet()).toBeNull());
    expect(gamePage()).toBeInTheDocument();
  });

  it('goes to a game’s page from a matchup, and Back returns to the bracket', async () => {
    const { user } = await setup();
    await openIt(user);
    await user.click(
      within(sheet()!).getByRole('button', { name: /^Quarterfinals: Northgate, Copper Mesa/ }),
    );
    const game = gamePage('Copper Mesa at Northgate')!;
    expect(within(game).getByRole('button', { name: /Add at game start/ })).toBeInTheDocument();
    expect(within(game).queryByRole('button', { name: 'Playoff bracket' })).toBeNull();
    goBack();
    await waitFor(() => expect(gamePage('Copper Mesa at Northgate')).toBeNull());
    expect(sheet()).toBeInTheDocument();
  });

  it('puts a live game on the multiview, and stays up when there is no stream', async () => {
    const snap = { ...playoffSnapshot(), slots: slotsView([100, 70, 12, 10], [0, 1, 2, 3]) };
    const { user, bridge, commands, push } = await setup(snap);
    vi.mocked(bridge.watchGame).mockRejectedValueOnce(new Error('No stream in your sources for this game'));
    await openIt(user);
    const watch = () => within(sheet()!).getByRole('button', { name: 'Watch: Juniper Flats, Quarry Hill' });
    await user.click(watch());
    await waitFor(() => expect(bridge.watchGame).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(sheet()).toBeInTheDocument();
    vi.mocked(bridge.watchGame).mockResolvedValueOnce(4);
    await user.click(watch());
    // Found, and up as soon as the board has its tile.
    expect(
      await within(sheet()!).findByRole('button', { name: 'Finding a stream: Juniper Flats, Quarry Hill' }),
    ).toBeDisabled();
    await push({
      ...snap,
      tiles: [...snap.tiles, tile(4, 'g6')],
      slots: slotsView([100, 70, 12, 10, 8], [0, 1, 2, 3]),
    });
    await waitFor(() => expect(sheet()).toBeNull());
    expect(commands()).toContainEqual({ type: 'feature', tile: 4 });
    expect(vi.mocked(bridge.watchGame).mock.calls.map(([id]) => id)).toEqual(['g6', 'g6']);
  });

  it('says Watching only for a game on one of the phone’s screens', async () => {
    const base = playoffSnapshot();
    const snap = {
      ...base,
      tiles: [...base.tiles, tile(4, 'g6')],
      slots: slotsView([100, 70, 12, 10, 8], [0, 1, 2, 3]),
    };
    const { user, commands, push } = await setup(snap);
    await openIt(user);
    const button = (word: string) =>
      within(sheet()!).queryByRole('button', { name: `${word}: Juniper Flats, Quarry Hill` });
    expect(button('Watching')).toBeNull();
    expect(button('Watch')).toBeEnabled();
    await push({ ...snap, slots: slotsView([100, 70, 12, 10, 8], [4, 1, 2, 3]) });
    await user.click(button('Watching')!);
    // It has a stream already, so it is the main one at once.
    expect(commands()).toContainEqual({ type: 'feature', tile: 4 });
    await waitFor(() => expect(sheet()).toBeNull());
  });

  it('says when the teams are not set', async () => {
    const { user } = await setup(playoffSnapshot('early'));
    await openIt(user);
    expect(sheet()).toHaveTextContent('The teams are not set yet.');
    expect(games()[0]).toHaveTextContent('Not scheduled yet');
  });

  it('has no section on Live while no bracket is on the boards', async () => {
    await setup(playoffSnapshot('demo', { brackets: [] }));
    expect(entry()).toBeNull();
  });
});
