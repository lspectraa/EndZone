import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FOREGROUND_CATCHUP_COOLDOWN_MS,
  liveCatchUpPlan,
  liveEdgeTarget,
  onAppForeground,
} from './liveEdge';

const base = {
  currentTime: 100,
  liveSyncPosition: 100.4,
  seekableStart: 70,
  seekableEnd: 101,
  readyState: 4,
  paused: false,
  ended: false,
};

describe('liveEdgeTarget', () => {
  it('prefers hls.js liveSyncPosition', () => {
    expect(liveEdgeTarget(88, 90)).toBe(88);
  });

  it('falls back to the seekable end for native HLS', () => {
    expect(liveEdgeTarget(null, 90)).toBe(90);
  });
});

describe('liveCatchUpPlan', () => {
  it('leaves a stream that is already at the live edge', () => {
    expect(liveCatchUpPlan(base)).toEqual({ action: 'none' });
  });

  it('seeks to the live edge when playback resumed from the paused point', () => {
    expect(liveCatchUpPlan({ ...base, currentTime: 96, paused: true })).toEqual({
      action: 'seek',
      target: 100.4,
    });
  });

  it('reloads when the paused point is far behind live or outside the buffer', () => {
    expect(liveCatchUpPlan({ ...base, currentTime: 80 })).toEqual({ action: 'reload' });
    expect(liveCatchUpPlan({ ...base, currentTime: 10, seekableStart: 70 })).toEqual({ action: 'reload' });
  });

  it('reloads a stalled stream that has no live point yet', () => {
    expect(
      liveCatchUpPlan({
        ...base,
        liveSyncPosition: null,
        seekableEnd: null,
        readyState: 0,
        paused: true,
      }),
    ).toEqual({ action: 'reload' });
  });
});

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
}

describe('onAppForeground', () => {
  afterEach(() => {
    setVisibility('visible');
    vi.useRealTimers();
  });

  it('runs when the page becomes visible again after it was hidden', () => {
    const run = vi.fn();
    const stop = onAppForeground(run);
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(run).toHaveBeenCalledTimes(1);
    stop();
  });

  it('a burst of foreground events after backgrounding only calls catch-up once', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const run = vi.fn();
    const stop = onAppForeground(run);
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
    document.dispatchEvent(new Event('pause'));
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('resume'));
    expect(run).toHaveBeenCalledTimes(1);
    vi.setSystemTime(1_000_000 + FOREGROUND_CATCHUP_COOLDOWN_MS + 1);
    window.dispatchEvent(new Event('focus'));
    expect(run).toHaveBeenCalledTimes(1);
    stop();
  });

  it('desktop focus without prior hiding does not trigger catch-up', () => {
    setVisibility('visible');
    const run = vi.fn();
    const stop = onAppForeground(run);
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('pageshow'));
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('resume'));
    expect(run).not.toHaveBeenCalled();
    stop();
  });
});
