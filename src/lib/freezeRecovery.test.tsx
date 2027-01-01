import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Player } from '../players';
import { FREEZE_AFTER_MS, FREEZE_STARTUP_GRACE_MS } from '../players/freeze';
import { game, tile } from '../test/fixtures';
import type { TileView } from '../types';
import { DIAG_TEXT } from './diagnostics';
import { getDiagSnapshot, resetDiagStore } from './diagnosticsStore';
import { FREEZE_QUIET_MS, FREEZE_RELOAD_WAIT_MS, nextFreezeStep, type FreezeTrail } from './freezeRecovery';
import { FREEZE_SWITCH_COOLDOWN_MS } from './freezeSwitch';
import {
  fallbackWasTried,
  resetFailedSources,
  STREAM_FALLBACK_CAP,
  STREAM_FALLBACK_TEXT,
  TILE_CHANGED,
} from './streamFallback';
import { SEARCH_POLL_MS, SEARCH_SHOW_AFTER_MS, SEARCH_TEXT } from './streamSearch';

/** What the tile shows while it looks for another stream (ez-084). */
const NOTE = SEARCH_TEXT.find.long;

/**
 * The picture of the fake stream: `stuck` holds the media clock, `ready` is `readyState`, and a
 * reload brings a frame back unless `comesBack` is off.
 */
const stream = { stuck: false, ready: 4, reloads: 0, canReload: true, comesBack: true, at: 0 };
let onErr: ((m: string) => void) | null = null;

vi.mock('../players', async (orig) => {
  const real = await orig<typeof import('../players')>();
  return {
    ...real,
    createPlayer: (): Player => ({
      backend: 'hls',
      canReadFrames: false,
      isExternalWindow: false,
      attach: (el: HTMLElement) => {
        const video = document.createElement('video');
        Object.defineProperty(video, 'paused', { get: () => false });
        Object.defineProperty(video, 'readyState', { get: () => stream.ready });
        Object.defineProperty(video, 'currentTime', {
          get: () => (stream.stuck ? stream.at : Date.now() / 1000),
          set: () => undefined,
        });
        el.prepend(video);
        setTimeout(() => video.dispatchEvent(new Event('loadeddata')), 100);
      },
      setMuted: () => undefined,
      setVolume: () => undefined,
      setQuality: () => undefined,
      onError: (cb) => (onErr = cb),
      reloadAtLiveEdge: () => {
        if (!stream.canReload) return false;
        stream.reloads += 1;
        if (!stream.comesBack) stream.ready = 0;
        return true;
      },
      destroy: () => undefined,
    }),
  };
});

const { Tile } = await import('../components/Tile');
const { MobileTile } = await import('../mobile/MobileTile');

const noop = () => undefined;
const hls = (id: string, over: Partial<TileView> = {}) =>
  tile(0, 'g1', {
    source: {
      id,
      label: 'Placeholder channel',
      typeLabel: 'HLS stream URL',
      detail: 'stream.example.org',
      kind: { kind: 'stream_url', url: `https://stream.example.org/${id}.m3u8` },
    },
    ...over,
  });

interface Handlers {
  onPlaybackFailed: (tile: number) => Promise<void>;
  onStreamFrozen: (tile: number) => void;
}

const desktop = (t: TileView, h: Handlers): ReactElement => (
  <Tile
    tile={t}
    game={game('g1')}
    useMpvForTuners={false}
    onPin={noop}
    onFeature={noop}
    onBack={noop}
    onNotBreak={noop}
    onOpenProvider={noop}
    onFocusTile={noop}
    onToggleMute={noop}
    onRemove={noop}
    onKeep={noop}
    {...h}
  />
);

const phone = (t: TileView, h: Handlers): ReactElement => (
  <MobileTile
    tile={t}
    game={game('g1')}
    role="grid"
    position={0}
    listening={false}
    now={48_000}
    masterVolume={100}
    masterMuted={false}
    sampleMs={null}
    maxHeight={null}
    pinned={false}
    promoted={false}
    bare={false}
    directorOn
    crop={null}
    captions={false}
    onTap={noop}
    onLongPress={noop}
    onItsBack={noop}
    onKeep={noop}
    onRemove={noop}
    onNotBreak={noop}
    onAudio={noop}
    onListen={noop}
    onSources={noop}
    onFrame={async () => undefined}
    onStreamError={noop}
    {...h}
  />
);

/** Long enough for a running stream to start and then be called frozen. */
const FREEZE_MS = FREEZE_STARTUP_GRACE_MS + FREEZE_AFTER_MS + 1_500;
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const freeze = async () => {
  stream.stuck = true;
  stream.at = Date.now() / 1000;
  await wait(FREEZE_MS);
};
const reasons = () => getDiagSnapshot().events.map((e) => e.reason);

