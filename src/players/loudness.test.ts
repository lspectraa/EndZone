import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  attachLoudness,
  canRouteMediaElement,
  integratedRms,
  LOUDNESS_GAIN_BLEND,
  LOUDNESS_GAIN_MAX,
  LOUDNESS_GAIN_MIN,
  LOUDNESS_LEVEL_MS,
  LOUDNESS_LEVEL_SMOOTH_S,
  LOUDNESS_RMS_WINDOW,
  LOUDNESS_TARGET_RMS,
  nextLoudnessGain,
  resetLoudnessContext,
  resumeLoudnessContext,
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

  it('moves slowly so a momentary crowd peak does not pump the gain (ez-057)', () => {
    expect(LOUDNESS_LEVEL_SMOOTH_S).toBeGreaterThan(0.5);
    expect(LOUDNESS_GAIN_BLEND).toBeLessThan(0.1);
    const afterOne = nextLoudnessGain(0.4, 1);
    expect(afterOne).toBeGreaterThan(0.9);
    expect(afterOne).toBeLessThan(1);
    expect(integratedRms([0.1, 0.3, 0.2])).toBeCloseTo(0.2, 5);
  });
});

class FakeParam {
  value = 0;
  setTargetAtTime = vi.fn();
}

class FakeNode {
  connect = vi.fn();
  disconnect = vi.fn();
  fftSize = 1024;
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
  gain = new FakeParam();
  getFloatTimeDomainData = vi.fn();
}

class FakeAudioContext {
  state: AudioContextState = 'running';
  currentTime = 0;
  destination = {};
  resume = vi.fn(async () => {
    this.state = 'running';
  });
  createMediaElementSource = vi.fn(() => new FakeNode());
  createAnalyser = vi.fn(() => new FakeNode());
  createDynamicsCompressor = vi.fn(() => new FakeNode());
  createGain = vi.fn(() => new FakeNode());
}

describe('attachLoudness (ez-043)', () => {
  const original = globalThis.AudioContext;

  afterEach(() => {
    resetLoudnessContext();
    globalThis.AudioContext = original;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const media = (src: string) =>
    ({ currentSrc: src, src, muted: false, volume: 0.4 }) as HTMLMediaElement;

  it('falls back when the source is cross-origin or the tap throws', () => {
    expect(attachLoudness(media('https://stream.example.org/live.m3u8')).active).toBe(false);

    vi.stubGlobal(
      'AudioContext',
      class extends FakeAudioContext {
        createMediaElementSource = vi.fn(() => {
          throw new Error('already connected');
        });
      },
    );
    const handle = attachLoudness(media('blob:https://endzone.local/1'));
    expect(handle.active).toBe(false);
    handle.setMuted(true);
    handle.setVolume(0.2);
    handle.destroy();
  });

  it('applies mute and volume on the graph, resumes on unmute, and tears down', () => {
    const ctx = new FakeAudioContext();
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          return ctx;
        }
      },
    );
    const handle = attachLoudness(media('blob:https://endzone.local/1'));
    expect(handle.active).toBe(true);
    expect(handle.measured).toBe(false);
    expect(handle.gain).toBe(1);
    expect(ctx.createMediaElementSource).toHaveBeenCalledOnce();
    expect(ctx.createDynamicsCompressor).toHaveBeenCalledTimes(2);
    handle.setVolume(0.25);
    handle.setMuted(true);
    ctx.state = 'suspended';
    handle.setMuted(false);
    expect(ctx.resume).toHaveBeenCalled();
    void resumeLoudnessContext();
    handle.destroy();
    expect(ctx.createGain.mock.results[0]?.value.disconnect).toHaveBeenCalled();
  });

  it('marks a trim measured only after the RMS window has real audible samples', () => {
    vi.useFakeTimers();
    const ctx = new FakeAudioContext();
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          return ctx;
        }
      },
    );
    const analyser = new FakeNode();
    analyser.getFloatTimeDomainData = vi.fn((buf: Float32Array) => {
      buf.fill(0.2);
    });
    ctx.createAnalyser = vi.fn(() => analyser);
    const handle = attachLoudness(media('blob:https://endzone.local/1'));
    expect(handle.measured).toBe(false);
    handle.setMuted(true);
    vi.advanceTimersByTime(LOUDNESS_LEVEL_MS * LOUDNESS_RMS_WINDOW);
    expect(handle.measured).toBe(false);
    expect(handle.gain).toBe(1);
    handle.setMuted(false);
    vi.advanceTimersByTime(LOUDNESS_LEVEL_MS * (LOUDNESS_RMS_WINDOW - 1));
    expect(handle.measured).toBe(false);
    vi.advanceTimersByTime(LOUDNESS_LEVEL_MS);
    expect(handle.measured).toBe(true);
    expect(handle.gain).not.toBe(1);
    handle.destroy();
    vi.useRealTimers();
  });

  it('does not tap or report active while the audio context stays suspended', async () => {
    const ctx = new FakeAudioContext();
    ctx.state = 'suspended';
    ctx.resume = vi.fn(async () => {
      throw new Error('blocked');
    });
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          return ctx;
        }
      },
    );
    const handle = attachLoudness(media('blob:https://endzone.local/1'));
    expect(handle.active).toBe(false);
    expect(ctx.createMediaElementSource).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(handle.active).toBe(false);
  });
});
