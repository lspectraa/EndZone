import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../bridge';
import { mockBridge, snapshot } from '../test/fixtures';
import type { DisplayMode, Settings } from '../types';
import { SettingsPanel } from './SettingsPanel';

const deck: DisplayMode = {
  gameMode: { detected: true, signals: ['XDG_CURRENT_DESKTOP=gamescope', 'SteamGamepadUI=1'] },
  launchFullscreen: false,
  fullscreen: true,
};

function open(display: DisplayMode | null | undefined, settings: Settings = DEFAULT_SETTINGS) {
  const bridge = mockBridge(snapshot(), settings);
  const onChange = vi.fn();
  render(
    <SettingsPanel
      bridge={bridge}
      settings={settings}
      initialTab="tv"
      onChange={onChange}
      onClose={() => undefined}
      display={display}
    />,
  );
  return { bridge, onChange, user: userEvent.setup() };
}

const tabNames = () =>
  within(screen.getByRole('tablist', { name: 'Settings sections' }))
    .getAllByRole('tab')
    .map((t) => t.querySelector('b')?.textContent);

describe('Settings › Controller & TV', () => {
  it('is left out on the phone (no display info)', () => {
    render(
      <SettingsPanel
        bridge={mockBridge(snapshot(), DEFAULT_SETTINGS)}
        settings={DEFAULT_SETTINGS}
        onChange={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(tabNames()).not.toContain('Controller & TV');
  });

  it('is section 10 on the desktop and says when Game Mode was found', () => {
    open(deck);
    expect(tabNames()).toContain('Controller & TV');
    expect(screen.getByText('of 10')).toBeInTheDocument();
    expect(
      screen.getByText(/Steam Game Mode detected \(XDG_CURRENT_DESKTOP=gamescope, SteamGamepadUI=1\)/),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('radiogroup', { name: 'TV mode' })).getByRole('radio', { checked: true }),
    ).toHaveAccessibleName('Auto');
  });

  it('saves the TV switch, the text size and the tile cap', async () => {
    const { bridge, user } = open(null);
    expect(screen.getByText('Not in Steam Game Mode.')).toBeInTheDocument();
    await user.click(
      within(screen.getByRole('radiogroup', { name: 'TV mode' })).getByRole('radio', { name: 'On' }),
    );
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ tvMode: 'on' });
    await user.click(
      within(screen.getByRole('radiogroup', { name: 'Text size' })).getByRole('radio', { name: 'Larger' }),
    );
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ textSize: 'larger' });
    const caps = screen.getByRole('radiogroup', { name: 'Tiles that play in TV mode' });
    expect(
      within(caps)
        .getAllByRole('radio')
        .map((r) => r.textContent?.slice(0, 1)),
    ).toEqual(['1', '4', '6', '8']);
    expect(within(caps).getByRole('radio', { checked: true })).toHaveAccessibleName('4');
    await user.click(within(caps).getByRole('radio', { name: '6' }));
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ tvTileCap: 6 });
  });
});
