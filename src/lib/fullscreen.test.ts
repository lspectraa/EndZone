import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  FULLSCREEN_UNAVAILABLE,
  dockAfterExit,
  exitStep,
  layoutsFitDisplay,
  multiviewFillsWindow,
  normalizeFrame,
  restoreFix,
  restoreFrom,
  shellFor,
  toggleCommand,
  type WindowFrame,
} from './fullscreen';
import type { FullscreenDriver } from './fullscreenShell';
import { useMultiviewFullscreen } from './useFullscreen';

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
}

function fake(opts?: {
  kind?: Fake['kind'];
  fail?: boolean;
  stuck?: boolean;
  /** The window is already fullscreen before the hook mounts. */
  already?: boolean;
  /** Frame reported once fullscreen has been turned off. Defaults to the saved window. */
  afterExit?: WindowFrame;
}): Fake {
  const saved = frame();
  let on = opts?.already ?? false;
  let left = false;
  const calls: string[] = [];
  const listeners = new Set<(next: boolean) => void>();
  const current = (): WindowFrame => {
    if (opts?.stuck) return frame({ fullscreen: true, x: 0, y: 0, width: 1920, height: 1080 });
    if (on) return frame({ fullscreen: true, x: 0, y: 0, width: 1920, height: 1080 });
    if (left && opts?.afterExit) return opts.afterExit;
    return saved;
  };
  return {
    kind: opts?.kind ?? 'desktop',
    calls,
    emit(next) {
      listeners.forEach((fn) => fn(next));
    },
    async readFrame() {
      calls.push('read');
      return current();
    },
    async setFullscreen(next) {
      calls.push(next ? 'on' : 'off');
      if (opts?.fail) throw new Error('no');
      if (!next) left = true;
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

describe('useMultiviewFullscreen', () => {
  it('enters from the multiview and puts a drifted window back on exit', async () => {
    const d = fake({ afterExit: frame({ x: 0, y: 0, width: 800, height: 600 }) });
    const { result } = renderHook(() =>
      useMultiviewFullscreen({ screen: 'multiview', driver: d, pollMs: 0 }),
    );
    await act(async () => {
      expect(await result.current.toggle()).toBe(true);
    });
    expect(result.current.active).toBe(true);
    expect(d.calls).toEqual(['read', 'read', 'on']);
    await act(async () => {
      expect(await result.current.toggle()).toBe(true);
    });
    expect(result.current.active).toBe(false);
    expect(d.calls).toEqual(['read', 'read', 'on', 'off', 'read', 'geometry']);
  });

  it('ignores a second F while enter is still saving the window', async () => {
    const d = fake({ afterExit: frame({ x: 0, y: 0, width: 800, height: 600 }) });
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const setFullscreen = d.setFullscreen.bind(d);
    d.setFullscreen = async (next) => {
      await setFullscreen(next);
      if (next) await gate;
    };
    const { result } = renderHook(() =>
      useMultiviewFullscreen({ screen: 'multiview', driver: d, pollMs: 0 }),
    );
    await act(async () => {
      const entered = result.current.toggle();
      await Promise.resolve();
      expect(await result.current.toggle()).toBe(false);
      expect(result.current.escape()).toBe(false);
      release();
      expect(await entered).toBe(true);
    });
    expect(result.current.active).toBe(true);
    await act(async () => {
      expect(await result.current.toggle()).toBe(true);
    });
    expect(result.current.active).toBe(false);
    expect(d.calls).toContain('geometry');
  });

  it('leaves the window when the page changes while enter is still in flight', async () => {
    const d = fake();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const readFrame = d.readFrame.bind(d);
    d.readFrame = async () => {
      await gate;
      return readFrame();
    };
    const { result, rerender } = renderHook(
      ({ screen }: { screen: 'multiview' | 'other' }) =>
        useMultiviewFullscreen({ screen, driver: d, pollMs: 0 }),
      { initialProps: { screen: 'multiview' } },
    );
    await act(async () => {
      const entered = result.current.toggle();
      await Promise.resolve();
      rerender({ screen: 'other' });
      release();
      await entered;
    });
    expect(result.current.active).toBe(false);
    const lastOn = d.calls.lastIndexOf('on');
    const lastOff = d.calls.lastIndexOf('off');
    expect(lastOff).toBeGreaterThan(lastOn);
  });

  it('leaves the window when the hook unmounts during enter', async () => {
    const d = fake();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const setFullscreen = d.setFullscreen.bind(d);
    d.setFullscreen = async (next) => {
      if (next) await gate;
      await setFullscreen(next);
    };
    const { result, unmount } = renderHook(() =>
      useMultiviewFullscreen({ screen: 'multiview', driver: d, pollMs: 0 }),
    );
    await act(async () => {
      const entered = result.current.toggle();
      await Promise.resolve();
      unmount();
      release();
      await entered;
    });
    const lastOn = d.calls.lastIndexOf('on');
    const lastOff = d.calls.lastIndexOf('off');
    expect(lastOff).toBeGreaterThan(lastOn);
  });

  it('maximizes again when that was the window before fullscreen', async () => {
    const d = fake();
    d.readFrame = async () => {
      d.calls.push('read');
      return d.calls.includes('off')
        ? frame({ maximized: false, width: 1920, height: 1080 })
        : frame({ maximized: true });
    };
    const { result } = renderHook(() =>
      useMultiviewFullscreen({ screen: 'multiview', driver: d, pollMs: 0 }),
    );
    await act(async () => {
      await result.current.toggle();
    });
    await act(async () => {
      await result.current.toggle();
    });
    expect(d.calls).toContain('maximize');
    expect(result.current.active).toBe(false);
  });

  it('does nothing from another screen, on Android, or when fullscreen is refused', async () => {
    const home = fake();
    const homeHook = renderHook(() => useMultiviewFullscreen({ screen: 'other', driver: home, pollMs: 0 }));
    await act(async () => {
      expect(await homeHook.result.current.toggle()).toBe(false);
    });
    expect(home.calls).toEqual([]);
    expect(homeHook.result.current.escape()).toBe(false);

    const phone = fake({ kind: 'android' });
    const phoneHook = renderHook(() =>
      useMultiviewFullscreen({ screen: 'multiview', driver: phone, pollMs: 0 }),
    );
    await act(async () => {
      expect(await phoneHook.result.current.toggle()).toBe(false);
    });
    expect(phone.calls).toEqual(['read']);

    const onError = vi.fn();
    const refused = fake({ fail: true });
    const refusedHook = renderHook(() =>
      useMultiviewFullscreen({ screen: 'multiview', driver: refused, pollMs: 0, onError }),
    );
    await act(async () => {
      expect(await refusedHook.result.current.toggle()).toBe(false);
    });
    expect(refusedHook.result.current.active).toBe(false);
    expect(onError).toHaveBeenCalledWith(FULLSCREEN_UNAVAILABLE);
  });

  it('Esc exits, leaving the multiview exits, and an outside fullscreen change follows', async () => {
    const d = fake();
    const { result, rerender } = renderHook(
      ({ screen }: { screen: 'multiview' | 'other' }) =>
        useMultiviewFullscreen({ screen, driver: d, pollMs: 0 }),
      { initialProps: { screen: 'multiview' } },
    );
    await act(async () => {
      await result.current.toggle();
    });
    let escaping = false;
    act(() => {
      escaping = result.current.escape();
    });
    expect(escaping).toBe(true);
    await waitFor(() => expect(result.current.active).toBe(false));

    await act(async () => {
      await result.current.toggle();
    });
    rerender({ screen: 'other' });
    await waitFor(() => expect(result.current.active).toBe(false));

    act(() => d.emit(true));
    expect(result.current.active).toBe(false);
    rerender({ screen: 'multiview' });
    act(() => d.emit(true));
    expect(result.current.active).toBe(true);
    act(() => d.emit(false));
    expect(result.current.active).toBe(false);
  });

  it('adopts a window that is already fullscreen when the multiview opens', async () => {
    const d = fake({ already: true });
    const { result } = renderHook(() =>
      useMultiviewFullscreen({ screen: 'multiview', driver: d, pollMs: 0 }),
    );
    await waitFor(() => expect(result.current.active).toBe(true));
    // Read the state. Do not ask the shell to enter or leave.
    expect(d.calls).toEqual(['read']);
  });

  it('leaves an already-fullscreen window alone until the multiview is showing', async () => {
    const d = fake({ already: true });
    const { result, rerender } = renderHook(
      ({ screen }: { screen: 'multiview' | 'other' }) =>
        useMultiviewFullscreen({ screen, driver: d, pollMs: 0 }),
      { initialProps: { screen: 'other' } },
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.active).toBe(false);
    expect(d.calls).toEqual([]);
    rerender({ screen: 'multiview' });
    await waitFor(() => expect(result.current.active).toBe(true));
    expect(d.calls).toEqual(['read']);
  });

  it('stays fullscreen when the window never actually leaves it', async () => {
    const d = fake({ stuck: true });
    const { result } = renderHook(() =>
      useMultiviewFullscreen({ screen: 'multiview', driver: d, pollMs: 0 }),
    );
    await act(async () => {
      await result.current.toggle();
    });
    expect(result.current.active).toBe(true);
    await act(async () => {
      expect(await result.current.toggle()).toBe(false);
    });
    expect(result.current.active).toBe(true);
    expect(d.calls.filter((c) => c === 'geometry' || c === 'maximize')).toEqual([]);
  });
});
