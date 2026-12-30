import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TileWas } from '../bridge';
import { tile } from '../test/fixtures';
import {
  fallbackFailedStream,
  fallbackWasTried,
  isTileChanged,
  noteFallbackTried,
  orderSourcesForGame,
  rankedFallbackIds,
  rankFailedLast,
  rememberFailedSource,
  resetFailedSources,
  STREAM_FALLBACK_TEXT,
  TILE_CHANGED,
  tileShown,
} from './streamFallback';

/** What the tile shows: the failed stream, on game g1. */
const G1: TileWas = { gameId: 'g1', sourceId: 'src-now' };
const onG1 = () => G1;

describe('fallbackFailedStream', () => {
  it('uses a saved mirror when one is left', async () => {
    const tryMirror = vi.fn(async () => ({ sources: [] }) as never);
    const findAnother = vi.fn(async () => 0);
    await fallbackFailedStream({ tryMirror, findAnother }, 2, onG1);
    expect(tryMirror).toHaveBeenCalledWith(2, G1);
    expect(findAnother).not.toHaveBeenCalled();
  });

  it('searches the catalogs the way Find another stream does when no mirror is left', async () => {
    const tryMirror = vi.fn(async () => {
      throw new Error(STREAM_FALLBACK_TEXT.none);
    });
    const findAnother = vi.fn(async () => 1);
    await fallbackFailedStream({ tryMirror, findAnother }, 0, onG1);
    expect(findAnother).toHaveBeenCalledWith(0, G1);
  });

  it('rejects when the catalog search finds nothing either', async () => {
    const tryMirror = vi.fn(async () => {
      throw new Error(STREAM_FALLBACK_TEXT.none);
    });
    const findAnother = vi.fn(async () => {
      throw new Error(STREAM_FALLBACK_TEXT.none);
    });
    await expect(fallbackFailedStream({ tryMirror, findAnother }, 3, onG1)).rejects.toThrow(
      STREAM_FALLBACK_TEXT.none,
    );
  });
});

