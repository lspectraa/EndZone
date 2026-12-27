import { afterEach, describe, expect, it } from 'vitest';
import {
  bindSourceEntries,
  clearFailedForGame,
  clearFailedForSource,
  clearFailedPlayback,
  failedAt,
  failedForGame,
  pruneFailedSlate,
  rankFailedLast,
  rememberFailedSource,
  resetFailedSources,
} from './failedSources';

describe('failed sources for a game (ez-061)', () => {
  afterEach(() => {
    resetFailedSources();
  });

  it('remembers a failure for that game and ranks it last', () => {
    rememberFailedSource('g1', 'src-1', 'https://stream.example.org/a.m3u8');
    expect(failedForGame('g1', 'src-1', '')).toBe(true);
    expect(failedForGame('g2', 'src-1', '')).toBe(false);
    const ranked = rankFailedLast(
      'g1',
      [
        { id: 'src-1', url: 'https://stream.example.org/a.m3u8' },
        { id: 'src-2', url: 'https://stream.example.org/b.m3u8' },
      ],
      (s) => s.id,
      (s) => s.url,
    );
    expect(ranked.map((s) => s.id)).toEqual(['src-2', 'src-1']);
  });

  it('clears when the game ends or leaves the slate, and when Check passes', () => {
    rememberFailedSource('g1', 'src-1', 'https://cdn.example.org/a.m3u8');
    rememberFailedSource('g2', 'src-2', 'https://other.example.org/b.m3u8');
    pruneFailedSlate([{ id: 'g1', status: 'in_progress' }]);
    expect(failedForGame('g2', 'src-2', '')).toBe(false);
    expect(failedForGame('g1', 'src-1', '')).toBe(true);
    pruneFailedSlate([{ id: 'g1', status: 'final' }]);
    expect(failedForGame('g1', 'src-1', '')).toBe(false);

    rememberFailedSource('g1', 'src-9', 'https://cdn.example.org/live.m3u8');
    clearFailedForSource({
      id: 'ent-1',
      address: 'https://lists.example.com/a.m3u',
      host: 'lists.example.com',
      channelIds: ['src-9'],
    });
    expect(failedForGame('g1', 'src-9', 'https://cdn.example.org/live.m3u8')).toBe(false);

    rememberFailedSource('g1', 'src-3', 'https://x.example/a');
    clearFailedForGame('g1');
    expect(failedForGame('g1', 'src-3', '')).toBe(false);
  });

  it('does not refresh the TTL when the same failure is recorded again, and clears on playback', () => {
    rememberFailedSource('g1', 'src-1', 'https://cdn.example.org/a.m3u8', 1_000);
    rememberFailedSource('g1', 'src-1', 'https://cdn.example.org/a.m3u8', 5_000);
    expect(failedAt('g1', 'src-1', 'https://cdn.example.org/a.m3u8', 5_000)).toBe(1_000);
    clearFailedPlayback('g1', 'src-1', 'https://cdn.example.org/a.m3u8');
    expect(failedForGame('g1', 'src-1', '')).toBe(false);
  });

  it('clears a playlist channel failure by bound entry id even when hosts differ', () => {
    bindSourceEntries('ent-1', ['src-4']);
    rememberFailedSource('g1', 'src-4', 'https://cdn.other.org/a.m3u8');
    clearFailedForSource({ id: 'ent-1', address: 'https://lists.example.com/a.m3u', host: 'lists.example.com' });
    expect(failedForGame('g1', 'src-4', '')).toBe(false);
  });

  it('does not clear an unrelated stream that only shares a CDN host', () => {
    rememberFailedSource('g1', 'src-1', 'https://cdn.example.org/a.m3u8');
    rememberFailedSource('g1', 'src-2', 'https://cdn.example.org/b.m3u8');
    clearFailedForSource({
      id: 'ent-1',
      address: 'https://lists.example.com/a.m3u',
      host: 'cdn.example.org',
      channelIds: ['src-1'],
    });
    expect(failedForGame('g1', 'src-1', '')).toBe(false);
    expect(failedForGame('g1', 'src-2', 'https://cdn.example.org/b.m3u8')).toBe(true);
  });

  it('clears a catalog channel failure by cat: entry id', () => {
    rememberFailedSource('g1', 'cat:ent-2:tv:abc', 'https://cdn.example.org/cat.m3u8');
    rememberFailedSource('g1', 'cat:ent-9:tv:zzz', 'https://cdn.example.org/other.m3u8');
    clearFailedForSource({ id: 'ent-2', address: 'https://addon.example.org/manifest.json', host: 'addon.example.org' });
    expect(failedForGame('g1', 'cat:ent-2:tv:abc', '')).toBe(false);
    expect(failedForGame('g1', 'cat:ent-9:tv:zzz', '')).toBe(true);
  });
});
