import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  dockAfterExit,
  exitStep,
  gameFullscreenSupported,
  layoutsFitDisplay,
  linkedFullscreen,
  multiviewFillsWindow,
  normalizeFrame,
  restoreFix,
  restoreFrom,
  shellFor,
  toggleCommand,
  type WindowFrame,
} from './fullscreen';
import type { FullscreenDriver } from './fullscreenShell';
import { useFullscreenModes } from './useFullscreen';

const frame = (over: Partial<WindowFrame> = {}): WindowFrame => ({
  fullscreen: false,
  maximized: false,
  x: 40,
  y: 80,
  width: 1440,
  height: 900,
  ...over,
});

describe('fullscreen decisions', () => {
  it('enters only from the multiview and always lets an active session exit', () => {
    expect(toggleCommand(false, 'multiview')).toBe('enter');
    expect(toggleCommand(false, 'other')).toBe('noop');
    expect(toggleCommand(true, 'multiview')).toBe('exit');
    expect(toggleCommand(true, 'other')).toBe('exit');
  });

  it('fullscreens a windowed app with the multiview and restores only a window this session took', () => {
    expect(linkedFullscreen(true, false, false)).toBe('enter');
    expect(linkedFullscreen(true, true, false)).toBe('keep');
    expect(linkedFullscreen(true, true, true)).toBe('keep');
    expect(linkedFullscreen(false, true, true)).toBe('exit');
    expect(linkedFullscreen(false, true, false)).toBe('keep');
    expect(linkedFullscreen(false, false, false)).toBe('keep');
  });

  it('keeps game fullscreen off the phone', () => {
    expect(gameFullscreenSupported('desktop')).toBe(true);
    expect(gameFullscreenSupported('browser')).toBe(true);
    expect(gameFullscreenSupported('android')).toBe(false);
  });

  it('uses OS fullscreen on the desktop, the document API in a browser, and nothing on Android', () => {
    expect(shellFor('desktop', 'enter')).toBe('os');
    expect(shellFor('desktop', 'exit')).toBe('os');
    expect(shellFor('browser', 'enter')).toBe('document');
    expect(shellFor('android', 'enter')).toBe('none');
    expect(shellFor('android', 'exit')).toBe('none');
    expect(shellFor('desktop', 'noop')).toBe('none');
    expect(shellFor('browser', 'noop')).toBe('none');
  });

  it('hides chrome only while the multiview session is up', () => {
    expect(multiviewFillsWindow(true, 'multiview')).toBe(true);
    expect(multiviewFillsWindow(true, 'other')).toBe(false);
    expect(multiviewFillsWindow(false, 'multiview')).toBe(false);
  });

  it('keeps a normal or maximized frame and drops one that is already fullscreen or unpositioned', () => {
    expect(restoreFrom(frame())).toEqual({ maximized: false, x: 40, y: 80, width: 1440, height: 900 });
    expect(restoreFrom(frame({ maximized: true, x: null, y: null }))).toEqual({
      maximized: true,
      x: 0,
      y: 0,
      width: 1440,
      height: 900,
    });
    expect(restoreFrom(frame({ fullscreen: true }))).toBeNull();
    expect(restoreFrom(frame({ x: null, y: 10 }))).toBeNull();
    expect(restoreFrom(frame({ width: 0 }))).toBeNull();
  });

  it('reads a shell frame and rejects anything else', () => {
    expect(
      normalizeFrame({ fullscreen: false, maximized: true, x: 1, y: 2, width: 800, height: 600 }),
    ).toEqual({
      fullscreen: false,
      maximized: true,
      x: 1,
      y: 2,
      width: 800,
      height: 600,
    });
    expect(
      normalizeFrame({ fullscreen: false, maximized: false, x: null, y: null, width: 10, height: 10 }),
    ).toEqual({
      fullscreen: false,
      maximized: false,
      x: null,
      y: null,
      width: 10,
      height: 10,
    });
    expect(normalizeFrame(null)).toBeNull();
    expect(normalizeFrame({ fullscreen: 'yes' })).toBeNull();
    expect(normalizeFrame({ fullscreen: false, maximized: false, width: Number.NaN, height: 1 })).toBeNull();
  });

  it('puts a maximized window back by maximizing, and a moved window by its saved geometry', () => {
    const saved = restoreFrom(frame())!;
    expect(restoreFix(saved, frame())).toEqual({ type: 'none' });
    expect(restoreFix(saved, frame({ x: 44, width: 1444 }))).toEqual({ type: 'none' });
    expect(restoreFix(saved, frame({ x: 400, y: 200, width: 1000, height: 700 }))).toEqual({
      type: 'geometry',
      x: 40,
      y: 80,
      width: 1440,
      height: 900,
    });
    expect(restoreFix(saved, frame({ maximized: true }))).toEqual({
      type: 'geometry',
      x: 40,
      y: 80,
      width: 1440,
      height: 900,
    });
    const max = restoreFrom(frame({ maximized: true }))!;
    expect(restoreFix(max, frame({ maximized: true, width: 1920, height: 1080 }))).toEqual({ type: 'none' });
    expect(restoreFix(max, frame())).toEqual({ type: 'maximize' });
    expect(restoreFix(saved, frame({ fullscreen: true }))).toEqual({ type: 'none' });
  });

  it('waits out a fullscreen animation, then stays if the window never leaves it', () => {
    const saved = restoreFrom(frame())!;
    expect(exitStep(saved, frame({ fullscreen: true }), 0).type).toBe('wait');
    expect(exitStep(saved, frame({ fullscreen: true }), 11)).toEqual({ type: 'stay' });
    expect(exitStep(saved, null, 0)).toEqual({ type: 'left', fix: { type: 'none' } });
    expect(exitStep(null, frame(), 0)).toEqual({ type: 'left', fix: { type: 'none' } });
    expect(exitStep(saved, frame({ x: 0, y: 0, width: 800, height: 600 }), 3)).toEqual({
      type: 'left',
      fix: { type: 'geometry', x: 40, y: 80, width: 1440, height: 900 },
    });
  });

  it('restores the control bar without rewriting a collapsed choice', () => {
    expect(dockAfterExit({ collapsed: false, up: true })).toEqual({ idle: false, showBar: true });
    expect(dockAfterExit({ collapsed: false, up: false })).toEqual({ idle: true, showBar: false });
    expect(dockAfterExit({ collapsed: true, up: false })).toEqual({ idle: false, showBar: false });
    expect(dockAfterExit({ collapsed: true, up: true })).toEqual({ idle: false, showBar: false });
  });

  it('keeps every layout inside a full display for 1 to 8 tiles', () => {
    for (const box of [
      [1920, 1080],
      [2560, 1440],
      [1280, 800],
      [1366, 768],
    ] as const) {
      expect(layoutsFitDisplay(box[0], box[1]), `${box[0]}x${box[1]}`).toBe(true);
    }
  });
});

