import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../bridge/types';
import { MAX_TEAM_MULTIPLIERS, type TeamMultiplier } from '../../lib/multipliers';
import { mockBridge, snapshot } from '../../test/fixtures';
import type { Settings } from '../../types';
import { SettingsPanel, SettingsSection } from '../SettingsPanel';

const LAKE: TeamMultiplier = { id: 'lks', name: 'Lakeshire', abbr: 'LKS', sport: 'hockey', multiplier: 1.5 };

function open(patch: Partial<Settings> = {}, { phone = false } = {}) {
  const snap = snapshot();
  const first = { ...DEFAULT_SETTINGS, ...patch };
  const bridge = mockBridge(snap, first);
  let now = first;
  const save = vi.fn(async (p: Partial<Settings>) => (now = { ...now, ...p }));
  bridge.saveSettings = save;
  function Host() {
    const [settings, setSettings] = useState(first);
    const shared = { bridge, settings, games: snap.games, onChange: setSettings };
    return phone ? (
      <SettingsSection section="mult" onSection={vi.fn()} {...shared} />
    ) : (
      <SettingsPanel initialTab="mult" onClose={vi.fn()} {...shared} />
    );
  }
  render(<Host />);
  return { save, user: userEvent.setup(), games: snap.games };
}

const slider = (name: string) => screen.getByRole('slider', { name: `${name} multiplier` });

