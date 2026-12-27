import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fallbackFailedStream,
  noteFallbackTried,
  orderSourcesForGame,
  rankedFallbackIds,
  rankFailedLast,
  rememberFailedSource,
  resetFailedSources,
  STREAM_FALLBACK_TEXT,
} from './streamFallback';

describe('fallbackFailedStream', () => {
  it('uses a saved mirror when one is left', async () => {
    const tryMirror = vi.fn(async () => ({ sources: [] }) as never);
    const findAnother = vi.fn(async () => 0);
    await fallbackFailedStream({ tryMirror, findAnother }, 2);
    expect(tryMirror).toHaveBeenCalledWith(2);
    expect(findAnother).not.toHaveBeenCalled();
  });

  it('searches the catalogs the way Find another stream does when no mirror is left', async () => {
    const tryMirror = vi.fn(async () => {
      throw new Error(STREAM_FALLBACK_TEXT.none);
    });
    const findAnother = vi.fn(async () => 1);
    await fallbackFailedStream({ tryMirror, findAnother }, 0);
    expect(findAnother).toHaveBeenCalledWith(0);
  });

  it('rejects when the catalog search finds nothing either', async () => {
    const tryMirror = vi.fn(async () => {
      throw new Error(STREAM_FALLBACK_TEXT.none);
    });
    const findAnother = vi.fn(async () => {
      throw new Error(STREAM_FALLBACK_TEXT.none);
    });
    await expect(fallbackFailedStream({ tryMirror, findAnother }, 3)).rejects.toThrow(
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
      tiles: [{ index: 0, sourceId: 'src-now', gameId: 'g1', matchedBy: null, delayMs: 0, detection: 'data_and_scorebug' as const }],
    }));
    await fallbackFailedStream(
      { tryMirror, findAnother, assignSource, findStreams, listSources },
      0,
      'g1',
      'Away Home',
    );
    expect(assignSource).toHaveBeenCalledWith(0, 'src-b');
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
    await fallbackFailedStream({ tryMirror, findAnother, assignSource, findStreams }, 0, 'g1', 'Away Home');
    expect(assignSource).toHaveBeenCalledWith(0, 'src-a');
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
    await fallbackFailedStream({ tryMirror, findAnother, assignSource, findStreams }, 0, 'g1', 'Away Home');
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
    await fallbackFailedStream({ tryMirror, findAnother, assignSource, findStreams }, 0, 'g1', 'Away Home');
    expect(assignSource).toHaveBeenCalledWith(0, 'src-live');
    expect(assignSource).not.toHaveBeenCalledWith(0, 'src-paused');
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
    await fallbackFailedStream({ tryMirror, findAnother, assignSource, findStreams }, 0, 'g1', 'Away Home');
    expect(assignSource).not.toHaveBeenCalled();
    expect(findAnother).toHaveBeenCalledWith(0);
  });
});
