import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AndroidMedia,
  androidUpdate,
  clampSystemVolume,
  createNativeMedia,
  NoNativeMedia,
  onAndroidShell,
  parseNativeEvent,
  parseNativeState,
} from './mobileNative';

const tauri = vi.hoisted(() => ({
  invoke: vi.fn<(cmd: string, args?: unknown) => Promise<unknown>>(),
  listen: vi.fn<(event: string, cb: (e: { payload: unknown }) => void) => Promise<() => void>>(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: tauri.listen }));

describe('parseNativeState', () => {
  it('reads a full state from the plugin', () => {
    expect(
      parseNativeState({
        pip: true,
        pipSupported: true,
        systemVolume: 9,
        systemMax: 15,
        insets: { top: 34, bottom: 24, left: 0, right: 0 },
        notifications: 'granted',
        sessionActive: true,
        powerSave: true,
      }),
    ).toEqual({
      pip: true,
      pipSupported: true,
      systemVolume: 9,
      systemMax: 15,
      insets: { top: 34, bottom: 24, left: 0, right: 0 },
      notifications: 'granted',
      sessionActive: true,
      powerSave: true,
    });
  });

  it('falls back to safe values for missing or bad fields', () => {
    expect(parseNativeState(null)).toEqual({
      pip: false,
      pipSupported: false,
      systemVolume: 0,
      systemMax: 0,
      insets: { top: 0, bottom: 0, left: 0, right: 0 },
      notifications: 'unknown',
      sessionActive: false,
      powerSave: false,
    });
    const s = parseNativeState({
      pip: 'yes',
      systemVolume: -3,
      insets: { top: 5000, left: Number.NaN },
      notifications: 'maybe',
    });
    expect(s.pip).toBe(false);
    expect(s.systemVolume).toBe(0);
    expect(s.insets).toEqual({ top: 200, bottom: 0, left: 0, right: 0 });
    expect(s.notifications).toBe('unknown');
  });
});

describe('parseNativeEvent', () => {
  it('accepts the events the phone sends', () => {
    expect(parseNativeEvent({ type: 'pip', active: true })).toEqual({ type: 'pip', active: true });
    expect(parseNativeEvent({ type: 'media_action', action: 'toggle_mute' })).toEqual({
      type: 'media_action',
      action: 'toggle_mute',
    });
    expect(parseNativeEvent({ type: 'noisy' })).toEqual({ type: 'noisy' });
    expect(parseNativeEvent({ type: 'focus', state: 'loss_transient' })).toEqual({
      type: 'focus',
      state: 'loss_transient',
    });
    expect(parseNativeEvent({ type: 'volume', level: 7, max: 15 })).toEqual({
      type: 'volume',
      level: 7,
      max: 15,
    });
    expect(parseNativeEvent({ type: 'insets', insets: { top: 30, bottom: 20 } })).toEqual({
      type: 'insets',
      insets: { top: 30, bottom: 20, left: 0, right: 0 },
    });
    expect(parseNativeEvent({ type: 'power_save', on: true })).toEqual({ type: 'power_save', on: true });
    expect(parseNativeEvent({ type: 'power_save' })).toEqual({ type: 'power_save', on: false });
    expect(parseNativeEvent({ type: 'notifications', state: 'granted' })).toEqual({
      type: 'notifications',
      state: 'granted',
    });
    expect(parseNativeEvent({ type: 'lifecycle', state: 'background' })).toEqual({
      type: 'lifecycle',
      state: 'background',
    });
  });

  it('drops anything unexpected', () => {
    expect(parseNativeEvent(null)).toBeNull();
    expect(parseNativeEvent('pip')).toBeNull();
    expect(parseNativeEvent({ type: 'play' })).toBeNull();
    expect(parseNativeEvent({ type: 'media_action', action: 'skip' })).toBeNull();
    expect(parseNativeEvent({ type: 'focus', state: 'maybe' })).toBeNull();
    expect(parseNativeEvent({ type: 'lifecycle', state: 'paused' })).toBeNull();
    expect(parseNativeEvent({ type: 'notifications', state: 'maybe' })).toBeNull();
    expect(parseNativeEvent({ type: 'notifications' })).toBeNull();
  });
});

describe('createNativeMedia', () => {
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('is a no-op outside the Android app', async () => {
    expect(onAndroidShell()).toBe(false);
    const m = createNativeMedia();
    expect(m).toBeInstanceOf(NoNativeMedia);
    expect(m.available).toBe(false);
    await expect(m.command({ type: 'get_state' })).resolves.toBeNull();
    const off = m.subscribe(() => undefined);
    expect(() => off()).not.toThrow();
  });

  it('the desktop app (Tauri without an Android user agent) is not the phone', () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    expect(onAndroidShell()).toBe(false);
  });
});

describe('parsers: out of range and wrong types', () => {
  it('clamps insets to 0…200 dp and ignores non-numbers', () => {
    expect(
      parseNativeState({ insets: { top: 500, bottom: -3, left: '8', right: Number.NaN } }).insets,
    ).toEqual({
      top: 200,
      bottom: 0,
      left: 0,
      right: 0,
    });
    expect(parseNativeEvent({ type: 'insets', insets: { top: Infinity } })).toEqual({
      type: 'insets',
      insets: { top: 0, bottom: 0, left: 0, right: 0 },
    });
  });

  it('never reports a negative volume', () => {
    expect(parseNativeEvent({ type: 'volume', level: -4, max: 'x' })).toEqual({
      type: 'volume',
      level: 0,
      max: 0,
    });
    expect(parseNativeState({ systemVolume: -1, systemMax: -15 })).toMatchObject({
      systemVolume: 0,
      systemMax: 0,
    });
  });

  it('drops events with wrong field types', () => {
    expect(parseNativeEvent({ type: 'media_action', action: 1 })).toBeNull();
    expect(parseNativeEvent({ type: 'focus' })).toBeNull();
    expect(parseNativeEvent([])).toBeNull();
  });
});