describe.each([
  ['desktop', desktop],
  ['phone', phone],
])('a frozen stream on the %s tile (ez-054)', (_name, view) => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_800_000_000_000);
    Object.assign(stream, { stuck: false, ready: 4, reloads: 0, canReload: true, comesBack: true, at: 0 });
    onErr = null;
    resetFailedSources();
    resetDiagStore();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('is reloaded at the live edge first, and keeps its game when that works', async () => {
    const h = { onPlaybackFailed: vi.fn(async () => undefined), onStreamFrozen: vi.fn() };
    render(view(hls('a'), h));
    await freeze();
    expect(stream.reloads).toBe(1);
    stream.stuck = false;
    await wait(60_000);
    expect(stream.reloads).toBe(1);
    expect(h.onPlaybackFailed).not.toHaveBeenCalled();
    expect(h.onStreamFrozen).not.toHaveBeenCalled();
    expect(reasons()).toContain('reloading the stream at the live edge');
  });

  it('gets another stream of the same game when it freezes again', async () => {
    let found: () => void = noop;
    const h = {
      onPlaybackFailed: vi.fn(() => new Promise<void>((resolve) => (found = resolve))),
      onStreamFrozen: vi.fn(),
    };
    const { rerender } = render(view(hls('a'), h));
    await freeze();
    await wait(FREEZE_MS);
    expect(h.onPlaybackFailed).toHaveBeenCalledTimes(1);
    expect(h.onPlaybackFailed).toHaveBeenCalledWith(0, true);
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    // The search is not started twice while it runs.
    await wait(30_000);
    expect(h.onPlaybackFailed).toHaveBeenCalledTimes(1);

    await act(async () => found());
    stream.stuck = false;
    rerender(view(hls('b'), h));
    expect(screen.queryByText(NOTE)).toBeNull();
    await wait(60_000);
    expect(h.onStreamFrozen).not.toHaveBeenCalled();
    // The new stream freezes too: it gets its own reload before the search goes on.
    await freeze();
    expect(stream.reloads).toBe(2);
    expect(h.onPlaybackFailed).toHaveBeenCalledTimes(1);
    await wait(FREEZE_MS);
    expect(h.onPlaybackFailed).toHaveBeenCalledTimes(2);
    expect(fallbackWasTried(0, 'a') && fallbackWasTried(0, 'b')).toBe(true);
    expect(h.onStreamFrozen).not.toHaveBeenCalled();
  });

  it('goes to another game only when this game has no other stream', async () => {
    const h = {
      onPlaybackFailed: vi.fn(async () => Promise.reject(new Error(STREAM_FALLBACK_TEXT.none))),
      onStreamFrozen: vi.fn(),
    };
    render(view(hls('a'), h));
    await freeze();
    expect(h.onStreamFrozen).not.toHaveBeenCalled();
    await wait(FREEZE_MS);
    expect(h.onPlaybackFailed).toHaveBeenCalledTimes(1);
    expect(h.onStreamFrozen).toHaveBeenCalledWith(0);
    expect(screen.queryByText(NOTE)).toBeNull();
    // No other game took the tile: reload now and then, and don't search the catalogs every time.
    await wait(FREEZE_SWITCH_COOLDOWN_MS + FREEZE_MS);
    expect(stream.reloads).toBe(2);
    expect(h.onPlaybackFailed).toHaveBeenCalledTimes(1);
  });

  it('keeps its game when the picture came back during the search', async () => {
    let none: () => void = noop;
    const h = {
      onPlaybackFailed: vi.fn(
        () => new Promise<void>((_, reject) => (none = () => reject(new Error(STREAM_FALLBACK_TEXT.none)))),
      ),
      onStreamFrozen: vi.fn(),
    };
    render(view(hls('a'), h));
    await freeze();
    await wait(FREEZE_MS);
    stream.stuck = false;
    await wait(2_000);
    await act(async () => none());
    await wait(FREEZE_MS);
    expect(h.onStreamFrozen).not.toHaveBeenCalled();
  });

  it('does not touch a tile that was given another game during the search', async () => {
    let none: () => void = noop;
    const h = {
      onPlaybackFailed: vi.fn(
        () => new Promise<void>((_, reject) => (none = () => reject(new Error(STREAM_FALLBACK_TEXT.none)))),
      ),
      onStreamFrozen: vi.fn(),
    };
    const { rerender, unmount } = render(view(hls('a'), h));
    await freeze();
    await wait(FREEZE_MS);
    rerender(view(hls('b', { gameId: 'g2' }), h));
    await act(async () => none());
    expect(h.onStreamFrozen).not.toHaveBeenCalled();
    unmount();
    expect(fallbackWasTried(0, 'a')).toBe(false);
  });

  it('does not wait for ever on a reload that brings no picture', async () => {
    const h = { onPlaybackFailed: vi.fn(async () => undefined), onStreamFrozen: vi.fn() };
    render(view(hls('a'), h));
    stream.comesBack = false;
    await freeze();
    expect(stream.reloads).toBe(1);
    await wait(FREEZE_RELOAD_WAIT_MS - 2_000);
    expect(h.onPlaybackFailed).not.toHaveBeenCalled();
    await wait(4_000);
    expect(h.onPlaybackFailed).toHaveBeenCalledTimes(1);
  });

  it('goes to another game when the streams found for it do not load', async () => {
    let tries = 0;
    const h = {
      onPlaybackFailed: vi.fn(async () => {
        tries += 1;
        if (tries > 1) throw new Error(STREAM_FALLBACK_TEXT.none);
      }),
      onStreamFrozen: vi.fn(),
    };
    const { rerender } = render(view(hls('a'), h));
    await freeze();
    await wait(FREEZE_MS);
    rerender(view(hls('b'), h));
    await act(async () => onErr?.('The server refused the stream (HTTP 403).'));
    expect(h.onPlaybackFailed).toHaveBeenCalledTimes(2);
    expect(h.onStreamFrozen).toHaveBeenCalledWith(0);
  });

  it('leaves a stream that fails to load without a freeze on its error card', async () => {
    const h = {
      onPlaybackFailed: vi.fn(async () => Promise.reject(new Error(STREAM_FALLBACK_TEXT.none))),
      onStreamFrozen: vi.fn(),
    };
    render(view(hls('a'), h));
    await act(async () => onErr?.('The server refused the stream (HTTP 403).'));
    expect(screen.getByText('Stream won’t play')).toBeInTheDocument();
    expect(h.onStreamFrozen).not.toHaveBeenCalled();
  });

  it('skips the reload on a player that cannot do one', async () => {
    stream.canReload = false;
    const h = { onPlaybackFailed: vi.fn(async () => undefined), onStreamFrozen: vi.fn() };
    render(view(hls('a'), h));
    await freeze();
    expect(h.onPlaybackFailed).toHaveBeenCalledTimes(1);
  });

  describe('while it looks for another stream (ez-075)', () => {
    const CARD = 'Stream won’t play';
    const died = () => act(async () => onErr?.('The server stopped answering.'));

    /** A tile whose stream froze, was reloaded, froze again, and now waits for the search. */
    const searching = async () => {
      let found: () => void = noop;
      let none: (why?: string) => void = noop;
      const h = {
        onPlaybackFailed: vi.fn(
          () =>
            new Promise<void>((resolve, reject) => {
              found = resolve;
              none = (why = STREAM_FALLBACK_TEXT.none) => reject(new Error(why));
            }),
        ),
        onStreamFrozen: vi.fn(),
      };
      const { rerender } = render(view(hls('a'), h));
      await freeze();
      await wait(FREEZE_MS);
      expect(h.onPlaybackFailed).toHaveBeenCalledTimes(1);
      return {
        h,
        show: (t: TileView) => rerender(view(t, h)),
        found: () => act(async () => found()),
        none: (why?: string) => act(async () => none(why)),
      };
    };

    it('a fatal error starts no second search and takes no game', async () => {
      const { h } = await searching();
      await died();
      await wait(FREEZE_SWITCH_COOLDOWN_MS);
      expect(h.onPlaybackFailed).toHaveBeenCalledTimes(1);
      expect(h.onStreamFrozen).not.toHaveBeenCalled();
      expect(screen.getByText(NOTE)).toBeInTheDocument();
      expect(screen.queryByText(CARD)).toBeNull();
      expect(reasons()).toContain('The server stopped answering.');
    });

    it('a fatal error shows once the search finds nothing, and the game is switched once', async () => {
      const { h, none } = await searching();
      await died();
      // Longer than the quiet spell: the stream had no picture all that time.
      await wait(FREEZE_QUIET_MS + 5_000);
      await none();
      expect(screen.getByText(CARD)).toBeInTheDocument();
      expect(screen.queryByText(NOTE)).toBeNull();
      expect(h.onPlaybackFailed).toHaveBeenCalledTimes(1);
      expect(h.onStreamFrozen).toHaveBeenCalledTimes(1);
    });

    it.each(['before', 'after'])('a fatal error %s the search found a stream shows nothing', async (when) => {
      const { h, show, found } = await searching();
      if (when === 'before') await died();
      await found();
      // The page has the new stream with the next snapshot.
      if (when === 'after') await died();
      expect(screen.queryByText(CARD)).toBeNull();
      stream.stuck = false;
      show(hls('b'));
      await wait(5_000);
      expect(screen.queryByText(CARD)).toBeNull();
      expect(screen.queryByText(NOTE)).toBeNull();
      expect(h.onPlaybackFailed).toHaveBeenCalledTimes(1);
      expect(h.onStreamFrozen).not.toHaveBeenCalled();
      // The new stream's own errors count.
      await died();
      expect(h.onPlaybackFailed).toHaveBeenCalledTimes(2);
    });

    it('a stream that was found and never comes does not leave the tile stuck', async () => {
      const { h, found } = await searching();
      await found();
      await died();
      await wait(FREEZE_MS);
      expect(h.onPlaybackFailed).toHaveBeenCalledTimes(2);
    });

    it('its note goes away when the same stream is matched to another game', async () => {
      const { h, show, none } = await searching();
      show(hls('a', { gameId: 'g2' }));
      await none();
      expect(screen.queryByText(NOTE)).toBeNull();
      expect(h.onStreamFrozen).not.toHaveBeenCalled();
      // The new game has its own way out: a reload comes first.
      expect(stream.reloads).toBe(1);
      await wait(FREEZE_MS);
      expect(stream.reloads).toBe(2);
      expect(h.onStreamFrozen).not.toHaveBeenCalled();
    });

    it('a fatal error does not take the new game when the stream is matched to another one', async () => {
      const { h, show, none } = await searching();
      await died();
      show(hls('a', { gameId: 'g2' }));
      await none();
      expect(screen.getByText(CARD)).toBeInTheDocument();
      expect(screen.queryByText(NOTE)).toBeNull();
      expect(h.onStreamFrozen).not.toHaveBeenCalled();
    });

    it('a search that was dropped because the tile changed takes no game', async () => {
      const { h, none } = await searching();
      await none(TILE_CHANGED);
      expect(screen.queryByText(NOTE)).toBeNull();
      expect(h.onStreamFrozen).not.toHaveBeenCalled();
      expect(reasons()).not.toContain(DIAG_TEXT.fallbackNone);
    });

    it('a late answer leaves the stream that came back to the tile alone', async () => {
      const { h, show, none } = await searching();
      stream.stuck = false;
      show(hls('b'));
      show(hls('a'));
      await wait(1_000);
      await none();
      expect(screen.queryByText(CARD)).toBeNull();
      expect(h.onStreamFrozen).not.toHaveBeenCalled();
      // Its own errors are not held back by the old search.
      await died();
      await wait(SEARCH_POLL_MS + SEARCH_SHOW_AFTER_MS);
      expect(screen.queryByText(CARD) ?? screen.queryByText(NOTE)).not.toBeNull();
    });
  });
});

