import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoNativeMedia } from '../bridge/mobileNative';
import { goBack } from '../lib/backStack';
import { mockBridge, slotsView, tile } from '../test/fixtures';
import { playoffs, playoffsSnapshot, SERIES_GAME } from '../test/playoffs';
import type { UiSnapshot } from '../types';
import { MobileApp } from './MobileApp';

// Fictional placeholder data only.
const GAME = 'Foxglove Grove at Quarry Grove';

function hold(landscape: boolean) {
  const mq = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal('matchMedia', (q: string) => ({
    ...mq,
    matches: landscape && q.includes('orientation'),
  }));
}

async function setup(snap: UiSnapshot = playoffsSnapshot()) {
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

const sheet = (name: string) => screen.queryByRole('dialog', { name });
const openIt = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: 'Playoff brackets' }));
const chips = (on: HTMLElement, label: string) => within(within(on).getByRole('region', { name: label }));
const games = (on: HTMLElement) => within(on).getAllByRole('listitem');

beforeEach(() => {
  localStorage.clear();
  hold(false);
});
afterEach(() => vi.unstubAllGlobals());

describe('the Brackets button on the phone (ez-091)', () => {
  it('is first on the rail, and reads a league when it is opened', async () => {
    const { user, commands, push } = await setup();
    const rail = screen.getByRole('region', { name: 'Filters for this page' });
    expect(within(rail).getAllByRole('button')[0]).toHaveAccessibleName('Playoff brackets');
    const open = { type: 'open_bracket', sport: 'pro_football' };
    expect(commands()).not.toContainEqual(open);
    await openIt(user);
    expect(commands()).toContainEqual(open);
    expect(sheet('NFL bracket')).toHaveTextContent('Reading the bracket…');
    await push(playoffsSnapshot([playoffs('pro_football')]));
    expect(sheet('NFL Playoffs')).toHaveTextContent('Projected From the standings of');
    goBack();
    await waitFor(() => expect(sheet('NFL Playoffs')).toBeNull());
  });

  it('has a league’s rounds one at a time, by conference', async () => {
    const { user } = await setup(playoffsSnapshot([playoffs('pro_football'), playoffs('basketball')]));
    await openIt(user);
    await user.click(chips(sheet('NFL Playoffs')!, 'League').getByRole('button', { name: 'NBA' }));
    const nba = sheet('NBA Playoffs')!;
    expect(chips(nba, 'Round').getByRole('button', { name: 'First Round' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(nba).toHaveTextContent('Best of 7');
    expect(games(within(nba).getByRole('region', { name: 'East' }))).toHaveLength(4);
    await user.click(chips(nba, 'Round').getByRole('button', { name: 'Play-In' }));
    expect(games(within(nba).getByRole('region', { name: 'West' }))).toHaveLength(3);
    // Another league starts with its own round.
    await user.click(chips(nba, 'League').getByRole('button', { name: 'NFL' }));
    const first = chips(sheet('NFL Playoffs')!, 'Round').getByRole('button', { name: 'Wild Card' });
    expect(first).toHaveAttribute('aria-pressed', 'true');
  });

  it('is the whole tree on its side, and a region of a large one', async () => {
    hold(true);
    const { user } = await setup(
      playoffsSnapshot([playoffs('pro_football'), playoffs('college_basketball')]),
    );
    await openIt(user);
    expect(games(sheet('NFL Playoffs')!)).toHaveLength(13);
    await user.click(chips(sheet('NFL Playoffs')!, 'League').getByRole('button', { name: "NCAA Men's BB" }));
    const field = sheet("NCAA Men's Tournament")!;
    expect(games(within(field).getByRole('region', { name: 'First Round' }))).toHaveLength(8);
    await user.click(chips(field, 'Part of the bracket').getByRole('button', { name: 'Final Four' }));
    expect(games(field)).toHaveLength(7);
  });

  it('goes to a game’s page from a series, and Back returns to the bracket', async () => {
    const { user } = await setup(playoffsSnapshot([playoffs('basketball')]));
    await openIt(user);
    await user.click(chips(sheet('NFL bracket')!, 'League').getByRole('button', { name: 'NBA' }));
    await user.click(
      within(sheet('NBA Playoffs')!).getByRole('button', { name: /^First Round, East: Quarry Grove 1/ }),
    );
    expect(sheet(GAME)).toBeInTheDocument();
    goBack();
    await waitFor(() => expect(sheet(GAME)).toBeNull());
    expect(sheet('NBA Playoffs')).toBeInTheDocument();
  });

  it('puts the live game of a series on the multiview', async () => {
    const snap = {
      ...playoffsSnapshot([playoffs('basketball')]),
      slots: slotsView([100, 70, 12, 10], [0, 1, 2, 3]),
    };
    const { user, bridge, commands, push } = await setup(snap);
    vi.mocked(bridge.watchGame).mockResolvedValueOnce(4);
    await openIt(user);
    await user.click(chips(sheet('NFL bracket')!, 'League').getByRole('button', { name: 'NBA' }));
    await user.click(
      within(sheet('NBA Playoffs')!).getByRole('button', { name: 'Watch: Quarry Grove, Foxglove Grove' }),
    );
    await waitFor(() => expect(bridge.watchGame).toHaveBeenCalledTimes(1));
    await push({
      ...snap,
      tiles: [...snap.tiles, tile(4, SERIES_GAME.id)],
      slots: slotsView([100, 70, 12, 10, 8], [0, 1, 2, 3]),
    });
    await waitFor(() => expect(sheet('NBA Playoffs')).toBeNull());
    expect(commands()).toContainEqual({ type: 'feature', tile: 4 });
  });

  it('reads it again with Try again', async () => {
    const { user, commands } = await setup(playoffsSnapshot([playoffs('pro_football', 'failed')]));
    await openIt(user);
    await user.click(within(sheet('NFL bracket')!).getByRole('button', { name: 'Try again' }));
    const reads = commands().filter((c) => c.type === 'open_bracket');
    expect(reads).toEqual([
      { type: 'open_bracket', sport: 'pro_football' },
      { type: 'open_bracket', sport: 'pro_football' },
    ]);
  });
});
