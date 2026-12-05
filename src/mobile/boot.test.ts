import { afterEach, describe, expect, it } from 'vitest';
import { chooseUi, isMobileUi, UI_KEY, type BootEnv } from './boot';

const ANDROID =
  'Mozilla/5.0 (Linux; Android 16; SM-S948B) AppleWebKit/537.36 Chrome/142.0 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/142.0 Safari/537.36';
const env = (over: Partial<BootEnv> = {}): BootEnv => ({
  search: '',
  userAgent: DESKTOP,
  tauri: false,
  stored: null,
  ...over,
});

describe('chooseUi', () => {
  it('boots the phone UI in the Android app and the desktop UI everywhere else', () => {
    expect(chooseUi(env({ tauri: true, userAgent: ANDROID }))).toEqual({ ui: 'mobile', remember: null });
    expect(chooseUi(env({ tauri: true }))).toEqual({ ui: 'desktop', remember: null });
    // A phone browser on the dev server is not the app: desktop unless asked.
    expect(chooseUi(env({ userAgent: ANDROID }))).toEqual({ ui: 'desktop', remember: null });
  });

  it('?mobile=1 and ?mobile=0 force a UI and remember it', () => {
    expect(chooseUi(env({ search: '?mobile=1' }))).toEqual({ ui: 'mobile', remember: 'mobile' });
    expect(chooseUi(env({ search: '?mobile=0', tauri: true, userAgent: ANDROID }))).toEqual({
      ui: 'desktop',
      remember: 'desktop',
    });
  });

  it('a stored choice holds until the URL changes it, and ?mobile=auto clears it', () => {
    expect(chooseUi(env({ stored: 'mobile' }))).toEqual({ ui: 'mobile', remember: null });
    expect(chooseUi(env({ stored: 'mobile', search: '?mobile=0' }))).toEqual({
      ui: 'desktop',
      remember: 'desktop',
    });
    expect(chooseUi(env({ stored: 'mobile', search: '?mobile=auto' }))).toEqual({
      ui: 'desktop',
      remember: 'clear',
    });
    // Junk in storage is ignored.
    expect(chooseUi(env({ stored: 'tablet' }))).toEqual({ ui: 'desktop', remember: null });
  });
});

describe('isMobileUi', () => {
  afterEach(() => {
    localStorage.removeItem(UI_KEY);
    window.history.replaceState(null, '', '/');
  });

  it('applies the URL switch to localStorage', () => {
    window.history.replaceState(null, '', '/?mobile=1');
    expect(isMobileUi()).toBe(true);
    expect(localStorage.getItem(UI_KEY)).toBe('mobile');
    window.history.replaceState(null, '', '/');
    expect(isMobileUi()).toBe(true);
    window.history.replaceState(null, '', '/?mobile=auto');
    expect(isMobileUi()).toBe(false);
    expect(localStorage.getItem(UI_KEY)).toBeNull();
  });
});
