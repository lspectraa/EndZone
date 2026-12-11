import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APP_VERSION,
  checkForAppUpdate,
  dismissPendingUpdate,
  downloadAndInstallPendingUpdate,
  getAppPackageVersion,
  needsInstallPermission,
  openInstallPermissionSettings,
  relaunchAppAfterUpdate,
  UPDATE_CHECK_TIMEOUT_MS,
  withTimeout,
} from './updater';
import { SIMULATE_UPDATE_KEY } from './platform';
import packageJson from '../../package.json';

// No network: the plugin APIs and the shell are mocked.
const mocks = vi.hoisted(() => ({
  check: vi.fn<() => Promise<unknown>>(),
  relaunch: vi.fn<() => Promise<void>>(),
  invoke: vi.fn<(cmd: string, args?: unknown) => Promise<unknown>>(),
  listen: vi.fn<(event: string, cb: (e: { payload: unknown }) => void) => Promise<() => void>>(),
}));
vi.mock('@tauri-apps/plugin-updater', () => ({ check: mocks.check }));
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: mocks.relaunch }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }));

const WINDOWS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 16; SM-S948B) AppleWebKit/537.36 Mobile';
const LINUX_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';

function inApp(userAgent: string) {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  vi.stubGlobal('navigator', { userAgent });
}

type DownloadCb = (event: { event: string; data?: Record<string, number> }) => void;

/** A fake `Update` from the plugin. */
function fakeUpdate(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    version: '0.2.0',
    currentVersion: '0.1.0',
    body: 'Faster director cuts.',
    date: '2026-12-06T00:00:00Z',
    downloadAndInstall: vi.fn(async (cb: DownloadCb) => {
      cb({ event: 'Started', data: { contentLength: 1000 } });
      cb({ event: 'Progress', data: { chunkLength: 400 } });
      cb({ event: 'Progress', data: { chunkLength: 600 } });
      cb({ event: 'Finished' });
    }),
    close: vi.fn(async () => undefined),
    ...overrides,
  };
}

beforeEach(() => {
  mocks.check.mockReset();
  mocks.relaunch.mockReset();
  mocks.invoke.mockReset();
  mocks.listen.mockReset();
  mocks.listen.mockResolvedValue(() => undefined);
});

