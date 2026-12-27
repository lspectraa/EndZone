import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fallbackFailedStream,
  orderSourcesForGame,
  rankedSavedSources,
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
    const ranked = rankedSavedSources('g1', [
      { id: 'src-a', kind: { kind: 'stream_url', url: 'https://stream.example.org/a.m3u8' } },
      { id: 'src-b', kind: { kind: 'stream_url', url: 'https://stream.example.org/b.m3u8' } },
    ]);
    expect(ranked.map((s) => s.id)).toEqual(['src-a', 'src-b']);
  });

  it('still searches catalogs when every saved source has failed for the game', async () => {
    rememberFailedSource('g1', 'src-a', 'https://stream.example.org/a.m3u8');
    const tryMirror = vi.fn(async () => {
      throw new Error(STREAM_FALLBACK_TEXT.none);
    });
    const findAnother = vi.fn(async () => 1);
    const listSources = vi.fn(async () => ({
      sources: [
        {
          id: 'src-a',
          label: 'A',
          kind: { kind: 'stream_url' as const, url: 'https://stream.example.org/a.m3u8' },
          broadcastHint: null,
          origin: 'user',
        },
      ],
      tiles: [],
    }));
    await fallbackFailedStream({ tryMirror, findAnother, listSources }, 0, 'g1');
    expect(listSources).toHaveBeenCalled();
    expect(findAnother).toHaveBeenCalledWith(0);
  });
});
