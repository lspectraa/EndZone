import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTO_HIDE_MS, useAutoHide } from './useAutoHide';

describe('useAutoHide', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('hides about 4 s after the last touch', () => {
    const { result } = renderHook(() => useAutoHide({ enabled: true, holdOpen: false }));
    expect(AUTO_HIDE_MS).toBe(4000);
    expect(result.current.up).toBe(true);
    act(() => vi.advanceTimersByTime(3000));
    act(() => void result.current.touch());
    act(() => vi.advanceTimersByTime(3000));
    expect(result.current.up).toBe(true);
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.up).toBe(false);
  });

  it('a tap on hidden controls only reveals them', () => {
    const { result } = renderHook(() => useAutoHide({ enabled: true, holdOpen: false }));
    act(() => vi.advanceTimersByTime(AUTO_HIDE_MS));
    expect(result.current.up).toBe(false);
    let swallowed = false;
    act(() => {
      swallowed = result.current.touch();
    });
    expect(swallowed).toBe(true);
    expect(result.current.up).toBe(true);
    // The next tap acts normally.
    act(() => {
      swallowed = result.current.touch();
    });
    expect(swallowed).toBe(false);
  });

  it('stays up while a sheet is open and restarts the countdown when it closes', () => {
    const { result, rerender } = renderHook(
      (p: { hold: boolean }) => useAutoHide({ enabled: true, holdOpen: p.hold }),
      {
        initialProps: { hold: true },
      },
    );
    act(() => vi.advanceTimersByTime(AUTO_HIDE_MS * 3));
    expect(result.current.up).toBe(true);
    rerender({ hold: false });
    act(() => vi.advanceTimersByTime(AUTO_HIDE_MS - 1));
    expect(result.current.up).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.up).toBe(false);
  });

  it('with startHidden, opening the screen leaves the controls hidden until a tap (D6)', () => {
    const { result, rerender } = renderHook(
      (p: { on: boolean }) => useAutoHide({ enabled: p.on, holdOpen: false, startHidden: true }),
      { initialProps: { on: false } },
    );
    expect(result.current.up).toBe(true);
    rerender({ on: true });
    expect(result.current.up).toBe(false);
    act(() => vi.advanceTimersByTime(AUTO_HIDE_MS * 2));
    expect(result.current.up).toBe(false);
    let swallowed = false;
    act(() => {
      swallowed = result.current.touch();
    });
    expect(swallowed).toBe(true);
    expect(result.current.up).toBe(true);
    act(() => vi.advanceTimersByTime(AUTO_HIDE_MS));
    expect(result.current.up).toBe(false);
  });

  it('with startHidden, a sheet closing restarts the countdown instead of hiding at once', () => {
    const { result, rerender } = renderHook(
      (p: { hold: boolean }) => useAutoHide({ enabled: true, holdOpen: p.hold, startHidden: true }),
      { initialProps: { hold: false } },
    );
    expect(result.current.up).toBe(false);
    act(() => void result.current.touch());
    rerender({ hold: true });
    rerender({ hold: false });
    expect(result.current.up).toBe(true);
    act(() => vi.advanceTimersByTime(AUTO_HIDE_MS));
    expect(result.current.up).toBe(false);
  });

  it('never hides when disabled, and taps pass through', () => {
    const { result } = renderHook(() => useAutoHide({ enabled: false, holdOpen: false }));
    act(() => vi.advanceTimersByTime(AUTO_HIDE_MS * 2));
    expect(result.current.up).toBe(true);
    let swallowed = true;
    act(() => {
      swallowed = result.current.touch();
    });
    expect(swallowed).toBe(false);
    act(() => result.current.hide());
    expect(result.current.up).toBe(true);
  });

  it('poke reveals without swallowing and hide drops the controls now', () => {
    const { result } = renderHook(() => useAutoHide({ enabled: true, holdOpen: false, delayMs: 1000 }));
    act(() => result.current.hide());
    expect(result.current.up).toBe(false);
    act(() => result.current.poke());
    expect(result.current.up).toBe(true);
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.up).toBe(false);
  });
});
