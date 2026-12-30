import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from './bridge';
import { resetDiagStore } from './lib/diagnosticsStore';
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

describe('the display while a stream plays (ez-055)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.clear();
    resetDiagStore();
    state.frozen = null;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  /** The desktop shell's extras on the mock bridge. */
  const shell = (settings = DEFAULT_SETTINGS) => {
    const awake: boolean[] = [];
    let setAway: (on: boolean) => void = () => undefined;
    const bridge = Object.assign(mockBridge(wall(), settings), {
      keepAwake: async (on: boolean) => void awake.push(on),
      onWindowAway: (cb: (on: boolean) => void) => {
        setAway = cb;
        return () => undefined;
      },
    });
    return { bridge, awake, away: (on: boolean) => act(() => setAway(on)) };
  };

  it('stays on over the multiview, and may sleep while the window is minimized or on another page', async () => {
    const { bridge, awake, away } = shell();
    render(<App bridge={bridge} />);
    await screen.findByRole('slider', { name: 'Volume, all streams' });
    await settle(6_000);
    expect(awake).toEqual([false, true]);
    away(true);
    expect(awake.at(-1)).toBe(false);
    away(false);
    expect(awake.at(-1)).toBe(true);
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true })));
    expect(awake.at(-1)).toBe(false);
  });

  it('is left alone when the setting is off', async () => {
    const { bridge, awake } = shell({ ...DEFAULT_SETTINGS, keepAwake: false });
    render(<App bridge={bridge} />);
    await screen.findByRole('slider', { name: 'Volume, all streams' });
    await settle(20_000);
    expect(awake).not.toContain(true);
  });
});
