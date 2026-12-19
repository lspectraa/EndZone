import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONNECT_QUIET_MS, connectNoticeHidden, useConnectQuiet } from './connectQuiet';

describe('connect notice quiet', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('hides only a connection failure, and only until the quiet ends', () => {
    const start = 1_000_000;
    const until = start + CONNECT_QUIET_MS;
    expect(connectNoticeHidden('offline', start + 1, until)).toBe(true);
    expect(connectNoticeHidden('offline', until - 1, until)).toBe(true);
    expect(connectNoticeHidden('offline', until, until)).toBe(false);
    expect(connectNoticeHidden('adapter_error', start + 1, until)).toBe(false);
    expect(connectNoticeHidden('rate_limited', start + 1, until)).toBe(false);
    expect(connectNoticeHidden(undefined, start + 1, until)).toBe(false);
    expect(CONNECT_QUIET_MS).toBe(30_000);
  });

  it('stays dismissed for 30 seconds after Retry now, then can return', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T00:00:00Z'));
    const { result } = renderHook(() => useConnectQuiet());
    expect(result.current.hidden('offline')).toBe(false);
    act(() => result.current.dismiss());
    expect(result.current.hidden('offline')).toBe(true);
    expect(result.current.hidden('adapter_error')).toBe(false);
    act(() => {
      vi.advanceTimersByTime(CONNECT_QUIET_MS - 1);
    });
    expect(result.current.hidden('offline')).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.hidden('offline')).toBe(false);
  });
});