afterEach(() => {
  dismissPendingUpdate();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  localStorage.removeItem(SIMULATE_UPDATE_KEY);
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// ---- Ported from Texture Manager 2 (src/services/tauriUpdater.test.ts) ----

describe('withTimeout', () => {
  it('resolves when promise resolves before timeout', async () => {
    await expect(withTimeout(Promise.resolve('success'), 1000, 'timed out')).resolves.toBe('success');
  });

  it('rejects when promise rejects before timeout', async () => {
    await expect(withTimeout(Promise.reject(new Error('original error')), 1000, 'timed out')).rejects.toThrow(
      'original error',
    );
  });

  it('rejects with timeout message when promise exceeds timeout', async () => {
    vi.useFakeTimers();
    const neverResolves = new Promise(() => undefined);
    const timeoutPromise = withTimeout(neverResolves, 500, 'Operation timed out');
    vi.advanceTimersByTime(501);
    await expect(timeoutPromise).rejects.toThrow('Operation timed out');
  });
});

describe('outside the installed app', () => {
  it('returns unsupported status', async () => {
    await expect(checkForAppUpdate()).resolves.toEqual({ status: 'unsupported' });
    expect(mocks.check).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('returns the package version', async () => {
    const version = await getAppPackageVersion();
    expect(version).toBe(packageJson.version);
    expect(APP_VERSION).toBe(packageJson.version);
  });
});

describe('simulated update mode', () => {
  it('returns a simulated available update when ?simulateUpdate=1 is set', async () => {
    window.history.replaceState(null, '', '/?simulateUpdate=1');
    const result = await checkForAppUpdate();
    expect(result.status).toBe('available');
    if (result.status === 'available') {
      expect(result.update.notes).toContain('Simulated update');
      expect(result.update.currentVersion).toBe(APP_VERSION);
    }
  });

  it('localStorage turns it on too, the fake download reports progress and nothing relaunches', async () => {
    vi.useFakeTimers();
    localStorage.setItem(SIMULATE_UPDATE_KEY, '1');
    const result = await checkForAppUpdate();
    expect(result.status).toBe('available');
    const seen: number[] = [];
    const done = downloadAndInstallPendingUpdate((p) => seen.push(p.downloaded));
    await vi.advanceTimersByTimeAsync(12 * 80);
    await done;
    expect(seen.at(-1)).toBe(4_000_000);
    await relaunchAppAfterUpdate();
    expect(mocks.relaunch).not.toHaveBeenCalled();
  });
});

describe('Android update checks', () => {
  beforeEach(() => inApp(ANDROID_UA));

  it('returns the available update when android_check_app_update finds a newer version', async () => {
    mocks.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'android_check_app_update')
        return {
          status: 'available',
          currentVersion: '0.4.0',
          version: '0.4.1',
          notes: 'Test notes',
          date: '2026-09-06T00:00:00Z',
          url: 'https://github.com/lspectraa/EndZone/releases/download/v0.4.1/EndZone-0.4.1-android-aarch64.apk',
          sha256: 'e'.repeat(64),
        };
      throw new Error(`Unhandled command: ${cmd}`);
    });
    const result = await checkForAppUpdate();
    expect(result).toEqual({
      status: 'available',
      update: {
        version: '0.4.1',
        currentVersion: '0.4.0',
        notes: 'Test notes',
        date: '2026-09-06T00:00:00Z',
      },
    });
    // Mobile skip: the desktop plugin is never asked on Android.
    expect(mocks.check).not.toHaveBeenCalled();
  });

  it('returns upToDate when the app is up to date', async () => {
    mocks.invoke.mockResolvedValue({ status: 'upToDate', currentVersion: '0.4.1' });
    await expect(checkForAppUpdate()).resolves.toEqual({ status: 'upToDate', currentVersion: '0.4.1' });
  });

  it('a release without an Android build is noBuild, not an error (Dec7-E2)', async () => {
    mocks.invoke.mockResolvedValue({ status: 'noBuild', currentVersion: '0.4.1' });
    await expect(checkForAppUpdate()).resolves.toEqual({ status: 'noBuild', currentVersion: '0.4.1' });
    await expect(downloadAndInstallPendingUpdate()).rejects.toThrow('No pending update');
  });

  it('returns an error status with the message when the check fails', async () => {
    mocks.invoke.mockRejectedValue(new Error('Failed to fetch update manifest: network unreachable'));
    const result = await checkForAppUpdate();
    expect(result.status).toBe('error');
    if (result.status === 'error') {
      expect(result.message).toContain('network unreachable');
      expect(result.currentVersion).toBe(APP_VERSION);
    }
  });

  it('times out after 25 s', async () => {
    vi.useFakeTimers();
    mocks.invoke.mockReturnValue(new Promise(() => undefined));
    const pending = checkForAppUpdate();
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TIMEOUT_MS + 1);
    const result = await pending;
    expect(result.status).toBe('error');
    if (result.status === 'error') expect(result.message).toContain('timed out');
  });
});

// ---- EndZone additions: the desktop path and the Android install flow ----