describe('Settings › Multipliers (ez-085)', () => {
  it('comes after Director, with every sport at 1x and no teams', () => {
    open();
    const names = screen.getAllByRole('tab').map((t) => t.querySelector('b')?.textContent);
    expect(names[names.indexOf('Director') + 1]).toBe('Multipliers');
    expect(screen.getByRole('tab', { name: 'Multipliers' })).toHaveTextContent('05');
    expect(screen.getByRole('tab', { name: 'Multipliers' })).toHaveTextContent('all 1×');
    const sliders = screen.getAllByRole('slider');
    expect(sliders).toHaveLength(8);
    for (const s of sliders) expect(s).toHaveAttribute('aria-valuetext', '1×');
    expect(screen.getByText(/No team has its own number yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset to defaults' })).toBeDisabled();
  });

  it('a sport steps with its buttons and its keys, and stops at 0x and 3x', async () => {
    const { save, user } = open();
    await user.click(screen.getByRole('button', { name: 'Raise NHL' }));
    expect(save).toHaveBeenLastCalledWith({ sportMultipliers: { hockey: 1.25 } });
    expect(slider('NHL')).toHaveAttribute('aria-valuenow', '1.25');
    slider('NHL').focus();
    await user.keyboard('{End}');
    expect(save).toHaveBeenLastCalledWith({ sportMultipliers: { hockey: 3 } });
    expect(screen.getByRole('button', { name: 'Raise NHL' })).toBeDisabled();
    const calls = save.mock.calls.length;
    await user.keyboard('{ArrowRight}');
    expect(save).toHaveBeenCalledTimes(calls);
    await user.keyboard('{Home}');
    expect(slider('NHL')).toHaveAttribute('aria-valuetext', '0×');
    expect(screen.getByRole('button', { name: 'Lower NHL' })).toBeDisabled();
    // Back at 1x there is nothing to save for the sport.
    await user.keyboard('{PageUp}');
    expect(save).toHaveBeenLastCalledWith({ sportMultipliers: {} });
  });

  it('a click on the track sets the nearest quarter', () => {
    const { save } = open();
    const track = slider('NFL');
    track.getBoundingClientRect = () => ({ left: 100, width: 300 }) as DOMRect;
    fireEvent.click(track, { clientX: 262 });
    expect(save).toHaveBeenLastCalledWith({ sportMultipliers: { pro_football: 1.5 } });
  });

  it('two quick presses are two steps, whatever the save takes', async () => {
    const { save } = open();
    const done: (() => void)[] = [];
    let now = DEFAULT_SETTINGS;
    save.mockImplementation(
      (p) => new Promise((resolve) => done.push(() => resolve((now = { ...now, ...p })))),
    );
    const raise = screen.getByRole('button', { name: 'Raise MLB' });
    fireEvent.click(raise);
    fireEvent.click(raise);
    expect(save.mock.calls.map(([p]) => p.sportMultipliers)).toEqual([{ baseball: 1.25 }, { baseball: 1.5 }]);
    // The first answer does not take the second step back.
    await act(async () => done[0]?.());
    expect(slider('MLB')).toHaveAttribute('aria-valuenow', '1.5');
    await act(async () => done[1]?.());
    expect(slider('MLB')).toHaveAttribute('aria-valuenow', '1.5');
  });

  it('a save that fails puts the number back and says so', async () => {
    const { save, user } = open({ sportMultipliers: { hockey: 2 } });
    save.mockRejectedValueOnce(new Error('disk full'));
    await user.click(screen.getByRole('button', { name: 'Raise NHL' }));
    expect(screen.getByRole('alert')).toHaveTextContent('disk full');
    await waitFor(() => expect(slider('NHL')).toHaveAttribute('aria-valuenow', '2'));
  });

  it('adds a team from the list at 1x, changes it and removes it', async () => {
    const { save, user, games } = open();
    const home = games[0]!.home;
    const pick = screen.getByRole('button', { name: new RegExp(`, ${home.name}$`) });
    expect(pick).toHaveAttribute('aria-pressed', 'false');
    await user.click(pick);
    expect(pick).toHaveAttribute('aria-pressed', 'true');
    expect(save.mock.lastCall?.[0].teamMultipliers).toMatchObject([{ id: home.id, multiplier: 1 }]);
    expect(slider(home.name)).toHaveAttribute('aria-valuetext', '1×');
    await user.click(screen.getByRole('button', { name: `Raise ${home.name}` }));
    expect(save.mock.lastCall?.[0].teamMultipliers).toMatchObject([{ id: home.id, multiplier: 1.25 }]);
    await user.click(screen.getByRole('button', { name: `Remove ${home.name}` }));
    expect(save).toHaveBeenLastCalledWith({ teamMultipliers: [] });
    expect(screen.queryByRole('slider', { name: `${home.name} multiplier` })).toBeNull();
  });

  it('finds a team by name', async () => {
    const { user, games } = open();
    await user.type(screen.getByRole('searchbox', { name: 'Find a team' }), games[0]!.home.name);
    const shown = screen.getAllByRole('button', { pressed: false }).map((b) => b.textContent);
    expect(shown.some((t) => t?.includes(games[0]!.home.name))).toBe(true);
    expect(shown.some((t) => t?.includes(games[0]!.away.name))).toBe(false);
  });

  it('stops at the most teams it can keep', async () => {
    const full = Array.from({ length: MAX_TEAM_MULTIPLIERS }, (_, i) => ({
      ...LAKE,
      id: `t${i}`,
      name: `Team ${i}`,
    }));
    const { save, user, games } = open({ teamMultipliers: full });
    await user.click(screen.getByRole('button', { name: new RegExp(`, ${games[0]!.home.name}$`) }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(`You can set up to ${MAX_TEAM_MULTIPLIERS} teams`);
  });

  it('resets everything at once, and one press takes that back', async () => {
    const set = { sportMultipliers: { hockey: 0, mma: 2.5 }, teamMultipliers: [LAKE] };
    const { save, user } = open(set);
    expect(screen.getByRole('tab', { name: 'Multipliers' })).toHaveTextContent('3 set');
    expect(slider('Lakeshire')).toHaveAttribute('aria-valuetext', '1.5×');
    await user.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    expect(save).toHaveBeenLastCalledWith({ sportMultipliers: {}, teamMultipliers: [] });
    expect(slider('NHL')).toHaveAttribute('aria-valuetext', '1×');
    expect(screen.getByText(/Every sport is back to 1×/)).toHaveAttribute('role', 'status');
    await user.click(screen.getByRole('button', { name: 'Undo reset' }));
    expect(save).toHaveBeenLastCalledWith(set);
    expect(slider('Lakeshire')).toHaveAttribute('aria-valuetext', '1.5×');
    expect(screen.getByRole('button', { name: 'Reset to defaults' })).toBeEnabled();
  });

  it('is the same on the phone’s page', async () => {
    const { save, user } = open({ teamMultipliers: [LAKE] }, { phone: true });
    expect(screen.getAllByRole('slider')).toHaveLength(9);
    await user.click(screen.getByRole('button', { name: 'Lower Lakeshire' }));
    expect(save).toHaveBeenLastCalledWith({ teamMultipliers: [{ ...LAKE, multiplier: 1.25 }] });
    const row = slider('Lakeshire').closest('li') as HTMLElement;
    expect(within(row).getByText('NHL')).toBeInTheDocument();
  });
});
