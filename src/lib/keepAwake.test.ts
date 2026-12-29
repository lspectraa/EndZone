import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tile } from '../test/fixtures';
import type { SourceKind } from '../types';
import { getDiagSnapshot, recordDiagEvent, reportTilePlayback, resetDiagStore } from './diagnosticsStore';
import {
  KEEP_AWAKE_CHECK_MS,
  KEEP_AWAKE_FROZEN_MS,
  KEEP_AWAKE_LINGER_MS,
  streamPlaying,
  useKeepAwake,
} from './keepAwake';

const T0 = 1_800_000_000_000;
const on = (index: number, kind: SourceKind) =>
  tile(index, `g${index}`, {
    source: { id: `s${index}`, label: 'Placeholder', typeLabel: '', detail: '', kind },
  });
const stream = (index: number) =>
  on(index, { kind: 'stream_url', url: `https://stream.example.org/${index}.m3u8` });
const tuner = on(0, { kind: 'tuner', url: 'http://tuner.example.org/live.m3u8' } as SourceKind);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  resetDiagStore();
});
afterEach(() => vi.useRealTimers());

describe('streamPlaying', () => {
  it('counts a stream the app decodes, and nothing the app only shows', () => {
    reportTilePlayback(0, 'playing');
    const diag = getDiagSnapshot();
    expect(streamPlaying([stream(0)], diag, T0)).toBe(true);
    expect(streamPlaying([stream(1)], diag, T0)).toBe(false);
    expect(streamPlaying([on(0, { kind: 'demo' } as SourceKind)], diag, T0)).toBe(false);
    expect(
      streamPlaying([on(0, { kind: 'provider_window', external_url: 'https://x.example.org' })], diag, T0),
    ).toBe(false);
    expect(streamPlaying([tile(0, 'g0', { source: null })], diag, T0)).toBe(false);
    // A tuner tile left to mpv is not decoded here, though its tile reads as playing.
    expect(streamPlaying([tuner], diag, T0)).toBe(true);
    expect(streamPlaying([tuner], diag, T0, true)).toBe(false);
  });

  it.each(['loading', 'error', 'idle', 'frozen'] as const)('does not count a tile that is %s', (state) => {
    reportTilePlayback(0, state);
    expect(streamPlaying([stream(0)], getDiagSnapshot(), T0)).toBe(false);
  });

  it('does not count a stream that keeps freezing, between two freezes', () => {
    reportTilePlayback(0, 'playing');
    recordDiagEvent({ kind: 'freeze', tile: 0, source: 'Placeholder', reason: 'stuck' });
    expect(streamPlaying([stream(0)], getDiagSnapshot(), T0 + KEEP_AWAKE_FROZEN_MS - 1)).toBe(false);
    expect(streamPlaying([stream(0)], getDiagSnapshot(), T0 + KEEP_AWAKE_FROZEN_MS)).toBe(true);
  });
});

describe('useKeepAwake', () => {
  const run = (over: Partial<Parameters<typeof useKeepAwake>[0]> = {}) => {
    const hold = vi.fn();
    const start = { enabled: true, visible: true, tiles: [stream(0)], hold, ...over };
    const view = renderHook((p: Parameters<typeof useKeepAwake>[0]) => useKeepAwake(p), {
      initialProps: start,
    });
    return {
      set: (next: Partial<typeof start>) => view.rerender({ ...start, ...next }),
      unmount: view.unmount,
      asked: () => hold.mock.calls.map((c) => c[0] as boolean),
    };
  };
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  it('holds the screen while a stream plays, once, and lets go a while after the last one stops', () => {
    const { asked } = run();
    expect(asked()).toEqual([false]);
    reportTilePlayback(0, 'playing');
    wait(KEEP_AWAKE_CHECK_MS);
    expect(asked()).toEqual([false, true]);
    wait(3 * 60 * 60_000);
    expect(asked()).toEqual([false, true]);
    // A reload that takes a few seconds changes nothing.
    reportTilePlayback(0, 'loading');
    wait(KEEP_AWAKE_LINGER_MS - KEEP_AWAKE_CHECK_MS);
    reportTilePlayback(0, 'playing');
    wait(60_000);
    expect(asked()).toEqual([false, true]);
    reportTilePlayback(0, 'error', 'gone');
    wait(KEEP_AWAKE_LINGER_MS);
    expect(asked()).toEqual([false, true]);
    wait(KEEP_AWAKE_CHECK_MS);
    expect(asked()).toEqual([false, true, false]);
  });

  it('lets go at once when it is turned off, when the multiview is left, and at the end', () => {
    reportTilePlayback(0, 'playing');
    const { asked, set, unmount } = run();
    expect(asked()).toEqual([false, true]);
    set({ enabled: false });
    expect(asked().at(-1)).toBe(false);
    set({});
    expect(asked().at(-1)).toBe(true);
    set({ visible: false });
    expect(asked().at(-1)).toBe(false);
    set({});
    unmount();
    expect(asked().at(-1)).toBe(false);
  });

  it('never asks while it is off or nothing plays', () => {
    const { asked } = run({ enabled: false });
    reportTilePlayback(0, 'playing');
    wait(60_000);
    expect(asked()).toEqual([false]);
    const idle = run({ tiles: [stream(3)] });
    wait(60_000);
    expect(idle.asked()).toEqual([false]);
  });

  it('waits for the phone to answer, then says how it stands', () => {
    reportTilePlayback(0, 'playing');
    const { asked, set } = run({ ready: false });
    wait(60_000);
    expect(asked()).toEqual([]);
    set({ ready: true });
    expect(asked()).toEqual([true]);
  });
});