describe('NoNativeMedia', () => {
  it('is unavailable, answers null and never fails', async () => {
    const m = new NoNativeMedia();
    expect(m.available).toBe(false);
    expect(m.lastError).toBeNull();
    await expect(m.command({ type: 'set_system_volume', level: 3 })).resolves.toBeNull();
    expect(tauri.invoke).not.toHaveBeenCalled();
  });
});

describe('AndroidMedia (mocked shell)', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    tauri.invoke.mockReset();
    tauri.listen.mockReset();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    warn.mockRestore();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    vi.unstubAllGlobals();
  });

  it('is what the Android app gets', () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 16; SM-S948B) Mobile' });
    expect(onAndroidShell()).toBe(true);
    expect(createNativeMedia()).toBeInstanceOf(AndroidMedia);
  });

  it('a failed get_state probe makes it unavailable and says why', async () => {
    tauri.invoke.mockRejectedValue('The phone media plugin isn’t loaded');
    const m = new AndroidMedia();
    expect(m.available).toBe(true);
    await expect(m.command({ type: 'get_state' })).resolves.toBeNull();
    expect(m.available).toBe(false);
    expect(m.lastError).toBe('The phone media plugin isn’t loaded');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('get_state failed'));
  });

  it('a later failure is reported but keeps a plugin that answered', async () => {
    tauri.invoke.mockResolvedValueOnce({ systemMax: 15 }).mockRejectedValueOnce(new Error('busy'));
    const m = new AndroidMedia();
    await expect(m.command({ type: 'get_state' })).resolves.toMatchObject({ systemMax: 15 });
    await expect(m.command({ type: 'enter_pip' })).resolves.toBeNull();
    expect(m.available).toBe(true);
    expect(m.lastError).toBe('busy');
    tauri.invoke.mockResolvedValueOnce({});
    await m.command({ type: 'get_state' });
    expect(m.lastError).toBeNull();
  });

  it('sends a whole volume level within the phone range', async () => {
    tauri.invoke.mockResolvedValue({ systemVolume: 5, systemMax: 15 });
    const m = new AndroidMedia();
    await m.command({ type: 'get_state' });
    for (const [asked, sent] of [
      [6.6, 7],
      [-3, 0],
      [99, 15],
      [Number.NaN, 0],
    ]) {
      await m.command({ type: 'set_system_volume', level: asked! });
      expect(tauri.invoke).toHaveBeenLastCalledWith('mobile_media', {
        cmd: { type: 'set_system_volume', level: sent },
      });
    }
    expect(clampSystemVolume(40.2, null)).toBe(40);
    expect(clampSystemVolume(5000, 0)).toBe(1000);
  });

  it('a failing listen is caught (no unhandled rejection) and reported', async () => {
    tauri.listen.mockRejectedValue(new Error('event.listen not allowed'));
    const m = new AndroidMedia();
    const off = m.subscribe(() => undefined);
    await new Promise((r) => setTimeout(r, 0));
    expect(m.lastError).toBe('event.listen not allowed');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no phone events'));
    expect(() => off()).not.toThrow();
  });

  it('delivers valid events and drops bad ones; unsubscribing stops the listener', async () => {
    let emit: (e: { payload: unknown }) => void = () => undefined;
    const unlisten = vi.fn();
    tauri.listen.mockImplementation(async (_name, cb) => {
      emit = cb;
      return unlisten;
    });
    const got: unknown[] = [];
    const off = new AndroidMedia().subscribe((e) => got.push(e));
    await new Promise((r) => setTimeout(r, 0));
    emit({ payload: { type: 'noisy' } });
    emit({ payload: { type: 'skip' } });
    expect(got).toEqual([{ type: 'noisy' }]);
    off();
    expect(unlisten).toHaveBeenCalled();
  });
});

describe('androidUpdate (mocked shell)', () => {
  beforeEach(() => {
    tauri.invoke.mockReset();
    tauri.listen.mockReset();
  });

  it('calls the Android update commands by name with their arguments', async () => {
    tauri.invoke.mockResolvedValue(true);
    await androidUpdate.check();
    expect(tauri.invoke).toHaveBeenLastCalledWith('android_check_app_update');
    // The shell downloads the APK its own check pinned; the webview passes nothing (Dec6-E2).
    await androidUpdate.download();
    expect(tauri.invoke).toHaveBeenLastCalledWith('android_download_app_update');
    await androidUpdate.install('/cache/updates/update.apk');
    expect(tauri.invoke).toHaveBeenLastCalledWith('android_install_app_update', {
      path: '/cache/updates/update.apk',
    });
    await expect(androidUpdate.canInstall()).resolves.toBe(true);
    expect(tauri.invoke).toHaveBeenLastCalledWith('android_can_install_packages');
    await androidUpdate.openPermissionSettings();
    expect(tauri.invoke).toHaveBeenLastCalledWith('android_open_install_permission_settings');
  });

  it('forwards download progress payloads', async () => {
    let emit: (e: { payload: unknown }) => void = () => undefined;
    const unlisten = vi.fn();
    tauri.listen.mockImplementation(async (_name, cb) => {
      emit = cb;
      return unlisten;
    });
    const got: unknown[] = [];
    const off = await androidUpdate.onProgress((p) => got.push(p));
    expect(tauri.listen).toHaveBeenCalledWith('android-update-download-progress', expect.any(Function));
    emit({ payload: { downloaded: 10, total: 100 } });
    expect(got).toEqual([{ downloaded: 10, total: 100 }]);
    off();
    expect(unlisten).toHaveBeenCalled();
  });
});
