import { describe, expect, it } from 'vitest';
import { clip } from '../test/clips';
import {
  CLIP_FAILURE_TEXT,
  clipBlocked,
  clipEmbedUrl,
  clipLength,
  clipLine,
  clipName,
  clipOutsideUrl,
  clipStrip,
  videoIdOk,
} from './clips';

describe('clip video ids', () => {
  it('takes the ids the core takes and nothing that could change a URL', () => {
    for (const ok of ['abcDEF12345', 'a-B_9', 'a', 'x'.repeat(64)]) expect(videoIdOk(ok)).toBe(true);
    for (const bad of [
      '',
      'x'.repeat(65),
      'a b',
      'abc/../x',
      'abc?autoplay=1',
      'abc&x=1',
      'abc#x',
      'é',
      'a\n',
    ])
      expect(videoIdOk(bad), JSON.stringify(bad)).toBe(false);
  });

  it('builds an embed address on youtube-nocookie.com only', () => {
    const url = new URL(clipEmbedUrl('a-B_9', false)!);
    expect(url.origin).toBe('https://www.youtube-nocookie.com');
    expect(url.pathname).toBe('/embed/a-B_9');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      autoplay: '1',
      controls: '1',
      rel: '0',
      enablejsapi: '1',
    });
    expect(new URL(clipEmbedUrl('a-B_9', true)!).searchParams.get('mute')).toBe('1');
    expect(clipEmbedUrl('abc/../x', false)).toBeNull();
  });
});

describe('opening a clip outside the app', () => {
  it('uses the feed’s link, else the video’s page, and only web addresses', () => {
    expect(clipOutsideUrl(clip('a', { url: 'https://example.com/clip' }))).toBe('https://example.com/clip');
    expect(clipOutsideUrl(clip('a', { url: null, videoId: 'a-B_9' }))).toBe(
      'https://www.youtube.com/watch?v=a-B_9',
    );
    expect(clipOutsideUrl(clip('a', { url: 'javascript:alert(1)', videoId: null }))).toBeNull();
    expect(clipOutsideUrl(clip('a', { url: 'file:///etc/hosts', videoId: 'a/b' }))).toBeNull();
    expect(clipOutsideUrl(clip('a', { url: null, videoId: null }))).toBeNull();
  });
});

describe('clips that can’t start', () => {
  it('says why, before a player is loaded', () => {
    expect(clipBlocked(clip('a'), false, true)).toBeNull();
    expect(clipBlocked(clip('a', { videoId: null }), true, true)).toBe('demo');
    expect(clipBlocked(clip('a', { videoId: null }), false, true)).toBe('no_video');
    expect(clipBlocked(clip('a', { videoId: 'a/b' }), false, true)).toBe('bad_id');
    expect(clipBlocked(clip('a'), false, false)).toBe('offline');
    for (const text of Object.values(CLIP_FAILURE_TEXT)) expect(text).toMatch(/\.$/);
  });
});

describe('clip labels', () => {
  it('formats the length and leaves out one the feed did not give', () => {
    expect([48, 60, 605, 3725].map(clipLength)).toEqual(['0:48', '1:00', '10:05', '1:02:05']);
    expect([0, -1, Number.NaN].map(clipLength)).toEqual([null, null, null]);
  });

  it('names the channel and the age, and reads the card out in one go', () => {
    expect(clipLine(clip('a', { at: 0 }), 5 * 60_000)).toBe('Placeholder channel · 5 min ago');
    expect(clipLine(clip('a', { channel: ' ' }), 0)).toBe('just now');
    expect(clipName(clip('a'))).toBe('Play clip: Clip a, 0:48, Placeholder channel');
    expect(clipName(clip('a', { durationSecs: 0, channel: '' }))).toBe('Play clip: Clip a');
  });
});

describe('what the Clips section shows', () => {
  const live = { clips: [], mode: 'live' as const, playlists: ['PLfictional'], keyHint: 'set (…1234)' };

  it('lists clips whenever there are some', () => {
    expect(clipStrip({ ...live, clips: [clip('a')] })).toBe('list');
    expect(clipStrip({ clips: [clip('a')], mode: 'demo', playlists: [], keyHint: 'not set' })).toBe('list');
  });

  it('is not there when clips are not set up', () => {
    expect(clipStrip({ ...live, playlists: [] })).toBe('hidden');
    expect(clipStrip({ ...live, playlists: [], keyHint: 'not set' })).toBe('hidden');
    expect(clipStrip({ ...live, mode: 'demo' })).toBe('hidden');
  });

  it('asks for the key when playlists have none, and says so when nothing came yet', () => {
    expect(clipStrip({ ...live, keyHint: 'not set' })).toBe('no_key');
    expect(clipStrip(live)).toBe('empty');
  });
});
