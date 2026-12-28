import { act, cleanup, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, vi } from 'vitest';
import type { Player } from '../players';
import { game, tile } from '../test/fixtures';
import type { TileView } from '../types';

const volumes = vi.hoisted(() => [] as number[]);

// A decoded player that hands back a tiny frame on every capture.
vi.mock('../players', async (orig) => {
  const real = await orig<typeof import('../players')>();
  return {
    ...real,
    createPlayer: (): Player => ({
      backend: 'hls',
      canReadFrames: true,
      isExternalWindow: false,
      attach: () => undefined,
      setMuted: () => undefined,
      setVolume: (v: number) => void volumes.push(v),
      setQuality: () => undefined,
      onError: () => undefined,
      destroy: () => undefined,
      captureFrame: () => ({ width: 2, height: 2, gray: 'AAAA' }),
    }),
  };
});

const { MobileTile } = await import('./MobileTile');

const noop = () => undefined;

function stream(over: Partial<TileView>, sampleMs: number | null) {
  const onFrame = vi.fn(async () => undefined);
  const t = tile(0, 'g1', {
    source: {
      label: 'HLS stream URL · stream.example.org',
      typeLabel: 'HLS stream URL',
      detail: 'stream.example.org',
      kind: { kind: 'stream_url', url: 'https://stream.example.org/live/index.m3u8', headers: [] },
    },
    ...over,
  });
  const props: ComponentProps<typeof MobileTile> = {
    tile: t,
    game: game('g1'),
    role: 'main',
    position: 0,
    listening: false,
    now: 48_000,
    masterVolume: 100,
    masterMuted: false,
    sampleMs,
    maxHeight: null,
    pinned: false,
    promoted: false,
    bare: false,
    directorOn: true,
    crop: null,
    captions: false,
    listenTo: null,
    onTap: noop,
    onLongPress: noop,
    onItsBack: noop,
    onKeep: noop,
    onSwapLive: noop,
    onRemove: noop,
    onNotBreak: noop,
    onAudio: noop,
    onListen: noop,
    onSources: noop,
    onFrame,
    onPlaybackFailed: async () => undefined,
    onStreamError: noop,
  };
  render(<MobileTile {...props} />);
  return onFrame;
}

describe('MobileTile picture samples', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('samples a decoded game stream on its interval', async () => {
    vi.useFakeTimers();
    const onFrame = stream({}, 1_000);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(onFrame).toHaveBeenCalledTimes(5);
  });

  it('does not sample a linear channel (ez-006 PERF-5)', async () => {
    vi.useFakeTimers();
    const onFrame = stream({ linear: true }, 1_000);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(onFrame).not.toHaveBeenCalled();
  });
});

describe('what the player is told', () => {
  it('is said again every second, also while the tile is not drawn (ez-039)', () => {
    vi.useFakeTimers();
    stream({}, null);
    volumes.length = 0;
    act(() => vi.advanceTimersByTime(3000));
    expect(volumes).toEqual([1, 1, 1]);
    cleanup();
    act(() => vi.advanceTimersByTime(3000));
    expect(volumes).toHaveLength(3);
  });
});
