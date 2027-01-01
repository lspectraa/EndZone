import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, vi } from 'vitest';
import { App } from './App';
import { DOCK_IDLE_MS } from './lib/useDockState';
import { DEFAULT_SETTINGS } from './bridge';
import { FULLSCREEN_UNAVAILABLE } from './lib/fullscreen';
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

  it('− and + step the master volume by 5 and save it (the arrows move focus)', async () => {
    const { bridge, user } = await setup(snapshot(), { ...DEFAULT_SETTINGS, masterVolume: 60 });
    const slider = screen.getByRole('slider', { name: 'Volume, all streams' });
    expect(slider).toHaveAttribute('aria-valuenow', '60');
    await user.keyboard('++-');
    expect(slider).toHaveAttribute('aria-valuenow', '65');
    await waitFor(() =>
      expect(bridge.saveSettings).toHaveBeenCalledWith({ masterVolume: 65, masterMuted: false }),
    );
  });

  it('follows how many games have a stream until a layout is chosen', async () => {
    const s = snapshot();
    const tiles = s.tiles.map((t, i) => (i < 2 ? t : { ...t, source: null }));
    await setup({ ...s, tiles });
    expect(screen.getByRole('main', { name: 'Multiview grid' })).toHaveAttribute('data-layout', 'two');
    expect(screen.getByRole('button', { name: 'Layout: Auto, Side by side' })).toBeInTheDocument();
  });

  it('uses the equal grid on Auto when the snapshot says no game stands out', async () => {
    await setup({ ...snapshot(), autoStyle: 'grid' });
    expect(screen.getByRole('main', { name: 'Multiview grid' })).toHaveAttribute('data-layout', 'quad');
    expect(screen.getByRole('button', { name: 'Layout: Auto, Quad' })).toBeInTheDocument();
  });

  it('goes to Focus on Auto when the snapshot says so, and not on a picked layout (ez-080)', async () => {
    const { user } = await setup({ ...snapshot(), autoStyle: 'focus' });
    const stage = screen.getByRole('main', { name: 'Multiview grid' });
    expect(stage).toHaveAttribute('data-layout', 'focus');
    expect(document.querySelectorAll('.tile[data-tile]:not(.offscreen)')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Layout: Auto, Focus' })).toBeInTheDocument();
    // G leaves Auto for the next layout. The snapshot still says focus, and the pick stays.
    await user.keyboard('g');
    expect(localStorage.getItem('endzone.layout')).toBe('two');
    expect(stage).toHaveAttribute('data-layout', 'two');
  });

  it('takes a saved Side by side pick again, and offers it in the menu (ez-083)', async () => {
    localStorage.removeItem('endzone.rail');
    localStorage.removeItem('endzone.dock');
    // Saved by a build from before it was taken out. Four games have a stream: two are on, two wait.
    localStorage.setItem('endzone.layout', 'two');
    const user = userEvent.setup();
    render(<App bridge={mockBridge(snapshot(), DEFAULT_SETTINGS)} />);
    await screen.findByRole('slider', { name: 'Volume, all streams' });
    expect(screen.getByRole('main', { name: 'Multiview grid' })).toHaveAttribute('data-layout', 'two');
    expect(document.querySelectorAll('.tile[data-tile]:not(.offscreen)')).toHaveLength(2);
    expect(document.querySelectorAll('.tile.offscreen')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: /^Layout:/ }));
    const menu = screen.getByRole('dialog', { name: 'Layouts' });
    expect(within(menu).getByRole('radio', { name: /Side by side/ })).toHaveAttribute('aria-checked', 'true');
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

  it('Tab from a grid tile reaches the tucked Controls tab and focusing it reveals the tab', async () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'styles/multiview.css'), 'utf8');
    const awayRule = css.slice(css.indexOf('.strip.away {'), css.indexOf('.strip .sx'));
    const style = document.createElement('style');
    style.textContent = awayRule;
    document.head.append(style);
    try {
      const { user } = await setup();
      await user.keyboard('h');
      const strip = screen.getByRole('region', { name: 'Player controls, collapsed' });
      const controls = within(strip).getByRole('button', { name: /Controls/ });
      act(() => controls.blur());
      await waitFor(() => expect(strip).toHaveAttribute('data-away', '1'));
      expect(strip).not.toHaveAttribute('inert');
      expect(controls).not.toHaveAttribute('tabindex', '-1');
      expect(getComputedStyle(strip).opacity).toBe('0');
      expect(getComputedStyle(strip).pointerEvents).toBe('none');

      await user.keyboard('1');
      expect(document.activeElement).toHaveAttribute('data-tile', '0');
      let hops = 0;
      while (document.activeElement !== controls && hops < 80) {
        await user.tab();
        hops += 1;
      }
      expect(hops).toBeGreaterThan(0);
      expect(controls).toHaveFocus();
      await waitFor(() => expect(strip).not.toHaveAttribute('data-away'));
    } finally {
      style.remove();
    }
  });

  it('Esc on the Controls tab tucks it before unpinning a pinned tile', async () => {
    const snap = snapshot({
      pinned: 0,
      tiles: snapshot().tiles.map((t) => (t.index === 0 ? { ...t, pinned: true } : t)),
    });
    const { bridge, user } = await setup(snap);
    await user.keyboard('h');
    const strip = screen.getByRole('region', { name: 'Player controls, collapsed' });
    const controls = within(strip).getByRole('button', { name: /Controls/ });
    expect(controls).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(controls).not.toHaveFocus();
    expect(commands(bridge)).not.toContainEqual({ type: 'unpin' });
    await waitFor(() => expect(strip).toHaveAttribute('data-away', '1'));
    await user.keyboard('{Escape}');
    expect(commands(bridge)).toContainEqual({ type: 'unpin' });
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

/** The document Fullscreen API, so the browser shell can enter and leave. */
function installFullscreen() {
  let current: Element | null = null;
  const request = vi.fn(async () => {
    current = document.documentElement;
  });
  const exit = vi.fn(async () => {
    current = null;
  });
  const own = Object.getOwnPropertyDescriptor(document, 'fullscreenElement');
  Object.defineProperty(document, 'fullscreenElement', {
    configurable: true,
    get: () => current,
  });
  const el = document.documentElement as HTMLElement & { requestFullscreen?: () => Promise<void> };
  const prevRequest = el.requestFullscreen;
  const prevExit = document.exitFullscreen;
  el.requestFullscreen = request;
  document.exitFullscreen = exit;
  return {
    request,
    exit,
    restore() {
      Object.defineProperty(el, 'requestFullscreen', {
        configurable: true,
        writable: true,
        value: prevRequest,
      });
      document.exitFullscreen = prevExit;
      if (own) Object.defineProperty(document, 'fullscreenElement', own);
      else Reflect.deleteProperty(document, 'fullscreenElement');
    },
  };
}

async function enterFullscreen(user: ReturnType<typeof userEvent.setup>) {
  await user.keyboard('f');
  await waitFor(() => expect(document.querySelector('.app')).toHaveAttribute('data-fullscreen', '1'));
}

/** The real fullscreen rules. Vitest does not load stylesheets (`css: false`). */
function mountFullscreenCss(): () => void {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'styles/app.css'), 'utf8');
  const start = css.indexOf('.app[data-fullscreen=');
  const end = css.indexOf('/* ---------- top bar');
  const style = document.createElement('style');
  style.textContent = css.slice(start, end);
  document.head.append(style);
  return () => style.remove();
}

