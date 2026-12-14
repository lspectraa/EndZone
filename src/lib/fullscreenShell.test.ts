import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FULLSCREEN_UNAVAILABLE } from './fullscreen';
import { OS_FULLSCREEN_EVENT, createFullscreenDriver } from './fullscreenShell';

const tauri = vi.hoisted(() => ({
  invoke: vi.fn<(cmd: string, args?: Record<string, unknown>) => Promise<unknown>>(),
  listen: vi.fn<(event: string, cb: (event: { payload: unknown }) => void) => Promise<() => void>>(),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: tauri.listen }));

const FRAME = {
  fullscreen: false,
  maximized: false,
  x: 40,
  y: 80,
  width: 1440,
  height: 900,
};

describe('fullscreen shell', () => {
  const ua = navigator.userAgent;

  beforeEach(() => {
    tauri.invoke.mockReset();
    tauri.listen.mockReset();
    tauri.listen.mockResolvedValue(() => undefined);
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  });

  afterEach(() => {
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: ua });
  });

  it('uses the document API in a browser and does not call the shell', async () => {
    const driver = createFullscreenDriver();
    expect(driver.kind).toBe('browser');
    await expect(driver.readFrame()).resolves.toMatchObject({ fullscreen: false });
    expect(tauri.invoke).not.toHaveBeenCalled();
  });

  it('does nothing on the Android shell', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36',
    });
    const driver = createFullscreenDriver();
    expect(driver.kind).toBe('android');
    await driver.setFullscreen(true);
    await driver.applyFix({ type: 'maximize' });
    expect(tauri.invoke).not.toHaveBeenCalled();
  });

  it('enters, restores, and follows the OS event through window_mode', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    tauri.invoke.mockImplementation(async (_cmd, args) => {
      if (args?.op === 'fullscreen')
        return { ...FRAME, fullscreen: true, x: 0, y: 0, width: 1920, height: 1080 };
      return FRAME;
    });
    const events: Array<(event: { payload: unknown }) => void> = [];
    tauri.listen.mockImplementation(async (event, cb) => {
      expect(event).toBe(OS_FULLSCREEN_EVENT);
      events.push(cb);
      return () => undefined;
    });

    const driver = createFullscreenDriver();
    expect(driver.kind).toBe('desktop');
    await expect(driver.readFrame()).resolves.toEqual(FRAME);
    expect(tauri.invoke).toHaveBeenCalledWith('window_mode', { op: 'frame' });

    await driver.setFullscreen(true);
    expect(tauri.invoke).toHaveBeenCalledWith('window_mode', { op: 'fullscreen', on: true });

    await driver.applyFix({ type: 'geometry', x: 40, y: 80, width: 1440, height: 900 });
    expect(tauri.invoke).toHaveBeenCalledWith('window_mode', {
      op: 'restore',
      maximized: false,
      x: 40,
      y: 80,
      width: 1440,
      height: 900,
    });

    await driver.applyFix({ type: 'maximize' });
    expect(tauri.invoke).toHaveBeenCalledWith('window_mode', {
      op: 'restore',
      maximized: true,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });

    const seen: boolean[] = [];
    const stop = driver.subscribe((on) => seen.push(on));
    await vi.waitFor(() => expect(events).toHaveLength(1));
    events[0]?.({ payload: true });
    events[0]?.({ payload: 'no' });
    expect(seen).toEqual([true]);
    stop();
  });

  it('turns a shell refusal into the same unavailable message', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    tauri.invoke.mockRejectedValue('window_mode not allowed on window "main"');
    const driver = createFullscreenDriver();
    await expect(driver.setFullscreen(true)).rejects.toThrow(FULLSCREEN_UNAVAILABLE);
  });
});
