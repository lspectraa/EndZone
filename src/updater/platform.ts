/**
 * Runtime checks for the updater (Texture Manager 2's `src/utils/platform.ts`, the parts the
 * updater uses).
 *
 * These are **OS** checks, not the UI choice: `?mobile=1` can show the phone UI in the desktop
 * app (`src/mobile/boot.ts`), and that app must still use the desktop updater.
 */
import { inTauri } from '../bridge';
import { onAndroidShell } from '../bridge/mobileNative';

/** localStorage key for simulate mode (TM2: `tmSimulateUpdate`). */
export const SIMULATE_UPDATE_KEY = 'endzone.simulateUpdate';

/** The installed app (desktop or Android), not a plain browser. */
export const isTauriRuntime = (): boolean => inTauri();

/** The Android app (Tauri internals plus an Android WebView user agent). */
export const isAndroidPlatform = (): boolean => onAndroidShell();

/** The installed desktop app (Windows, macOS, Linux). */
export const isDesktopPlatform = (): boolean => isTauriRuntime() && !isAndroidPlatform();

/**
 * The desktop app on Linux. Releases carry no Linux build yet (docs/RELEASING.md), so
 * `latest.json` has nothing for it and the updater plugin would only fail (Dec 6 audit, E8).
 */
export const isLinuxDesktop = (): boolean => {
  if (!isDesktopPlatform()) return false;
  const ua = typeof navigator !== 'undefined' ? (navigator.userAgent ?? '') : '';
  return /\b(Linux|X11)\b/.test(ua) && !/Android|CrOS/i.test(ua);
};

function queryParam(name: string): string | null {
  const search = typeof window !== 'undefined' ? (window.location?.search ?? '') : '';
  return new URLSearchParams(search).get(name);
}

/** Dev/test: `?simulateUpdate=1` or `localStorage['endzone.simulateUpdate'] = '1'` fakes an available update. */
export const isSimulateUpdateEnabled = (): boolean => {
  const value = queryParam('simulateUpdate')?.trim().toLowerCase();
  if (value === '1' || value === 'true' || value === 'yes') {
    return true;
  }
  try {
    const stored = globalThis.localStorage?.getItem(SIMULATE_UPDATE_KEY)?.trim().toLowerCase();
    return stored === '1' || stored === 'true' || stored === 'yes';
  } catch {
    return false;
  }
};

/** Settings › Updates shows in the installed app or in simulate mode (TM2's `SettingsToolPanel`). */
export const updatesShown = (): boolean => isTauriRuntime() || isSimulateUpdateEnabled();
