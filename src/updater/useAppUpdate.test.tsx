import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTO_CHECK_DELAY_MS, useAppUpdate } from './useAppUpdate';
import type { UpdateCheckResult } from './updater';

const mocks = vi.hoisted(() => ({
  checkForAppUpdate: vi.fn<() => Promise<UpdateCheckResult>>(),
}));
vi.mock('./updater', () => ({
  APP_VERSION: '0.1.0',
  checkForAppUpdate: mocks.checkForAppUpdate,
}));

const AVAILABLE: UpdateCheckResult = {
  status: 'available',
  update: { version: '0.2.0', currentVersion: '0.1.0', notes: null, date: null },
};

function inApp() {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.checkForAppUpdate.mockReset();
  mocks.checkForAppUpdate.mockResolvedValue({ status: 'upToDate', currentVersion: '0.1.0' });
});

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  localStorage.removeItem('endzone.simulateUpdate');
  vi.useRealTimers();
});

describe('launch check', () => {
  it('runs once, 1500 ms after settings load, and never again', async () => {
    inApp();
    const { rerender } = renderHook(({ ready }) => useAppUpdate({ ready }), {
      initialProps: { ready: false },
    });
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(mocks.checkForAppUpdate).not.toHaveBeenCalled();

    rerender({ ready: true });
    await act(() => vi.advanceTimersByTimeAsync(AUTO_CHECK_DELAY_MS - 1));
    expect(mocks.checkForAppUpdate).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(mocks.checkForAppUpdate).toHaveBeenCalledTimes(1);

    // No interval.
    await act(() => vi.advanceTimersByTimeAsync(60 * 60 * 1000));
    expect(mocks.checkForAppUpdate).toHaveBeenCalledTimes(1);
  });

  it('a plain browser does not check (unless simulating)', async () => {
    renderHook(() => useAppUpdate({ ready: true }));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(mocks.checkForAppUpdate).not.toHaveBeenCalled();
  });

  it('simulate mode checks in a plain browser', async () => {
    localStorage.setItem('endzone.simulateUpdate', '1');
    renderHook(() => useAppUpdate({ ready: true }));
    await act(() => vi.advanceTimersByTimeAsync(AUTO_CHECK_DELAY_MS));
    expect(mocks.checkForAppUpdate).toHaveBeenCalledTimes(1);
  });

  it('unmounting before 1500 ms cancels the check', async () => {
    inApp();
    const { unmount } = renderHook(() => useAppUpdate({ ready: true }));
    unmount();
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(mocks.checkForAppUpdate).not.toHaveBeenCalled();
  });

  it('a silent check that fails says nothing', async () => {
    inApp();
    mocks.checkForAppUpdate.mockResolvedValue({
      status: 'error',
      message: 'offline',
      currentVersion: '0.1.0',
    });
    const { result } = renderHook(() => useAppUpdate({ ready: true }));
    await act(() => vi.advanceTimersByTimeAsync(AUTO_CHECK_DELAY_MS));
    expect(mocks.checkForAppUpdate).toHaveBeenCalledTimes(1);
    expect(result.current.statusMessage).toBeNull();
    expect(result.current.statusTone).toBeNull();
    expect(result.current.bannerVisible).toBe(false);
  });
});

describe('manual check', () => {
  it('shows "Checking…" and then the up-to-date line', async () => {
    let answer: (r: UpdateCheckResult) => void = () => undefined;
    mocks.checkForAppUpdate.mockReturnValue(new Promise((r) => (answer = r)));
    const { result } = renderHook(() => useAppUpdate({ ready: false }));
    let run: Promise<void> = Promise.resolve();
    act(() => {
      run = result.current.runCheck();
    });
    expect(result.current.checkBusy).toBe(true);
    expect(result.current.statusMessage).toBe('Checking…');
    expect(result.current.statusTone).toBe('info');
    await act(async () => {
      answer({ status: 'upToDate', currentVersion: '0.1.4' });
      await run;
    });
    expect(result.current.checkBusy).toBe(false);
    expect(result.current.statusMessage).toBe('You are on the latest version (v0.1.4).');
    expect(result.current.statusTone).toBe('success');
    expect(result.current.currentVersion).toBe('0.1.4');
  });

  it('a manual error says why', async () => {
    mocks.checkForAppUpdate.mockResolvedValue({
      status: 'error',
      message: 'error sending request for url',
      currentVersion: '0.1.0',
    });
    const { result } = renderHook(() => useAppUpdate({ ready: false }));
    await act(() => result.current.runCheck({ silent: false }));
    expect(result.current.statusMessage).toBe('Could not check for updates. error sending request for url');
    expect(result.current.statusTone).toBe('danger');
  });

  it('a thrown error is reported the same way', async () => {
    mocks.checkForAppUpdate.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useAppUpdate({ ready: false }));
    await act(() => result.current.runCheck());
    expect(result.current.statusMessage).toBe('Could not check for updates. boom');
  });

  it('outside the app it says checks need the installed app', async () => {
    mocks.checkForAppUpdate.mockResolvedValue({ status: 'unsupported' });
    const { result } = renderHook(() => useAppUpdate({ ready: false }));
    await act(() => result.current.runCheck());
    expect(result.current.statusMessage).toBe('Update checks require the installed app.');
    expect(result.current.statusTone).toBe('warning');
  });

  it('no build for this platform is information, not an error (Dec6-E8, Dec7-E2)', async () => {
    mocks.checkForAppUpdate.mockResolvedValue({ status: 'noBuild', currentVersion: '0.1.0' });
    const { result } = renderHook(() => useAppUpdate({ ready: false }));
    await act(() => result.current.runCheck({ silent: false }));
    expect(result.current.statusMessage).toBe(
      'No update is published for this device yet (you have v0.1.0).',
    );
    expect(result.current.statusMessage).not.toContain('Could not check for updates');
    expect(result.current.statusTone).toBe('info');
    expect(result.current.bannerVisible).toBe(false);
  });

  it('an update shows the banner; Later hides it; a later check that finds it shows it again', async () => {
    mocks.checkForAppUpdate.mockResolvedValue(AVAILABLE);
    const { result } = renderHook(() => useAppUpdate({ ready: false }));
    await act(() => result.current.runCheck());
    expect(result.current.bannerVisible).toBe(true);
    expect(result.current.availableUpdate?.version).toBe('0.2.0');
    expect(result.current.statusMessage).toBe('Version 0.2.0 is available (you have v0.1.0).');
    act(() => result.current.dismissBanner());
    expect(result.current.bannerVisible).toBe(false);
    await act(() => result.current.runCheck());
    expect(result.current.bannerVisible).toBe(true);
  });

  it('a second check while one runs is ignored', async () => {
    let answer: (r: UpdateCheckResult) => void = () => undefined;
    mocks.checkForAppUpdate.mockReturnValue(new Promise((r) => (answer = r)));
    const { result } = renderHook(() => useAppUpdate({ ready: false }));
    let first: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.runCheck();
      void result.current.runCheck();
    });
    expect(mocks.checkForAppUpdate).toHaveBeenCalledTimes(1);
    await act(async () => {
      answer(AVAILABLE);
      await first;
    });
  });
});