interface Fake extends FullscreenDriver {
  calls: string[];
  emit: (on: boolean) => void;
  /** OS fullscreen. Only `setFullscreen` and `emit` change it. */
  appOn: boolean;
}

function fake(opts?: { kind?: Fake['kind']; already?: boolean }): Fake {
  let on = opts?.already ?? false;
  const calls: string[] = [];
  const listeners = new Set<(next: boolean) => void>();
  return {
    kind: opts?.kind ?? 'desktop',
    calls,
    get appOn() {
      return on;
    },
    emit(next) {
      on = next;
      listeners.forEach((fn) => fn(next));
    },
    async readFrame() {
      calls.push('read');
      return frame(on ? { fullscreen: true, x: 0, y: 0, width: 1920, height: 1080 } : {});
    },
    async setFullscreen(next) {
      calls.push(next ? 'on' : 'off');
      on = next;
    },
    async applyFix(fix) {
      calls.push(fix.type);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

function windowWrites(d: Fake): string[] {
  return d.calls.filter((c) => c === 'on' || c === 'off' || c === 'geometry' || c === 'maximize');
}

describe('useFullscreenModes', () => {
  it('reads an app-fullscreen window and does not adopt it as game fullscreen', async () => {
    const d = fake({ already: true });
    const { result } = renderHook(() => useFullscreenModes({ screen: 'multiview', driver: d }));
    await waitFor(() => expect(result.current.appFullscreen).toBe(true));
    expect(result.current.gameFullscreen).toBe(false);
    expect(d.calls).toEqual(['read']);
    expect(d.appOn).toBe(true);
  });

  it('keeps the window app-fullscreen through game fullscreen, leaving the page, and unmount', async () => {
    const d = fake({ already: true });
    const { result, rerender, unmount } = renderHook(
      ({ screen }: { screen: 'multiview' | 'other' }) => useFullscreenModes({ screen, driver: d }),
      { initialProps: { screen: 'multiview' as 'multiview' | 'other' } },
    );
    await waitFor(() => expect(result.current.appFullscreen).toBe(true));

    await act(async () => {
      expect(await result.current.toggleGame()).toBe(true);
    });
    expect(result.current.gameFullscreen).toBe(true);
    await act(async () => {
      expect(await result.current.toggleGame()).toBe(true);
    });
    expect(result.current.gameFullscreen).toBe(false);
    expect(result.current.appFullscreen).toBe(true);

    await act(async () => {
      expect(await result.current.toggleGame()).toBe(true);
    });
    let escaping = false;
    act(() => {
      escaping = result.current.escapeGame();
    });
    expect(escaping).toBe(true);
    expect(result.current.gameFullscreen).toBe(false);

    await act(async () => {
      await result.current.toggleGame();
    });
    rerender({ screen: 'other' });
    await waitFor(() => expect(result.current.gameFullscreen).toBe(false));
    unmount();

    expect(windowWrites(d)).toEqual([]);
    expect(d.appOn).toBe(true);
  });

  it('fullscreens the window with the multiview and restores it on exit', async () => {
    const d = fake();
    const { result, unmount } = renderHook(() => useFullscreenModes({ screen: 'multiview', driver: d }));
    await waitFor(() => expect(d.calls).toContain('read'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.appFullscreen).toBe(false);

    await act(async () => {
      expect(await result.current.toggleGame()).toBe(true);
    });
    expect(result.current.gameFullscreen).toBe(true);
    expect(result.current.appFullscreen).toBe(true);
    expect(d.appOn).toBe(true);
    await act(async () => {
      expect(await result.current.toggleGame()).toBe(true);
    });
    expect(result.current.gameFullscreen).toBe(false);
    expect(result.current.appFullscreen).toBe(false);
    expect(d.appOn).toBe(false);
    unmount();

    expect(windowWrites(d)).toEqual(['on', 'off']);
  });

  it('does not enter from another screen or on Android, and still reads the window', async () => {
    const home = fake({ already: true });
    const homeHook = renderHook(() => useFullscreenModes({ screen: 'other', driver: home }));
    await waitFor(() => expect(homeHook.result.current.appFullscreen).toBe(true));
    await act(async () => {
      expect(await homeHook.result.current.toggleGame()).toBe(false);
    });
    expect(homeHook.result.current.gameFullscreen).toBe(false);
    expect(homeHook.result.current.escapeGame()).toBe(false);
    expect(windowWrites(home)).toEqual([]);

    const phone = fake({ kind: 'android', already: true });
    const phoneHook = renderHook(() => useFullscreenModes({ screen: 'multiview', driver: phone }));
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      expect(await phoneHook.result.current.toggleGame()).toBe(false);
    });
    expect(phoneHook.result.current.gameFullscreen).toBe(false);
    expect(phoneHook.result.current.escapeGame()).toBe(false);
    expect(windowWrites(phone)).toEqual([]);
    expect(phone.calls).toEqual(['read']);
  });

  it('follows an outside window change as app fullscreen and leaves the layout alone', async () => {
    const d = fake();
    const { result, rerender } = renderHook(
      ({ screen }: { screen: 'multiview' | 'other' }) => useFullscreenModes({ screen, driver: d }),
      { initialProps: { screen: 'other' as 'multiview' | 'other' } },
    );
    await waitFor(() => expect(d.calls).toContain('read'));
    act(() => d.emit(true));
    expect(result.current.appFullscreen).toBe(true);
    expect(result.current.gameFullscreen).toBe(false);

    rerender({ screen: 'multiview' });
    expect(result.current.gameFullscreen).toBe(false);
    await act(async () => {
      await result.current.toggleGame();
    });
    expect(result.current.gameFullscreen).toBe(true);
    expect(result.current.appFullscreen).toBe(true);
    act(() => d.emit(false));
    expect(result.current.appFullscreen).toBe(false);
    expect(result.current.gameFullscreen).toBe(true);
    expect(windowWrites(d)).toEqual([]);
    expect(d.appOn).toBe(false);
  });
});
