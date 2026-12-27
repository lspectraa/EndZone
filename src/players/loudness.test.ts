import { describe, expect, it } from 'vitest';
import {
  canRouteMediaElement,
  LOUDNESS_GAIN_MAX,
  LOUDNESS_GAIN_MIN,
  LOUDNESS_TARGET_RMS,
  nextLoudnessGain,
} from './loudness';

describe('loudness routing (ez-043)', () => {
  it('routes blob and same-origin media, and leaves a cross-origin URL on the element', () => {
    const video = { currentSrc: 'blob:https://endzone.local/1', src: '' } as HTMLMediaElement;
    expect(canRouteMediaElement(video, 'https://endzone.local')).toBe(true);
    expect(
      canRouteMediaElement(
        { currentSrc: 'https://endzone.local/live.m3u8', src: '' } as HTMLMediaElement,
        'https://endzone.local',
      ),
    ).toBe(true);
    expect(
      canRouteMediaElement(
        { currentSrc: 'https://stream.example.org/live.m3u8', src: '' } as HTMLMediaElement,
        'https://endzone.local',
      ),
    ).toBe(false);
  });

  it('moves gain toward the target RMS and stays inside the clamp', () => {
    expect(nextLoudnessGain(LOUDNESS_TARGET_RMS, 1)).toBeCloseTo(1, 5);
    expect(nextLoudnessGain(0.03, 1)).toBeGreaterThan(1);
    expect(nextLoudnessGain(0.4, 1)).toBeLessThan(1);
    expect(nextLoudnessGain(0.0001, 1.2)).toBe(1.2);
    let g = 1;
    for (let i = 0; i < 40; i++) g = nextLoudnessGain(0.01, g);
    expect(g).toBeLessThanOrEqual(LOUDNESS_GAIN_MAX);
    g = 1;
    for (let i = 0; i < 40; i++) g = nextLoudnessGain(0.9, g);
    expect(g).toBeGreaterThanOrEqual(LOUDNESS_GAIN_MIN);
  });
});
