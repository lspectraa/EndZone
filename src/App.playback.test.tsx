import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Bridge } from './bridge';
import { resetDiagStore } from './lib/diagnosticsStore';
import { resetFailedSources, TILE_CHANGED } from './lib/streamFallback';
import type { Player } from './players';
import { game, mockBridge, snapshot } from './test/fixtures';
import type { UiSnapshot } from './types';

const state = {
  frozen: null as number | null,
  reloads: [] as number[],
  /** Makes the stream of a tile fail for good. */
  fail: new Map<number, (message: string) => void>(),
};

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
    onError: (cb) => void state.fail.set(tile, cb),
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

/** The mock bridge, with a way to send the page a new snapshot. */
function liveBridge(first: UiSnapshot) {
  const bridge = mockBridge(first);
  let cb: (s: UiSnapshot) => void = () => undefined;
  vi.mocked(bridge.subscribe).mockImplementation((f: Parameters<Bridge['subscribe']>[0]) => {
    cb = f;
    f(first);
    return () => undefined;
  });
  return { bridge, push: (s: UiSnapshot) => act(() => cb(s)) };
}

const settle = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('a frozen stream on the desktop multiview (ez-054)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.clear();
    resetFailedSources();
    state.frozen = null;
    state.reloads = [];
    state.fail.clear();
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
    expect(bridge.tryMirror).toHaveBeenCalledWith(0, { gameId: 'g1', sourceId: 's0' });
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
    expect(bridge.findAnother).toHaveBeenCalledWith(0, { gameId: 'g1', sourceId: 's0' });
    expect(screen.queryByText('No other stream for this game')).toBeNull();
  });

  it('drops the search when its tile gets another game, and says nothing (ez-075)', async () => {
    const first = wall();
    const { bridge, push } = liveBridge(first);
    let gone: () => void = () => undefined;
    vi.mocked(bridge.tryMirror).mockImplementation(
      () => new Promise((_, reject) => (gone = () => reject(new Error('No other stream for this game')))),
    );
    render(<App bridge={bridge} />);
    await screen.findByRole('slider', { name: 'Volume, all streams' });
    // A stream that fails to load, not a frozen one: an empty search would be reported.
    act(() => state.fail.get(0)?.('The server refused the stream (HTTP 403).'));
    expect(bridge.tryMirror).toHaveBeenCalledTimes(1);
    push({
      ...first,
      now: first.now + 1,
      games: [...first.games, game('g5')],
      tiles: first.tiles.map((t) => (t.index === 0 ? { ...t, gameId: 'g5' } : t)),
    });
    await act(async () => gone());
    await settle(1_000);
    expect(bridge.assignSource).not.toHaveBeenCalled();
    expect(bridge.findAnother).not.toHaveBeenCalled();
    expect(screen.queryByText(TILE_CHANGED)).toBeNull();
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

describe('a stream the user asked for, on the desktop multiview (ez-084)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.clear();
    resetFailedSources();
    state.frozen = null;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const note = (tile: number) => document.querySelector(`.tile[data-tile="${tile}"] .finding b`)?.textContent;
  const findAnother = (tile: number) => {
    fireEvent.contextMenu(document.querySelector(`.tile[data-tile="${tile}"]`)!);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Find another stream' }));
  };

  it('its tile says so from the press until the new stream is there', async () => {
    const first = wall();
    const { bridge, push } = liveBridge(first);
    let found: () => void = () => undefined;
    vi.mocked(bridge.findAnother).mockImplementation(
      () => new Promise((resolve) => (found = () => resolve(undefined as never))),
    );
    render(<App bridge={bridge} />);
    await screen.findByRole('slider', { name: 'Volume, all streams' });
    findAnother(1);
    await settle(1_000);
    expect(note(1)).toBe('Finding a new stream…');
    expect(note(0)).toBeUndefined();
    await act(async () => found());
    // The shell sends the new stream with its next snapshot.
    await settle(800);
    expect(note(1)).toBe('Finding a new stream…');
    push({
      ...first,
      tiles: first.tiles.map((t) =>
        t.index === 1
          ? {
              ...t,
              source: {
                ...t.source,
                id: 'new',
                kind: { kind: 'stream_url' as const, url: 'https://stream.example.org/new.m3u8' },
              },
            }
          : t,
      ),
    });
    await settle(1_000);
    expect(note(1)).toBeUndefined();
  });

  it('and stops at once when there is none', async () => {
    const { bridge } = liveBridge(wall());
    let none: () => void = () => undefined;
    vi.mocked(bridge.findAnother).mockImplementation(
      () => new Promise((_, reject) => (none = () => reject(new Error('No other stream for this game')))),
    );
    render(<App bridge={bridge} />);
    await screen.findByRole('slider', { name: 'Volume, all streams' });
    findAnother(1);
    await settle(1_000);
    expect(note(1)).toBe('Finding a new stream…');
    await act(async () => none());
    await settle(50);
    expect(note(1)).toBeUndefined();
    expect(screen.getByText('No other stream for this game')).toBeInTheDocument();
  });
});
