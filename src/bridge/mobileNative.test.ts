import { afterEach, describe, expect, it } from 'vitest';
import {
  createNativeMedia,
  NoNativeMedia,
  onAndroidShell,
  parseNativeEvent,
  parseNativeState,
} from './mobileNative';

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
      }),
    ).toEqual({
      pip: true,
      pipSupported: true,
      systemVolume: 9,
      systemMax: 15,
      insets: { top: 34, bottom: 24, left: 0, right: 0 },
      notifications: 'granted',
      sessionActive: true,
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
