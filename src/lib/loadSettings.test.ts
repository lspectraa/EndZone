import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../bridge/types';
import type { Settings } from '../types';
import { loadSettings, SETTINGS_RETRY_MS, SETTINGS_TELL_AFTER } from './loadSettings';

const ESPN: Settings = { ...DEFAULT_SETTINGS, dataAdapter: 'espn', espnPersonalUseAck: true };
const NOT_MANAGED = new Error('state not managed for field `state` on command `get_settings`');

describe('loadSettings', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('asks again after the shell was not ready, and says nothing about it', async () => {
    const getSettings = vi.fn().mockRejectedValueOnce(NOT_MANAGED).mockResolvedValue(ESPN);
    const loaded = vi.fn();
    const problem = vi.fn();
    loadSettings({ getSettings }, loaded, problem);
    await vi.advanceTimersByTimeAsync(0);
    expect(loaded).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SETTINGS_RETRY_MS[0]!);
    expect(loaded).toHaveBeenCalledExactlyOnceWith(ESPN);
    expect(problem).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getSettings).toHaveBeenCalledTimes(2);
  });

  it('tells the user once when it keeps failing, and still gets there', async () => {
    const getSettings = vi.fn().mockRejectedValue(NOT_MANAGED);
    const loaded = vi.fn();
    const problem = vi.fn();
    loadSettings({ getSettings }, loaded, problem);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(getSettings.mock.calls.length).toBeGreaterThan(SETTINGS_TELL_AFTER);
    expect(problem).toHaveBeenCalledExactlyOnceWith(NOT_MANAGED.message);
    getSettings.mockResolvedValue(ESPN);
    await vi.advanceTimersByTimeAsync(SETTINGS_RETRY_MS.at(-1)!);
    expect(loaded).toHaveBeenCalledExactlyOnceWith(ESPN);
  });

  it('stops when the app goes away', async () => {
    const getSettings = vi.fn().mockRejectedValue(NOT_MANAGED);
    const stop = loadSettings({ getSettings }, vi.fn(), vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getSettings).toHaveBeenCalledTimes(1);
  });
});