describe('rankFailedLast (ez-061)', () => {
  afterEach(() => resetFailedSources());

  it('puts a source that already failed for this game after the others', () => {
    rememberFailedSource('g1', 'src-a', 'https://stream.example.org/a.m3u8');
    expect(rankFailedLast('g1', ['src-a', 'src-b'], (id) => id)).toEqual(['src-b', 'src-a']);
    expect(orderSourcesForGame('g1', ['src-a', 'src-b'], (id) => id)).toEqual(['src-b', 'src-a']);
  });

  it('keeps failed saved sources in the candidate list, last, when every source has failed', () => {
    rememberFailedSource('g1', 'src-a', 'https://stream.example.org/a.m3u8');
    rememberFailedSource('g1', 'src-b', 'https://stream.example.org/b.m3u8');
    const ranked = orderSourcesForGame(
      'g1',
      [
        { id: 'src-a', url: 'https://stream.example.org/a.m3u8' },
        { id: 'src-b', url: 'https://stream.example.org/b.m3u8' },
      ],
      (s) => s.id,
      (s) => s.url,
    );
    expect(ranked.map((s) => s.id)).toEqual(['src-a', 'src-b']);
  });

  it('assigns the first unfailed ranked candidate after mirrors are gone', async () => {
    rememberFailedSource('g1', 'src-a', 'https://stream.example.org/a.m3u8');
    const tryMirror = vi.fn(async () => {
      throw new Error(STREAM_FALLBACK_TEXT.none);
    });
    const findAnother = vi.fn(async () => 1);
    const assignSource = vi.fn(async () => ({ sources: [], tiles: [] }));
    const findStreams = vi.fn(async () => [
      {
        sourceId: 'src-a',
        entryId: 'ent-1',
        entryName: 'A',
        entryKind: 'playlist' as const,
        entryEnabled: true,
        label: 'A',
        gameId: 'g1',
        game: 'Away at Home',
        reason: 'broadcast',
        pinned: false,
      },
      {
        sourceId: 'src-b',
        entryId: 'ent-2',
        entryName: 'B',
        entryKind: 'playlist' as const,
        entryEnabled: true,
        label: 'B',
        gameId: 'g1',
        game: 'Away at Home',
        reason: 'broadcast',
        pinned: false,
      },
    ]);
    const listSources = vi.fn(async () => ({
      sources: [],
      tiles: [
        {
          index: 0,
          sourceId: 'src-now',
          gameId: 'g1',
          matchedBy: null,
          delayMs: 0,
          detection: 'data_and_scorebug' as const,
        },
      ],
    }));
    await fallbackFailedStream(
      { tryMirror, findAnother, assignSource, findStreams, listSources },
      0,
      onG1,
      'Away Home',
    );
    expect(assignSource).toHaveBeenCalledWith(0, 'src-b', G1);
    expect(findAnother).not.toHaveBeenCalled();
  });

  it('still tries failed candidates last when every fitting source has failed', async () => {
    rememberFailedSource('g1', 'src-a', 'https://stream.example.org/a.m3u8');
    rememberFailedSource('g1', 'src-b', 'https://stream.example.org/b.m3u8');
    const tryMirror = vi.fn(async () => {
      throw new Error(STREAM_FALLBACK_TEXT.none);
    });
    const findAnother = vi.fn(async () => 1);
    const assignSource = vi.fn(async () => ({ sources: [], tiles: [] }));
    const findStreams = vi.fn(async () => [
      {
        sourceId: 'src-a',
        entryId: 'ent-1',
        entryName: 'A',
        entryKind: 'playlist' as const,
        entryEnabled: true,
        label: 'A',
        gameId: 'g1',
        game: 'Away at Home',
        reason: 'broadcast',
        pinned: false,
      },
      {
        sourceId: 'src-b',
        entryId: 'ent-2',
        entryName: 'B',
        entryKind: 'playlist' as const,
        entryEnabled: true,
        label: 'B',
        gameId: 'g1',
        game: 'Away at Home',
        reason: 'broadcast',
        pinned: false,
      },
    ]);
    await fallbackFailedStream({ tryMirror, findAnother, assignSource, findStreams }, 0, onG1, 'Away Home');
    expect(assignSource).toHaveBeenCalledWith(0, 'src-a', G1);
    expect(findAnother).not.toHaveBeenCalled();
  });

  it('walks the next ranked candidate when the first assign fails', async () => {
    rememberFailedSource('g1', 'src-a', 'https://stream.example.org/a.m3u8');
    const tryMirror = vi.fn(async () => {
      throw new Error(STREAM_FALLBACK_TEXT.none);
    });
    const findAnother = vi.fn(async () => 1);
    const assignSource = vi.fn(async (_tile: number, sourceId: string | null) => {
      if (sourceId === 'src-b') throw new Error('gone');
      return { sources: [], tiles: [] };
    });
    const findStreams = vi.fn(async () => [
      {
        sourceId: 'src-a',
        entryId: 'ent-1',
        entryName: 'A',
        entryKind: 'playlist' as const,
        entryEnabled: true,
        label: 'A',
        gameId: 'g1',
        game: 'Away at Home',
        reason: 'broadcast',
        pinned: false,
      },
      {
        sourceId: 'src-b',
        entryId: 'ent-2',
        entryName: 'B',
        entryKind: 'playlist' as const,
        entryEnabled: true,
        label: 'B',
        gameId: 'g1',
        game: 'Away at Home',
        reason: 'broadcast',
        pinned: false,
      },
      {
        sourceId: 'src-c',
        entryId: 'ent-3',
        entryName: 'C',
        entryKind: 'playlist' as const,
        entryEnabled: true,
        label: 'C',
        gameId: 'g1',
        game: 'Away at Home',
        reason: 'broadcast',
        pinned: false,
      },
    ]);
    await fallbackFailedStream({ tryMirror, findAnother, assignSource, findStreams }, 0, onG1, 'Away Home');
    expect(assignSource.mock.calls.map((c) => c[1])).toEqual(['src-b', 'src-c']);
    expect(findAnother).not.toHaveBeenCalled();
  });

  it('does not assign a source from a paused Settings entry', async () => {
    const tryMirror = vi.fn(async () => {
      throw new Error(STREAM_FALLBACK_TEXT.none);
    });
    const findAnother = vi.fn(async () => 1);
    const assignSource = vi.fn(async () => ({ sources: [], tiles: [] }));
    const findStreams = vi.fn(async () => [
      {
        sourceId: 'src-paused',
        entryId: 'ent-paused',
        entryName: 'Paused',
        entryKind: 'playlist' as const,
        entryEnabled: false,
        label: 'Paused',
        gameId: 'g1',
        game: 'Away at Home',
        reason: 'broadcast',
        pinned: false,
      },
      {
        sourceId: 'src-live',
        entryId: 'ent-live',
        entryName: 'Live',
        entryKind: 'playlist' as const,
        entryEnabled: true,
        label: 'Live',
        gameId: 'g1',
        game: 'Away at Home',
        reason: 'broadcast',
        pinned: false,
      },
    ]);
    expect(await rankedFallbackIds({ tryMirror, findAnother, findStreams }, 0, 'g1', 'Away Home')).toEqual([
      'src-live',
    ]);
    await fallbackFailedStream({ tryMirror, findAnother, assignSource, findStreams }, 0, onG1, 'Away Home');
    expect(assignSource).toHaveBeenCalledWith(0, 'src-live', G1);
    expect(assignSource).toHaveBeenCalledTimes(1);
  });

  it('does not reassign a source this tile already tried in the current open', async () => {
    rememberFailedSource('g1', 'src-a', 'https://stream.example.org/a.m3u8');
    rememberFailedSource('g1', 'src-b', 'https://stream.example.org/b.m3u8');
    noteFallbackTried(0, 'src-a');
    noteFallbackTried(0, 'src-b');
    const tryMirror = vi.fn(async () => {
      throw new Error(STREAM_FALLBACK_TEXT.none);
    });
    const findAnother = vi.fn(async () => 1);
    const assignSource = vi.fn(async () => ({ sources: [], tiles: [] }));
    const findStreams = vi.fn(async () => [
      {
        sourceId: 'src-a',
        entryId: 'ent-1',
        entryName: 'A',
        entryKind: 'playlist' as const,
        entryEnabled: true,
        label: 'A',
        gameId: 'g1',
        game: 'Away at Home',
        reason: 'broadcast',
        pinned: false,
      },
      {
        sourceId: 'src-b',
        entryId: 'ent-2',
        entryName: 'B',
        entryKind: 'playlist' as const,
        entryEnabled: true,
        label: 'B',
        gameId: 'g1',
        game: 'Away at Home',
        reason: 'broadcast',
        pinned: false,
      },
    ]);
    await fallbackFailedStream({ tryMirror, findAnother, assignSource, findStreams }, 0, onG1, 'Away Home');
    expect(assignSource).not.toHaveBeenCalled();
    expect(findAnother).toHaveBeenCalledWith(0, G1);
  });
});