describe('desktop update checks (Tauri updater plugin)', () => {
  beforeEach(() => inApp(WINDOWS_UA));

  it('no update gives upToDate with the current version', async () => {
    mocks.check.mockResolvedValue(null);
    await expect(checkForAppUpdate()).resolves.toEqual({ status: 'upToDate', currentVersion: APP_VERSION });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('an update maps to available, with the release body as the notes', async () => {
    mocks.check.mockResolvedValue(fakeUpdate());
    await expect(checkForAppUpdate()).resolves.toEqual({
      status: 'available',
      update: {
        version: '0.2.0',
        currentVersion: '0.1.0',
        notes: 'Faster director cuts.',
        date: '2026-12-06T00:00:00Z',
      },
    });
  });

  it('offline: a failed request is an error with the message and the current version', async () => {
    mocks.check.mockRejectedValue(
      new Error('error sending request for url (https://github.com/…/latest.json)'),
    );
    const result = await checkForAppUpdate();
    expect(result).toEqual({
      status: 'error',
      message: 'error sending request for url (https://github.com/…/latest.json)',
      currentVersion: APP_VERSION,
    });
  });

  it('a check that never answers times out after 25 s', async () => {
    vi.useFakeTimers();
    mocks.check.mockReturnValue(new Promise(() => undefined));
    const pending = checkForAppUpdate();
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TIMEOUT_MS - 1);
    let settled = false;
    void pending.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    await expect(pending).resolves.toMatchObject({
      status: 'error',
      message: 'Update check timed out. Please check your network connection.',
    });
  });

  it('download and install reports Started / Progress / Finished as progress, then relaunches', async () => {
    const update = fakeUpdate();
    mocks.check.mockResolvedValue(update);
    await checkForAppUpdate();
    const seen: unknown[] = [];
    await downloadAndInstallPendingUpdate((p) => seen.push(p));
    expect(seen).toEqual([
      { downloaded: 0, total: 1000 },
      { downloaded: 400, total: 1000 },
      { downloaded: 1000, total: 1000 },
      { downloaded: 1000, total: 1000 },
    ]);
    expect(update.downloadAndInstall).toHaveBeenCalledTimes(1);
    await relaunchAppAfterUpdate();
    expect(mocks.relaunch).toHaveBeenCalledTimes(1);
  });

  it('saves the learned state before an install or relaunch exits the app (Dec6-E7)', async () => {
    const update = fakeUpdate();
    mocks.check.mockResolvedValue(update);
    mocks.invoke.mockResolvedValue(null);
    await checkForAppUpdate();
    await downloadAndInstallPendingUpdate();
    const saves = () => mocks.invoke.mock.calls.filter(([cmd]) => cmd === 'save_state_now');
    expect(saves()).toEqual([['save_state_now', undefined]]);
    const [firstSave] = mocks.invoke.mock.invocationCallOrder;
    expect(firstSave).toBeLessThan(update.downloadAndInstall.mock.invocationCallOrder[0]!);
    await relaunchAppAfterUpdate();
    expect(saves()).toHaveLength(2);
    expect(mocks.invoke.mock.invocationCallOrder[1]).toBeLessThan(
      mocks.relaunch.mock.invocationCallOrder[0]!,
    );
  });

  it('a failed save never blocks the update', async () => {
    const update = fakeUpdate();
    mocks.check.mockResolvedValue(update);
    mocks.invoke.mockRejectedValue(new Error('save failed'));
    await checkForAppUpdate();
    await downloadAndInstallPendingUpdate();
    expect(update.downloadAndInstall).toHaveBeenCalledTimes(1);
    await relaunchAppAfterUpdate();
    expect(mocks.relaunch).toHaveBeenCalledTimes(1);
  });

  it('an unknown size reports a null total', async () => {
    const update = fakeUpdate({
      downloadAndInstall: vi.fn(async (cb: DownloadCb) => {
        cb({ event: 'Started', data: {} });
        cb({ event: 'Progress', data: { chunkLength: 10 } });
      }),
    });
    mocks.check.mockResolvedValue(update);
    await checkForAppUpdate();
    const seen: unknown[] = [];
    await downloadAndInstallPendingUpdate((p) => seen.push(p));
    expect(seen).toEqual([
      { downloaded: 0, total: null },
      { downloaded: 10, total: null },
    ]);
  });

  it('without a pending update, install throws', async () => {
    await expect(downloadAndInstallPendingUpdate()).rejects.toThrow('No pending update is ready to install.');
  });

  it('"Later" closes the pending update resource', async () => {
    const update = fakeUpdate();
    mocks.check.mockResolvedValue(update);
    await checkForAppUpdate();
    dismissPendingUpdate();
    expect(update.close).toHaveBeenCalledTimes(1);
    await expect(downloadAndInstallPendingUpdate()).rejects.toThrow('No pending update');
  });

  it('a new check releases the previous update', async () => {
    const first = fakeUpdate();
    mocks.check.mockResolvedValueOnce(first).mockResolvedValueOnce(null);
    await checkForAppUpdate();
    await checkForAppUpdate();
    expect(first.close).toHaveBeenCalledTimes(1);
  });

  it('the phone UI forced on the desktop app (?mobile=1) still uses the desktop updater', async () => {
    window.history.replaceState(null, '', '/?mobile=1');
    mocks.check.mockResolvedValue(null);
    await checkForAppUpdate();
    expect(mocks.check).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('Linux has no release build: noBuild, and the plugin is never asked (Dec6-E8)', async () => {
    inApp(LINUX_UA);
    await expect(checkForAppUpdate()).resolves.toEqual({ status: 'noBuild', currentVersion: APP_VERSION });
    expect(mocks.check).not.toHaveBeenCalled();
    await expect(downloadAndInstallPendingUpdate()).rejects.toThrow('No pending update');
  });

  it('macOS still asks the updater plugin', async () => {
    inApp(MAC_UA);
    mocks.check.mockResolvedValue(null);
    await expect(checkForAppUpdate()).resolves.toEqual({ status: 'upToDate', currentVersion: APP_VERSION });
    expect(mocks.check).toHaveBeenCalledTimes(1);
  });

  it('install permission is an Android thing only', async () => {
    await expect(needsInstallPermission()).resolves.toBe(false);
    await openInstallPermissionSettings();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});

describe('Android install flow', () => {
  const AVAILABLE = {
    status: 'available',
    currentVersion: '0.1.0',
    version: '0.2.0',
    notes: null,
    date: null,
  };
  beforeEach(() => inApp(ANDROID_UA));

  it('downloads with progress, installs the verified APK and never relaunches in-app', async () => {
    let emit: (e: { payload: unknown }) => void = () => undefined;
    const unlisten = vi.fn();
    mocks.listen.mockImplementation(async (_event, cb) => {
      emit = cb;
      return unlisten;
    });
    mocks.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'android_check_app_update') return AVAILABLE;
      if (cmd === 'android_download_app_update') {
        emit({ payload: { downloaded: 5, total: 10 } });
        return { path: '/data/cache/updates/update.apk' };
      }
      if (cmd === 'android_install_app_update') return null;
      throw new Error(cmd);
    });
    await checkForAppUpdate();
    const seen: unknown[] = [];
    await downloadAndInstallPendingUpdate((p) => seen.push(p));
    expect(seen).toEqual([{ downloaded: 5, total: 10 }]);
    // The shell downloads what its own check found: no URL or hash from the webview (Dec6-E2).
    const download = mocks.invoke.mock.calls.filter(([cmd]) => cmd === 'android_download_app_update');
    expect(download).toEqual([['android_download_app_update']]);
    expect(mocks.invoke).toHaveBeenCalledWith('android_install_app_update', {
      path: '/data/cache/updates/update.apk',
    });
    expect(unlisten).toHaveBeenCalled();
    await relaunchAppAfterUpdate();
    expect(mocks.relaunch).not.toHaveBeenCalled();
  });

  it('backing out of the system installer leaves the update ready to install again (Dec6-E3)', async () => {
    mocks.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'android_check_app_update') return AVAILABLE;
      if (cmd === 'android_download_app_update') return { path: '/data/cache/updates/update.apk' };
      if (cmd === 'android_install_app_update') return null;
      throw new Error(cmd);
    });
    await checkForAppUpdate();
    await downloadAndInstallPendingUpdate();
    // `install` resolved when the installer opened; the user cancelled it and taps install again.
    await expect(downloadAndInstallPendingUpdate()).resolves.toBeUndefined();
    const installs = mocks.invoke.mock.calls.filter(([cmd]) => cmd === 'android_install_app_update');
    expect(installs).toHaveLength(2);
    dismissPendingUpdate();
    await expect(downloadAndInstallPendingUpdate()).rejects.toThrow('No pending update');
  });

  it('a checksum mismatch becomes INTEGRITY_FAILED', async () => {
    mocks.invoke.mockImplementation(async (cmd) => {
      if (cmd === 'android_check_app_update') return AVAILABLE;
      throw new Error('SHA-256 mismatch: the download is not the published APK');
    });
    await checkForAppUpdate();
    await expect(downloadAndInstallPendingUpdate()).rejects.toThrow('INTEGRITY_FAILED');
  });

  it('asks whether EndZone may install packages, and opens the settings page', async () => {
    mocks.invoke.mockImplementation(async (cmd) => (cmd === 'android_can_install_packages' ? false : null));
    await expect(needsInstallPermission()).resolves.toBe(true);
    await openInstallPermissionSettings();
    expect(mocks.invoke).toHaveBeenCalledWith('android_open_install_permission_settings');
  });

  it('a failing permission probe does not block the install', async () => {
    mocks.invoke.mockRejectedValue(new Error('plugin not loaded'));
    await expect(needsInstallPermission()).resolves.toBe(false);
  });
});