describe('nextFreezeStep', () => {
  const at = (now: number, streamKey = 'a', gameId: string | null = 'g1') => ({ gameId, streamKey, now });

  it('starts over after a quiet spell, and for another game', () => {
    const first = nextFreezeStep(null, at(0));
    expect([first.step, first.fresh]).toEqual(['reload', true]);
    expect(nextFreezeStep(first.trail, at(FREEZE_QUIET_MS)).step).toBe('source');
    const later = nextFreezeStep(first.trail, at(FREEZE_QUIET_MS + 1));
    expect([later.step, later.fresh]).toEqual(['reload', true]);
    expect(nextFreezeStep(first.trail, at(10_000, 'a', 'g2')).step).toBe('reload');
  });

  it('searches again once an empty search is old, and stops at the cap', () => {
    let trail: FreezeTrail = nextFreezeStep(null, at(0)).trail;
    let now = 0;
    let searches = 0;
    for (let i = 0; i < 1_000; i++) {
      now += 10_000;
      const next = nextFreezeStep(trail, at(now));
      trail = next.trail;
      if (next.step !== 'source') continue;
      searches += 1;
      trail = { ...trail, emptyAt: now };
    }
    expect(searches).toBe(STREAM_FALLBACK_CAP);
  });

  it('gives streams that keep freezing one after another no more than the cap', () => {
    let trail: FreezeTrail | null = null;
    let now = 0;
    const steps: string[] = [];
    for (let i = 0; i < 2 * STREAM_FALLBACK_CAP + 2; i++) {
      now += 10_000;
      const next = nextFreezeStep(trail, at(now, `s${Math.floor(i / 2)}`));
      trail = next.trail;
      steps.push(next.step);
    }
    expect(steps.filter((s) => s === 'source')).toHaveLength(STREAM_FALLBACK_CAP);
    expect(steps.at(-1)).toBe('game');
  });
});
