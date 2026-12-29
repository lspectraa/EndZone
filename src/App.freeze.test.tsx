import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetFailedSources } from './lib/streamFallback';
import type { Player } from './players';
import { mockBridge, snapshot } from './test/fixtures';

const state = { frozen: null as number | null, reloads: [] as number[] };

// Tile `state.frozen` shows a picture that never moves, whatever is done to it.
vi.mock('./players', async (orig) => ({
  ...(await orig<typeof import('./players')>()),
  createPlayer: (_source: unknown, tile: number): Player => ({
    backend: 'hls',
    canReadFrames: false,
    isExternalWindow: false,
    attach: (el: HTMLElement) => {
      const video = document.createElement('video');
      Object.defineProperty(video, 'paused', { get: () => false });
      Object.defineProperty(video, 'readyState', { get: () => 4 });
      Object.defineProperty(video, 'currentTime', {
        get: () => (state.frozen === tile ? 12 : Date.now() / 1000),
        set: () => undefined,
      });
      el.prepend(video);
    },
    setMuted: () => undefined,
    setVolume: () => undefined,
    setQuality: () => undefined,
    reloadAtLiveEdge: () => {
      state.reloads.push(tile);
      return true;
    },
    destroy: () => undefined,
  }),
}));

const { App } = await import('./App');

/** Four streams on the wall and a fifth game with one waiting off it. */
function wall() {
  const s = snapshot();
  const tiles = s.tiles.map((t) => ({
    ...t,
    source: {
      id: `s${t.index}`,
      label: 'Placeholder channel',
      typeLabel: 'HLS stream URL',
      detail: 'stream.example.org',
      kind: { kind: 'stream_url' as const, url: `https://stream.example.org/${t.index}.m3u8` },
    },
  }));
  return { ...s, tiles };
}

const settle = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('a frozen stream on the desktop multiview (ez-054)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.clear();
    resetFailedSources();
    state.frozen = null;
    state.reloads = [];
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('reloads, then asks for another stream of the same game, and leaves the game alone', async () => {
    const bridge = mockBridge(wall());
    render(<App bridge={bridge} />);
    await screen.findByRole('slider', { name: 'Volume, all streams' });
    state.frozen = 0;
    await settle(11_000);
    expect(state.reloads).toEqual([0]);
    expect(bridge.tryMirror).not.toHaveBeenCalled();
    await settle(11_000);
    expect(bridge.tryMirror).toHaveBeenCalledWith(0);
    expect(screen.getByText('Finding another stream')).toBeInTheDocument();
    expect(bridge.assignSource).not.toHaveBeenCalled();
    expect(bridge.command).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'map_tile' }));
  });

  it('says nothing about an error when the game has no other stream', async () => {
    const bridge = mockBridge(wall());
    const none = async () => Promise.reject(new Error('No other stream for this game'));
    vi.mocked(bridge.tryMirror).mockImplementation(none);
    vi.mocked(bridge.findAnother).mockImplementation(none);
    render(<App bridge={bridge} />);
    await screen.findByRole('slider', { name: 'Volume, all streams' });
    state.frozen = 0;
    await settle(22_000);
    expect(bridge.findAnother).toHaveBeenCalledWith(0);
    expect(screen.queryByText('No other stream for this game')).toBeNull();
  });
});
