import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockBridge } from '../test/fixtures';
import type { LinearChannel } from '../types';
import { useLinearChannels } from './useLinearChannels';

const addons = [{ url: 'https://addon.example.org/manifest.json' }];
const ch: LinearChannel = {
  id: 'hn',
  type: 'tv',
  name: 'Harbor Network',
  description: '',
  manifestUrl: 'https://addon.example.org/manifest.json',
};

describe('useLinearChannels (2026-12-12 audit E5)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('pulls nothing while disabled, once when enabled, and keeps the list when disabled again', async () => {
    const bridge = mockBridge();
    const list = vi.mocked(bridge.listLinearChannels);
    list.mockResolvedValue([ch]);
    const { result, rerender } = renderHook(({ on }) => useLinearChannels(bridge, addons, on), {
      initialProps: { on: false },
    });
    await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
    expect(list).not.toHaveBeenCalled();
    expect(result.current).toEqual([]);

    rerender({ on: true });
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(list).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual([ch]);
    await act(async () => void (await vi.advanceTimersByTimeAsync(4000)));
    expect(list).toHaveBeenCalledTimes(2);

    rerender({ on: false });
    await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
    expect(list).toHaveBeenCalledTimes(2);
    expect(result.current).toEqual([ch]);
  });

  it('never pulls without a saved add-on', async () => {
    const bridge = mockBridge();
    renderHook(() => useLinearChannels(bridge, [], true));
    await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
    expect(bridge.listLinearChannels).not.toHaveBeenCalled();
  });
});
