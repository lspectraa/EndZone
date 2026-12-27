import { afterEach, describe, expect, it } from 'vitest';
import { loadSourceTrim, nativeElementVolume, saveSourceTrim, trimKey } from './sourceTrim';

describe('source trim (ez-057)', () => {
  afterEach(() => {
    localStorage.removeItem('endzone.sourceTrim');
  });

  it('keys a stream by origin and path, never the query', () => {
    expect(trimKey('https://stream.example.org/live/index.m3u8?token=abc')).toBe(
      'https://stream.example.org/live/index.m3u8',
    );
  });

  it('remembers a trim and applies it under the master volume on native playback', () => {
    saveSourceTrim('https://stream.example.org/live.m3u8?token=1', 0.5);
    expect(loadSourceTrim('https://stream.example.org/live.m3u8?token=2')).toBe(0.5);
    expect(nativeElementVolume(0.8, 0.5)).toBeCloseTo(0.4, 5);
    expect(nativeElementVolume(1, 2)).toBe(1);
    expect(loadSourceTrim('https://other.example.org/live.m3u8')).toBe(1);
  });
});
