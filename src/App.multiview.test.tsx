import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { App } from './App';
import { DOCK_IDLE_MS } from './lib/useDockState';
import { DEFAULT_SETTINGS } from './bridge';
import { liveBrk, mockBridge, snapshot, tile } from './test/fixtures';
import type { Settings, UiSnapshot } from './types';

async function setup(snap: UiSnapshot = snapshot(), settings: Settings = DEFAULT_SETTINGS) {
  localStorage.removeItem('endzone.rail');
  localStorage.removeItem('endzone.layout');
  localStorage.removeItem('endzone.dock');
  const bridge = mockBridge(snap, settings);
  const user = userEvent.setup();
  render(<App bridge={bridge} />);
  await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
  await screen.findByRole('slider', { name: 'Volume, all streams' });
  return { bridge, user };
}

const commands = (bridge: ReturnType<typeof mockBridge>) =>
  (bridge.command as unknown as { mock: { calls: [{ type: string; tile?: number }][] } }).mock.calls.map(
    (c) => c[0],
  );

describe('Multiview keys', () => {
  it('M mutes and unmutes all streams and saves it', async () => {
    const { bridge, user } = await setup();
    const bar = screen.getByRole('region', { name: 'Player controls' });
    await user.keyboard('m');
    expect(within(bar).getByRole('button', { name: 'Unmute all' })).toBeInTheDocument();
    expect(screen.getByText('All streams muted')).toBeInTheDocument();
    await waitFor(() =>
      expect(bridge.saveSettings).toHaveBeenCalledWith({ masterVolume: 100, masterMuted: true }),
    );
    // M is a client-side mute: it never clears the engine's audio tile.
    expect(commands(bridge).some((c) => c.type === 'clear_audio')).toBe(false);
    await user.keyboard('m');
    expect(within(bar).getByRole('button', { name: 'Mute all' })).toBeInTheDocument();
  });

  it('↑ and ↓ step the master volume by 5 and save it', async () => {
    const { bridge, user } = await setup(snapshot(), { ...DEFAULT_SETTINGS, masterVolume: 60 });
    const slider = screen.getByRole('slider', { name: 'Volume, all streams' });
    expect(slider).toHaveAttribute('aria-valuenow', '60');
    await user.keyboard('{ArrowUp}{ArrowUp}{ArrowDown}');
    expect(slider).toHaveAttribute('aria-valuenow', '65');
    await waitFor(() =>
      expect(bridge.saveSettings).toHaveBeenCalledWith({ masterVolume: 65, masterMuted: false }),
    );
  });

  it('follows how many games have a stream until a layout is chosen', async () => {
    const s = snapshot();
    const tiles = s.tiles.map((t, i) => (i < 2 ? t : { ...t, source: null }));
    await setup({ ...s, tiles });
    expect(screen.getByRole('main', { name: 'Multiview grid' })).toHaveAttribute('data-layout', 'main3');
    expect(screen.getByRole('button', { name: /Layout: Auto/ })).toBeInTheDocument();
  });

  it('uses the equal grid on Auto when the snapshot says no game stands out', async () => {
    await setup({ ...snapshot(), autoStyle: 'grid' });
    expect(screen.getByRole('main', { name: 'Multiview grid' })).toHaveAttribute('data-layout', 'quad');
    expect(screen.getByRole('button', { name: 'Layout: Auto, Quad' })).toBeInTheDocument();
  });

  it('treats a saved Side by side pick as Auto and offers no Side by side', async () => {
    localStorage.removeItem('endzone.rail');
    localStorage.removeItem('endzone.dock');
    // Saved by an older build. The removed layout is not valid, so Auto applies.
    localStorage.setItem('endzone.layout', 'two');
    const user = userEvent.setup();
    render(<App bridge={mockBridge(snapshot(), DEFAULT_SETTINGS)} />);
    await screen.findByRole('slider', { name: 'Volume, all streams' });
    expect(screen.getByRole('button', { name: /Layout: Auto/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Layout: Auto/ }));
    const menu = screen.getByRole('dialog', { name: 'Layouts' });
    expect(within(menu).queryByText('Side by side')).not.toBeInTheDocument();
    expect(menu.querySelector('[data-layout="two"]')).toBeNull();
  });

  it('G steps through the layouts and remembers the pick', async () => {
    const { user } = await setup();
    const stage = screen.getByRole('main', { name: 'Multiview grid' });
    expect(stage).toHaveAttribute('data-layout', 'main3');
    await user.keyboard('g');
    expect(stage).toHaveAttribute('data-layout', 'quad');
    expect(localStorage.getItem('endzone.layout')).toBe('quad');
    for (let i = 0; i < 5; i++) await user.keyboard('g');
    expect(stage).toHaveAttribute('data-layout', 'focus');
    // Focus shows one tile; the other three wait off-screen.
    expect(document.querySelectorAll('.tile.offscreen')).toHaveLength(3);
  });

  it('focuses the one game on and keeps an intermission in the panel', async () => {
    const s = snapshot();
    const tiles = s.tiles.map((t) => {
      if (t.index === 0) return t;
      if (t.index === 1) return { ...t, brk: { ...liveBrk, state: 'intermission' as const, muted: true } };
      return { ...t, brk: { ...liveBrk, state: 'break' as const, muted: true } };
    });
    await setup({ ...s, tiles });
    expect(screen.getByRole('main', { name: 'Multiview grid' })).toHaveAttribute('data-layout', 'focus');
    expect(document.querySelectorAll('.tile[data-tile]:not(.offscreen)')).toHaveLength(1);
    const rail = screen.getByRole('complementary', { name: 'Director and news' });
    expect(within(rail).getByText('Intermission')).toBeInTheDocument();
  });

  it('Auto clears a saved layout and follows the games again', async () => {
    const { user } = await setup();
    await user.keyboard('g');
    expect(localStorage.getItem('endzone.layout')).toBe('quad');
    await user.click(screen.getByRole('button', { name: /^Layout:/ }));
    await user.click(screen.getByRole('radio', { name: /^Auto/ }));
    expect(localStorage.getItem('endzone.layout')).toBeNull();
    expect(screen.getByRole('main', { name: 'Multiview grid' })).toHaveAttribute('data-layout', 'main3');
    expect(screen.getByRole('button', { name: /Layout: Auto/ })).toBeInTheDocument();
  });

  it('H opens an auto-hidden control bar on the first press', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.removeItem('endzone.dock');
    render(<App bridge={mockBridge(snapshot(), DEFAULT_SETTINGS)} />);
    await screen.findByRole('slider', { name: 'Volume, all streams' });
    const bar = screen.getByRole('region', { name: 'Player controls' });
    expect(bar).toHaveAttribute('data-up', 'true');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DOCK_IDLE_MS);
    });
    expect(bar.className).toContain('hide');
    expect(localStorage.getItem('endzone.dock')).not.toBe('collapsed');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
    });
    expect(bar).toHaveAttribute('data-up', 'true');
    expect(bar.className).not.toContain('hide');
    expect(localStorage.getItem('endzone.dock')).not.toBe('collapsed');
    vi.useRealTimers();
  });

  it('H collapses the control bar to the strip and back', async () => {
    const { user } = await setup();
    await user.keyboard('h');
    const strip = screen.getByRole('region', { name: 'Player controls, collapsed' });
    expect(strip).toHaveAttribute('data-up', 'true');
    expect(strip).not.toHaveAttribute('data-away');
    expect(localStorage.getItem('endzone.dock')).toBe('collapsed');
    await user.keyboard('h');
    expect(screen.getByRole('region', { name: 'Player controls' })).toHaveAttribute('data-up', 'true');
  });

  it('tucks the control tab away from the pointer and brings it back for focus', async () => {
    const { user } = await setup();
    await user.keyboard('h');
    const strip = screen.getByRole('region', { name: 'Player controls, collapsed' });
    const controls = within(strip).getByRole('button', { name: /Controls/ });
    expect(controls).toHaveFocus();
    expect(strip).not.toHaveAttribute('data-away');

    act(() => controls.blur());
    await waitFor(() => expect(strip).toHaveAttribute('data-away', '1'));

    const height = window.innerHeight || 800;
    if (!window.innerHeight)
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientY: height - 12 }));
    });
    await waitFor(() => expect(strip).not.toHaveAttribute('data-away'));

    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientY: 8 }));
    });
    await waitFor(() => expect(strip).toHaveAttribute('data-away', '1'));

    act(() => controls.focus());
    await waitFor(() => expect(strip).not.toHaveAttribute('data-away'));
    expect(controls).toHaveFocus();
  });

  it('Esc tucks a focused Controls tab and returns focus to the grid', async () => {
    const { user } = await setup();
    await user.keyboard('h');
    const strip = screen.getByRole('region', { name: 'Player controls, collapsed' });
    const controls = within(strip).getByRole('button', { name: /Controls/ });
    expect(controls).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(controls).not.toHaveFocus();
    const grid = screen.getByRole('main', { name: 'Multiview grid' });
    expect(grid.contains(document.activeElement) || document.activeElement === grid).toBe(true);
    await waitFor(() => expect(strip).toHaveAttribute('data-away', '1'));
  });

  it('collapsing from the handle closes an open menu and focuses Controls', async () => {
    const { user } = await setup();
    await user.keyboard('q');
    expect(screen.getByRole('dialog', { name: 'Quality' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    expect(screen.queryByRole('dialog', { name: 'Quality' })).toBeNull();
    const strip = screen.getByRole('region', { name: 'Player controls, collapsed' });
    expect(within(strip).getByRole('button', { name: /Controls/ })).toHaveFocus();
    expect(strip).not.toHaveAttribute('data-away');
  });

  it('the Controls tab opens the bar', async () => {
    const { user } = await setup();
    await user.keyboard('h');
    await user.click(screen.getByRole('button', { name: /Controls/ }));
    expect(screen.getByRole('region', { name: 'Player controls' })).toHaveAttribute('data-up', 'true');
    expect(localStorage.getItem('endzone.dock')).toBe('expanded');
  });

  it('? opens the shortcuts sheet and Esc closes it', async () => {
    const { user } = await setup();
    await user.keyboard('?');
    expect(screen.getByRole('dialog', { name: 'Shortcuts' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Shortcuts' })).toBeNull();
  });
});

describe('Keep watching a final (K)', () => {
  const withFinal = (hadAudio: boolean) => {
    const s = snapshot();
    return {
      ...s,
      tiles: [
        ...s.tiles.slice(0, 1),
        tile(1, 'g2', { hadAudio, brk: { ...liveBrk, state: 'final', muted: true } }),
        ...s.tiles.slice(2),
      ],
    };
  };

  it('keeps a final that had the audio without pulling the sound off the director', async () => {
    const { bridge, user } = await setup(withFinal(true));
    await user.keyboard('2');
    await user.keyboard('k');
    await waitFor(() => expect(commands(bridge)).toContainEqual({ type: 'keep_stream', tile: 1 }));
    expect(commands(bridge).some((c) => c.type === 'set_audio_tile')).toBe(false);
    expect(screen.getByText(/Tile 2 keeps playing$/)).toBeInTheDocument();
  });

  it('keeps the picture only when the final did not have the audio', async () => {
    const { bridge, user } = await setup(withFinal(false));
    await user.keyboard('2');
    await user.keyboard('k');
    await waitFor(() => expect(commands(bridge)).toContainEqual({ type: 'keep_stream', tile: 1 }));
    expect(commands(bridge).some((c) => c.type === 'set_audio_tile')).toBe(false);
    expect(screen.getByText(/Tile 2 keeps playing$/)).toBeInTheDocument();
  });

  it('removes a final at once with a toast (no undo)', async () => {
    const { bridge, user } = await setup(withFinal(false));
    vi.mocked(bridge.assignSource).mockResolvedValue({ sources: [], tiles: [] });
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Tile 2:/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove stream' }));
    expect(bridge.assignSource).toHaveBeenCalledWith(1, null);
    expect(screen.getByText('Tile 2 removed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /undo/i })).toBeNull();
  });
});