describe('a tile that changes during the search (ez-075)', () => {
  afterEach(() => resetFailedSources());

  const none = async () => Promise.reject(new Error(STREAM_FALLBACK_TEXT.none));
  const changed = async () => Promise.reject(new Error(TILE_CHANGED));
  const found = (sourceId: string) => ({
    sourceId,
    entryId: `ent-${sourceId}`,
    entryName: 'Placeholder list',
    entryKind: 'playlist' as const,
    entryEnabled: true,
    label: sourceId,
    gameId: 'g1',
    game: 'Away at Home',
    reason: 'broadcast',
    pinned: false,
  });
  /** Two saved streams fit the game. `during` runs while they are looked up. */
  const setup = (during: () => void = () => undefined) => ({
    tryMirror: vi.fn(none),
    assignSource: vi.fn(async () => ({ sources: [], tiles: [] })),
    findAnother: vi.fn(async () => 0),
    findStreams: vi.fn(async () => {
      during();
      return [found('src-b'), found('src-c')];
    }),
  });

  it.each<[string, TileWas | undefined]>([
    ['another game', { gameId: 'g2', sourceId: 'src-now' }],
    ['another stream', { gameId: 'g1', sourceId: 'src-picked' }],
    ['nothing', undefined],
  ])('puts no stream on a tile that shows %s after the ranked lookup', async (_what, after) => {
    let shown: TileWas | undefined = G1;
    const bridge = setup(() => (shown = after));
    await expect(fallbackFailedStream(bridge, 0, () => shown, 'Away Home')).rejects.toThrow(TILE_CHANGED);
    expect(bridge.assignSource).not.toHaveBeenCalled();
    expect(bridge.findAnother).not.toHaveBeenCalled();
  });

  it('starts no catalog search for the new game', async () => {
    let shown = G1;
    const bridge = setup();
    bridge.assignSource.mockImplementation(async () => {
      shown = { ...G1, gameId: 'g2' };
      throw new Error('gone');
    });
    await expect(fallbackFailedStream(bridge, 0, () => shown, 'Away Home')).rejects.toThrow(TILE_CHANGED);
    expect(bridge.assignSource).toHaveBeenCalledTimes(1);
    expect(bridge.findAnother).not.toHaveBeenCalled();
  });

  it('stops at the first step the shell refuses, and blames no stream for it', async () => {
    const first = setup();
    first.tryMirror.mockImplementation(changed);
    await expect(fallbackFailedStream(first, 0, onG1, 'Away Home')).rejects.toThrow(TILE_CHANGED);
    expect(first.findStreams).not.toHaveBeenCalled();

    const second = setup();
    second.assignSource.mockImplementation(changed);
    await expect(fallbackFailedStream(second, 0, onG1, 'Away Home')).rejects.toThrow(TILE_CHANGED);
    expect(second.assignSource).toHaveBeenCalledTimes(1);
    expect(second.findAnother).not.toHaveBeenCalled();
    expect(fallbackWasTried(0, 'src-b')).toBe(false);
  });

  it('goes on when a tile without a game is matched to one', async () => {
    let shown: TileWas = { gameId: null, sourceId: 'src-now' };
    const bridge = setup();
    bridge.tryMirror.mockImplementation(async () => {
      shown = G1;
      return none();
    });
    await fallbackFailedStream(bridge, 0, () => shown);
    expect(bridge.findAnother).toHaveBeenCalledWith(0, { gameId: null, sourceId: 'src-now' });
  });

  it('reads the tile from the snapshot, and the reason in the shell’s words', () => {
    const first = tile(0, 'g1');
    const snap = {
      tiles: [
        { ...first, source: { ...first.source!, id: 'src-now' } },
        { ...tile(1, 'g2'), gameId: null, source: null },
      ],
    };
    expect(tileShown(snap, 0)).toEqual(G1);
    expect(tileShown(snap, 1)).toEqual({ gameId: null, sourceId: null });
    expect(tileShown(snap, 7)).toBeUndefined();
    expect(tileShown(null, 0)).toBeUndefined();
    const shell = readFileSync(resolve(__dirname, '../../src-tauri/src/runtime.rs'), 'utf8');
    expect(shell).toContain(`pub const TILE_CHANGED: &str = "${TILE_CHANGED}";`);
    expect(isTileChanged(new Error(STREAM_FALLBACK_TEXT.none))).toBe(false);
  });
});