describe('Multiview fullscreen', () => {
  let fs: ReturnType<typeof installFullscreen> | null = null;
  let dropCss: (() => void) | null = null;
  beforeEach(() => {
    dropCss = mountFullscreenCss();
  });
  afterEach(() => {
    fs?.restore();
    fs = null;
    dropCss?.();
    dropCss = null;
  });

  it('hides the chrome without the document Fullscreen API', async () => {
    const { user } = await setup();
    await user.keyboard('f');
    await waitFor(() => expect(document.querySelector('.app')).toHaveAttribute('data-fullscreen', '1'));
    expect(document.querySelector('.app')).not.toHaveAttribute('data-app-fullscreen');
    expect(document.querySelector('.top')).not.toBeVisible();
    expect(document.querySelector('.rail')).not.toBeVisible();
  });

  it('fills the window with the grid and puts the chrome back on Esc', async () => {
    fs = installFullscreen();
    const { bridge, user } = await setup();
    const stage = screen.getByRole('main', { name: 'Multiview grid' });
    expect(stage).toHaveAttribute('data-layout', 'main3');
    expect(screen.getByRole('region', { name: 'Live scores' })).toBeVisible();
    expect(screen.getByRole('complementary', { name: 'Director and news' })).toBeVisible();

    await enterFullscreen(user);
    await waitFor(() => expect(fs!.request).toHaveBeenCalled());
    expect(document.querySelector('.app')).toHaveAttribute('data-app-fullscreen', '1');
    expect(document.querySelector('.top')).not.toBeVisible();
    expect(document.querySelector('.ticker')).not.toBeVisible();
    expect(document.querySelector('.rail')).not.toBeVisible();
    expect(document.querySelector('.strip')).toHaveAttribute('data-away', '1');
    expect(stage).toHaveAttribute('data-layout', 'main3');
    expect(stage.querySelector('.bug')).not.toBeNull();
    expect(screen.getByRole('button', { name: /^Tile 3:/ }).querySelector('.ov.bk')).not.toBeNull();

    await user.keyboard('g');
    expect(stage).toHaveAttribute('data-layout', 'quad');
    await user.click(screen.getByRole('button', { name: /^Tile 2:/ }));
    expect(commands(bridge)).toContainEqual({ type: 'feature', tile: 1 });
    await user.keyboard('2');
    expect(document.activeElement).toHaveAttribute('data-tile', '1');
    await user.keyboard('d');
    expect(commands(bridge)).toContainEqual({ type: 'set_director', on: false });

    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('.app')).not.toHaveAttribute('data-fullscreen'));
    await waitFor(() => expect(fs!.exit).toHaveBeenCalled());
    expect(document.querySelector('.app')).not.toHaveAttribute('data-app-fullscreen');
    expect(document.querySelector('.top')).toBeVisible();
    expect(screen.getByRole('region', { name: 'Live scores' })).toBeVisible();
    expect(screen.getByRole('complementary', { name: 'Director and news' })).toBeVisible();
    expect(stage).toHaveAttribute('data-layout', 'quad');
  });

  it('leaves by the on-screen control, and Esc closes a menu before it leaves fullscreen', async () => {
    fs = installFullscreen();
    const { user } = await setup();
    await enterFullscreen(user);
    await user.keyboard('1');
    await user.keyboard('w');
    expect(screen.getByRole('dialog', { name: /Swap tile 1/ })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /Swap/ })).toBeNull();
    expect(document.querySelector('.app')).toHaveAttribute('data-fullscreen', '1');

    fireEvent.contextMenu(screen.getByRole('button', { name: /^Tile 1:/ }));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.querySelector('.app')).toHaveAttribute('data-fullscreen', '1');

    await user.keyboard('h');
    await user.click(screen.getByRole('button', { name: 'Exit fullscreen' }));
    await waitFor(() => expect(document.querySelector('.app')).not.toHaveAttribute('data-fullscreen'));
    expect(screen.getByRole('button', { name: 'Fullscreen' })).toHaveAttribute('aria-pressed', 'false');
    expect(document.querySelector('.top')).toBeVisible();
  });

  it('does not enter from another screen, and leaving the multiview exits', async () => {
    fs = installFullscreen();
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Live' }));
    await user.keyboard('f');
    expect(document.querySelector('.app')).not.toHaveAttribute('data-fullscreen');
    expect(fs.request).not.toHaveBeenCalled();
    expect(screen.queryByText(FULLSCREEN_UNAVAILABLE)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Multiview' }));
    await enterFullscreen(user);
    await user.keyboard('j');
    await screen.findByRole('heading', { level: 1, name: 'News' });
    await waitFor(() => expect(document.querySelector('.app')).not.toHaveAttribute('data-fullscreen'));
    expect(fs!.request).toHaveBeenCalled();
    await waitFor(() => expect(fs!.exit).toHaveBeenCalled());
    expect(document.querySelector('.top')).toBeVisible();
  });

  it('puts the rail and the collapsed control bar back the way they were', async () => {
    fs = installFullscreen();
    const { user } = await setup();
    await user.keyboard('h');
    await user.click(screen.getByRole('button', { name: 'Panel' }));
    expect(localStorage.getItem('endzone.rail')).toBe('0');
    expect(localStorage.getItem('endzone.dock')).toBe('collapsed');

    await enterFullscreen(user);
    await user.keyboard('h');
    expect(localStorage.getItem('endzone.dock')).toBe('collapsed');
    expect(screen.getByRole('button', { name: 'Exit fullscreen' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('.app')).not.toHaveAttribute('data-fullscreen'));

    expect(localStorage.getItem('endzone.rail')).toBe('0');
    expect(localStorage.getItem('endzone.dock')).toBe('collapsed');
    expect(screen.queryByRole('complementary', { name: 'Director and news' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Panel' })).toHaveFocus();
    expect(screen.getByRole('region', { name: 'Player controls, collapsed' })).toHaveAttribute(
      'data-away',
      '1',
    );
    expect(document.querySelector('.top')).toBeVisible();
  });

  it('tucks the tab when H or the collapse handle hides the fullscreen bar', async () => {
    fs = installFullscreen();
    const { user } = await setup();
    await enterFullscreen(user);
    await user.keyboard('h');
    expect(screen.getByRole('button', { name: 'Exit fullscreen' })).toBeInTheDocument();
    await user.keyboard('h');
    const strip = screen.getByRole('region', { name: 'Player controls, collapsed' });
    await waitFor(() => expect(strip).toHaveAttribute('data-away', '1'));
    expect(screen.getByRole('button', { name: /Controls/ })).not.toHaveFocus();

    await user.keyboard('h');
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    await waitFor(() => expect(strip).toHaveAttribute('data-away', '1'));
    expect(screen.getByRole('button', { name: /Controls/ })).not.toHaveFocus();
    expect(screen.getByRole('main', { name: 'Multiview grid' })).toHaveFocus();
  });

  it('puts focus back on the tile that had it when Esc leaves fullscreen', async () => {
    fs = installFullscreen();
    const { user } = await setup();
    await user.keyboard('1');
    const tile = document.querySelector<HTMLElement>('[data-tile="0"]');
    expect(tile).toHaveFocus();
    await enterFullscreen(user);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('.app')).not.toHaveAttribute('data-fullscreen'));
    await waitFor(() => expect(tile).toHaveFocus());
  });

  it('returns focus to the Fullscreen button when Esc leaves fullscreen entered from that button', async () => {
    fs = installFullscreen();
    const { user } = await setup();
    const enter = screen.getByRole('button', { name: 'Fullscreen' });
    await user.click(enter);
    await waitFor(() => expect(document.querySelector('.app')).toHaveAttribute('data-fullscreen', '1'));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('.app')).not.toHaveAttribute('data-fullscreen'));
    await waitFor(() => expect(enter).toHaveFocus());
    expect(enter).toHaveAttribute('aria-label', 'Fullscreen');
    expect(screen.getByRole('main', { name: 'Multiview grid' })).not.toHaveFocus();
  });

  it('puts focus on the grid when Esc leaves fullscreen entered with F from the Fullscreen button', async () => {
    fs = installFullscreen();
    const { user } = await setup();
    const enter = screen.getByRole('button', { name: 'Fullscreen' });
    enter.focus();
    await user.keyboard('f');
    await waitFor(() => expect(document.querySelector('.app')).toHaveAttribute('data-fullscreen', '1'));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('.app')).not.toHaveAttribute('data-fullscreen'));
    await waitFor(() => expect(screen.getByRole('main', { name: 'Multiview grid' })).toHaveFocus());
    expect(enter).not.toHaveFocus();
  });

  it('keeps focus on Controls when fullscreen starts there', async () => {
    fs = installFullscreen();
    const { user } = await setup();
    await user.keyboard('h');
    const controls = screen.getByRole('button', { name: /Controls/ });
    expect(controls).toHaveFocus();
    await enterFullscreen(user);
    expect(controls).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
  });
});
