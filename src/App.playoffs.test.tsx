import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Bridge } from './bridge/types';
import { mockBridge } from './test/fixtures';
import { playoffSnapshot } from './test/playoff';
import { playoffs, playoffsSnapshot, SERIES_GAME } from './test/playoffs';
import type { UiSnapshot } from './types';

// Fictional placeholder data only.
const GAME = 'Foxglove Grove at Quarry Grove';

async function setup(snap: UiSnapshot = playoffsSnapshot()) {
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

const page = (name: string) => screen.queryByRole('dialog', { name });
const button = () => screen.getByRole('button', { name: 'Playoff brackets' });
const league = (on: HTMLElement, name: string) =>
  within(within(on).getByRole('group', { name: 'League' })).getByRole('button', { name });

// The filters are kept too.
beforeEach(() => localStorage.clear());

describe('the Brackets button on the desktop (ez-091)', () => {
  it('reads a league when it is opened, and not before', async () => {
    const { user, commands, push } = await setup();
    expect(commands()).toEqual([]);
    await user.click(button());
    expect(commands()).toEqual([{ type: 'open_bracket', sport: 'pro_football' }]);
    expect(page('NFL bracket')).toHaveTextContent('Reading the bracket…');
    await push(playoffsSnapshot([playoffs('pro_football')]));
    const nfl = page('NFL Playoffs')!;
    expect(nfl).toHaveTextContent(/ProjectedFrom the standings of |Projected From the standings of /);
    expect(within(nfl).getByRole('region', { name: 'Wild Card' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(page('NFL Playoffs')).toBeNull();
  });

  it('opens the league Live is filtered to', async () => {
    const { user, commands } = await setup();
    await user.click(
      within(screen.getByRole('group', { name: 'Sport' })).getByRole('button', { name: /^NBA/ }),
    );
    await user.click(button());
    expect(commands()).toEqual([{ type: 'open_bracket', sport: 'basketball' }]);
    expect(league(page('NBA bracket')!, 'NBA')).toHaveAttribute('aria-pressed', 'true');
  });

  it('goes from one league to another', async () => {
    const snap = playoffsSnapshot([playoffs('pro_football'), playoffs('hockey')]);
    const { user, commands } = await setup(snap);
    await user.click(button());
    await user.click(league(page('NFL Playoffs')!, 'NHL'));
    expect(page('NFL Playoffs')).toBeNull();
    expect(page('Stanley Cup Playoffs')).toBeInTheDocument();
    expect(commands()).toEqual([
      { type: 'open_bracket', sport: 'pro_football' },
      { type: 'open_bracket', sport: 'hockey' },
    ]);
  });

  it('opens a game’s page from a series, and that page comes back to the bracket', async () => {
    const { user } = await setup(playoffsSnapshot([playoffs('pro_football'), playoffs('basketball')]));
    await user.click(button());
    await user.click(league(page('NFL Playoffs')!, 'NBA'));
    await user.click(
      within(page('NBA Playoffs')!).getByRole('button', { name: /^First Round, East: Quarry Grove 1/ }),
    );
    await user.click(within(page(GAME)!).getByRole('button', { name: 'Back to bracket' }));
    expect(page(GAME)).toBeNull();
    expect(page('NBA Playoffs')).toBeInTheDocument();
  });

  it('puts the live game of a series on the multiview and closes', async () => {
    const { user, bridge, commands } = await setup(playoffsSnapshot([playoffs('basketball')]));
    vi.mocked(bridge.watchGame).mockResolvedValueOnce(4);
    await user.click(button());
    await user.click(league(page('NFL bracket')!, 'NBA'));
    await user.click(
      within(page('NBA Playoffs')!).getByRole('button', { name: 'Watch: Quarry Grove, Foxglove Grove' }),
    );
    await waitFor(() => expect(page('NBA Playoffs')).toBeNull());
    expect(vi.mocked(bridge.watchGame).mock.calls.map(([id]) => id)).toEqual([SERIES_GAME.id]);
    expect(commands()).toContainEqual({ type: 'feature', tile: 4 });
  });

  it('reads it again with Try again', async () => {
    const { user, commands } = await setup(playoffsSnapshot([playoffs('pro_football', 'failed')]));
    await user.click(button());
    await user.click(within(page('NFL bracket')!).getByRole('button', { name: 'Try again' }));
    const open = { type: 'open_bracket', sport: 'pro_football' };
    expect(commands()).toEqual([open, open]);
  });

  it('leaves the multiview’s keys alone while it is open', async () => {
    const { user, commands } = await setup();
    await user.click(button());
    await user.keyboard('2');
    expect(commands()).toHaveLength(1);
  });

  it('opens the bracket that is on the boards first, and that has its own button as before', async () => {
    const { user } = await setup(playoffSnapshot());
    await user.click(button());
    const cfp = page('College Football Playoff')!;
    expect(cfp).toHaveTextContent('Quarterfinals · 1 live');
    expect(cfp).not.toHaveTextContent('Projected');
    expect(league(cfp, 'NCAA Football')).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: /^CFP bracket/ }));
    expect(within(page('College Football Playoff')!).queryByRole('group', { name: 'League' })).toBeNull();
  });
});
