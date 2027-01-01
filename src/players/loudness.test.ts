import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  attachLoudness,
  canRouteMediaElement,
  gatedLoudness,
  LOUDNESS_BOOST_MAX_DB,
  LOUDNESS_CEILING,
  LOUDNESS_CUT_MAX_DB,
  LOUDNESS_GAIN_MAX,
  LOUDNESS_GAIN_MIN,
  LOUDNESS_KNEE,
  LOUDNESS_LEVEL_MS,
  LOUDNESS_READY,
  LOUDNESS_SETTLED,
  LOUDNESS_STEP_DOWN_DB,
  LOUDNESS_STEP_UP_DB,
  LOUDNESS_TARGET_DB,
  LOUDNESS_WINDOW,
  LoudnessLeveler,
  powerDb,
  resetLoudnessContext,
  resumeLoudnessContext,
  softCeiling,
  wantedGainDb,
} from './loudness';

const power = (db: number) => 10 ** (db / 10);
const gainDb = (gain: number) => 20 * Math.log10(gain);
const feed = (leveler: LoudnessLeveler, db: number, readings: number) => {
  for (let i = 0; i < readings; i++) leveler.add(power(db));
  return leveler;
};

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
});

describe('the meter (ez-082)', () => {
  it('reads a steady sound as it is, and nothing as silence', () => {
    expect(gatedLoudness(Array(20).fill(power(-30)))).toBeCloseTo(-30, 5);
    expect(gatedLoudness([])).toBe(-Infinity);
    expect(gatedLoudness([0, 0, power(-75)])).toBe(-Infinity);
    expect(powerDb(0)).toBe(-Infinity);
  });

  it('leaves pauses out, so a stream with quiet moments is not turned up for them', () => {
    const talk = Array(20).fill(power(-20));
    const pauses = Array(20).fill(power(-48));
    // A plain average would say −23.
    expect(gatedLoudness([...talk, ...pauses])).toBeCloseTo(-20, 1);
  });

  it('leaves a short whistle out, so a stream is not turned down for it', () => {
    const talk = Array(38).fill(power(-26));
    expect(gatedLoudness([...talk, power(-6), power(-6)])).toBeCloseTo(-26, 5);
  });
});

describe('the gain (ez-082)', () => {
  it('raises a quiet stream and lowers a loud one to the same level', () => {
    for (const db of [-46, -42, -36, -30, -26, -23, -18, -13, -10]) {
      const gain = gainDb(feed(new LoudnessLeveler(), db, LOUDNESS_READY).gain);
      expect(db + gain).toBeCloseTo(LOUDNESS_TARGET_DB, 5);
      if (db < LOUDNESS_TARGET_DB) expect(gain).toBeGreaterThan(0);
      if (db > LOUDNESS_TARGET_DB) expect(gain).toBeLessThan(0);
    }
  });

  it('reaches it in a little over a second, where 2.4x was the most it ever did', () => {
    expect(LOUDNESS_READY * LOUDNESS_LEVEL_MS).toBeLessThan(1500);
    expect(feed(new LoudnessLeveler(), -42, LOUDNESS_READY).gain).toBeGreaterThan(2.4 * 3);
  });

  it('stays inside its limits', () => {
    expect(wantedGainDb(-59)).toBe(LOUDNESS_BOOST_MAX_DB);
    expect(wantedGainDb(0)).toBe(-LOUDNESS_CUT_MAX_DB);
    expect(feed(new LoudnessLeveler(), -59, 10).gain).toBeCloseTo(LOUDNESS_GAIN_MAX, 5);
    expect(feed(new LoudnessLeveler(), 0, 10).gain).toBeCloseTo(LOUDNESS_GAIN_MIN, 5);
    expect(new LoudnessLeveler(500).gain).toBeCloseTo(LOUDNESS_GAIN_MAX, 5);
    expect(new LoudnessLeveler(NaN).gain).toBe(1);
  });

  it('does not turn a silent feed up', () => {
    const leveler = feed(new LoudnessLeveler(), -70, 100);
    expect(leveler.gain).toBe(1);
    expect(leveler.measured).toBe(false);
    // Nor does silence wear down what was measured before it.
    feed(leveler, -30, LOUDNESS_SETTLED + 5);
    const before = leveler.gain;
    feed(leveler, -70, 200);
    expect(leveler.gain).toBe(before);
  });

  it('starts at the gain the stream settled on before', () => {
    const leveler = new LoudnessLeveler(4);
    expect(leveler.gain).toBeCloseTo(4, 5);
    expect(leveler.measured).toBe(false);
    feed(leveler, -35, LOUDNESS_READY - 1);
    expect(leveler.gain).toBeCloseTo(4, 5);
  });

  it('does not pump: once settled, a cheer or a lull moves it little or not at all', () => {
    const leveler = feed(new LoudnessLeveler(), -26, LOUDNESS_WINDOW);
    const settled = gainDb(leveler.gain);
    // 1.2 s of crowd, 12 dB up.
    feed(leveler, -14, 3);
    expect(gainDb(leveler.gain)).toBeCloseTo(settled, 5);
    feed(leveler, -26, LOUDNESS_WINDOW);
    // 8 s of a quiet booth.
    feed(leveler, -44, 20);
    expect(Math.abs(gainDb(leveler.gain) - settled)).toBeLessThan(1);
  });

  it('follows a stream whose level really changes, in small steps', () => {
    const leveler = feed(new LoudnessLeveler(), -23, LOUDNESS_WINDOW);
    let last = gainDb(leveler.gain);
    for (const db of [-35, -12]) {
      for (let i = 0; i < 200; i++) {
        leveler.add(power(db));
        const now = gainDb(leveler.gain);
        expect(now - last).toBeLessThanOrEqual(LOUDNESS_STEP_UP_DB + 1e-9);
        expect(last - now).toBeLessThanOrEqual(LOUDNESS_STEP_DOWN_DB + 1e-9);
        last = now;
      }
      expect(Math.abs(db + last - LOUDNESS_TARGET_DB)).toBeLessThanOrEqual(1);
    }
  });
});

describe('the ceiling (ez-082)', () => {
  it('leaves ordinary sound alone and never passes the top', () => {
    for (const x of [0, 0.2, -0.5, LOUDNESS_KNEE]) expect(softCeiling(x)).toBe(x);
    let last = 0;
    for (let x = 0; x <= 16; x += 0.01) {
      const y = softCeiling(x);
      expect(y).toBeLessThanOrEqual(LOUDNESS_CEILING);
      expect(y).toBeGreaterThanOrEqual(last);
      expect(softCeiling(-x)).toBe(-y);
      last = y;
    }
  });

  /** A synthetic crowd-and-voice signal at this RMS level, as 400 ms blocks of samples. */
  function signal(db: number, blocks: number): number[][] {
    const size = 2000;
    let seed = 7;
    const noise = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed / 2147483647) * 2 - 1;
    };
    const raw = Array.from({ length: blocks }, (_, b) =>
      Array.from({ length: size }, (_, i) => Math.sin(i * 0.31) + 0.6 * noise() * (b % 4 === 0 ? 1.6 : 1)),
    );
    const rms = Math.sqrt(raw.flat().reduce((sum, x) => sum + x * x, 0) / (size * blocks));
    const scale = 10 ** (db / 20) / rms;
    return raw.map((block) => block.map((x) => x * scale));
  }
  const mean = (block: number[]) => block.reduce((sum, x) => sum + x * x, 0) / block.length;

  it('brings quiet, ordinary and loud sound within 1 dB of each other without clipping', () => {
    const out = [-42, -26, -13].map((db) => {
      const leveler = new LoudnessLeveler();
      const played = signal(db, 20).map((block) => {
        const now = block.map((x) => softCeiling(x * leveler.gain));
        leveler.add(mean(block));
        return now;
      });
      const settled = played.slice(LOUDNESS_READY);
      expect(Math.max(...played.flat().map(Math.abs))).toBeLessThanOrEqual(LOUDNESS_CEILING);
      return powerDb(mean(settled.flat()));
    });
    for (const db of out) expect(Math.abs(db - LOUDNESS_TARGET_DB)).toBeLessThan(1);
    expect(Math.max(...out) - Math.min(...out)).toBeLessThan(1);
  });

  it('holds several boosted streams under the ceiling when they are heard together', () => {
    const mixed = signal(-6, 4).map((block) => block.map((x) => softCeiling(x * LOUDNESS_GAIN_MAX * 4)));
    expect(Math.max(...mixed.flat().map(Math.abs))).toBeLessThanOrEqual(LOUDNESS_CEILING);
  });
});

class FakeParam {
  value = 0;
  setTargetAtTime = vi.fn();
}

class FakeNode {
  constructor(readonly kind = 'node') {}
  connect = vi.fn();
  disconnect = vi.fn();
  fftSize = 1024;
  type = '';
  curve: Float32Array | null = null;
  frequency = new FakeParam();
  Q = new FakeParam();
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
  gain = new FakeParam();
  getFloatTimeDomainData = vi.fn();
}

type Level = { rms: number };

/** An audio context whose streams are as loud as their `rms` says. */
class FakeAudioContext {
  state: AudioContextState = 'running';
  currentTime = 0;
  sampleRate = 48000;
  destination = new FakeNode('destination');
  made: FakeNode[] = [];
  levels: Level[] = [];
  resume = vi.fn(async () => {
    this.state = 'running';
  });
  private make(kind: string): FakeNode {
    const node = new FakeNode(kind);
    this.made.push(node);
    return node;
  }
  createMediaElementSource = vi.fn((_: HTMLMediaElement) => this.make('source'));
  createAnalyser = vi.fn(() => {
    const node = this.make('meter');
    const mine = this.of('meter').length - 1;
    node.getFloatTimeDomainData = vi.fn((buf: Float32Array) => buf.fill(this.levels[mine]?.rms ?? 0));
    return node;
  });
  createDynamicsCompressor = vi.fn(() => this.make('compressor'));
  createGain = vi.fn(() => this.make('gain'));
  createBiquadFilter = vi.fn(() => this.make('filter'));
  createWaveShaper = vi.fn(() => this.make('shaper'));
  of(kind: string): FakeNode[] {
    return this.made.filter((n) => n.kind === kind);
  }
}

describe('attachLoudness (ez-043, ez-082)', () => {
  const original = globalThis.AudioContext;

  afterEach(() => {
    resetLoudnessContext();
    globalThis.AudioContext = original;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const use = (ctx: FakeAudioContext) =>
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          return ctx;
        }
      },
    );

  const media = (src = 'blob:https://endzone.local/1', muted = false) =>
    ({
      currentSrc: src,
      src,
      muted,
      paused: false,
      volume: 0.4,
      play: vi.fn(async () => undefined),
    }) as unknown as HTMLMediaElement;

  /** The nodes sound passes on its way out of `from`, by its last connection. */
  const way = (from: FakeNode): FakeNode[] => {
    const next = from.connect.mock.calls.at(-1)?.[0] as FakeNode | undefined;
    return next ? [next, ...way(next)] : [];
  };

  it('falls back when the source is cross-origin or the tap throws', () => {
    expect(attachLoudness(media('https://stream.example.org/live.m3u8')).active).toBe(false);

    const ctx = new FakeAudioContext();
    ctx.createMediaElementSource = vi.fn(() => {
      throw new Error('already connected');
    });
    use(ctx);
    const handle = attachLoudness(media());
    expect(handle.active).toBe(false);
    handle.setMuted(true);
    handle.setVolume(0.2);
    handle.destroy();
  });

  it('applies mute and volume on the graph, resumes on unmute, and tears down', () => {
    const ctx = new FakeAudioContext();
    use(ctx);
    const handle = attachLoudness(media());
    expect(handle.active).toBe(true);
    expect(handle.measured).toBe(false);
    expect(handle.gain).toBe(1);
    expect(ctx.createMediaElementSource).toHaveBeenCalledOnce();
    expect(ctx.createDynamicsCompressor).toHaveBeenCalledTimes(2);
    const output = ctx.of('gain')[1];
    handle.setVolume(0.25);
    expect(output?.gain.value).toBe(0.25);
    handle.setMuted(true);
    expect(output?.gain.value).toBe(0);
    ctx.state = 'suspended';
    handle.setMuted(false);
    expect(output?.gain.value).toBe(0.25);
    expect(ctx.resume).toHaveBeenCalled();
    void resumeLoudnessContext();
    handle.destroy();
    expect(ctx.of('source')[0]?.disconnect).toHaveBeenCalled();
    expect(output?.disconnect).toHaveBeenCalled();
  });

  it('boosts before the limiter, and sends every stream out under one ceiling', () => {
    const ctx = new FakeAudioContext();
    use(ctx);
    attachLoudness(media());
    attachLoudness(media('blob:https://endzone.local/2'));
    const ways = ctx.of('source').map((s) => way(s).map((n) => n.kind));
    const out = ['gain', 'compressor', 'compressor', 'gain', 'gain', 'shaper', 'destination'];
    expect(ways).toEqual([out, out]);
    expect(ctx.of('shaper')).toHaveLength(1);
    const curve = ctx.of('shaper')[0]?.curve ?? new Float32Array();
    expect(Math.max(...curve)).toBeLessThanOrEqual(LOUDNESS_CEILING + 1e-6);
    expect(Math.min(...curve)).toBeGreaterThanOrEqual(-LOUDNESS_CEILING - 1e-6);
    // The middle of the curve is the input itself, scaled back from the bus.
    const scale = way(ctx.of('source')[0] as FakeNode)[4]?.gain.value ?? 0;
    const x = 0.5;
    expect(curve[Math.round(((x * scale + 1) / 2) * (curve.length - 1))]).toBeCloseTo(x, 2);
  });

  it('turns a quiet stream up and a loud one down', () => {
    vi.useFakeTimers();
    const ctx = new FakeAudioContext();
    ctx.levels = [{ rms: 0.008 }, { rms: 0.22 }];
    use(ctx);
    const quiet = attachLoudness(media());
    const loud = attachLoudness(media('blob:https://endzone.local/2'));
    vi.advanceTimersByTime(LOUDNESS_LEVEL_MS * (LOUDNESS_READY - 1));
    expect(quiet.measured).toBe(false);
    vi.advanceTimersByTime(LOUDNESS_LEVEL_MS);
    expect(quiet.measured).toBe(true);
    expect(gainDb(0.008 * quiet.gain)).toBeCloseTo(LOUDNESS_TARGET_DB, 1);
    expect(gainDb(0.22 * loud.gain)).toBeCloseTo(LOUDNESS_TARGET_DB, 1);
    expect(ctx.of('gain')[0]?.gain.setTargetAtTime).toHaveBeenLastCalledWith(
      quiet.gain,
      0,
      expect.any(Number),
    );
    quiet.destroy();
    loud.destroy();
  });

  it('measures a muted stream while another one is heard, without letting it out', () => {
    vi.useFakeTimers();
    const ctx = new FakeAudioContext();
    ctx.levels = [{ rms: 0.05 }, { rms: 0.01 }];
    use(ctx);
    const heard = attachLoudness(media());
    const video = media('blob:https://endzone.local/2', true);
    const waiting = attachLoudness(video);
    expect(video.muted).toBe(false);
    const output = ctx.of('gain')[4];
    expect(output?.gain.value).toBe(0);
    vi.advanceTimersByTime(LOUDNESS_LEVEL_MS * LOUDNESS_READY);
    expect(waiting.measured).toBe(true);
    // Its gain is right before the director moves the audio to it.
    expect(gainDb(0.01 * waiting.gain)).toBeCloseTo(LOUDNESS_TARGET_DB, 1);
    expect(output?.gain.value).toBe(0);
    waiting.setMuted(false);
    expect(output?.gain.value).toBe(1);
    heard.destroy();
    waiting.destroy();
  });

  it('keeps every element muted while nothing is heard', () => {
    vi.useFakeTimers();
    const ctx = new FakeAudioContext();
    ctx.levels = [{ rms: 0.05 }, { rms: 0.05 }];
    use(ctx);
    const a = media('blob:https://endzone.local/1', true);
    const b = media('blob:https://endzone.local/2', true);
    const first = attachLoudness(a);
    const second = attachLoudness(b);
    expect([a.muted, b.muted]).toEqual([true, true]);
    vi.advanceTimersByTime(LOUDNESS_LEVEL_MS * 20);
    expect(first.measured).toBe(false);
    first.setMuted(false);
    expect([a.muted, b.muted]).toEqual([false, false]);
    first.setMuted(true);
    expect([a.muted, b.muted]).toEqual([true, true]);
    first.setMuted(false);
    // The heard stream going away ends the measuring of the others.
    first.destroy();
    expect(b.muted).toBe(true);
    second.destroy();
  });

  it('plays on, muted, where the browser wants a gesture before sound', () => {
    const ctx = new FakeAudioContext();
    use(ctx);
    attachLoudness(media());
    let muted = true;
    let paused = false;
    const play = vi.fn(async () => {
      paused = false;
    });
    const video = {
      currentSrc: 'blob:https://endzone.local/2',
      get muted() {
        return muted;
      },
      set muted(next: boolean) {
        muted = next;
        if (!next) paused = true;
      },
      get paused() {
        return paused;
      },
      play,
    } as unknown as HTMLMediaElement;
    attachLoudness(video);
    expect(video.muted).toBe(true);
    expect(play).toHaveBeenCalledOnce();
    expect(video.paused).toBe(false);
  });

  it('starts at the remembered gain, so the first second is right too', () => {
    const ctx = new FakeAudioContext();
    use(ctx);
    const handle = attachLoudness(media(), 5);
    expect(handle.gain).toBeCloseTo(5, 5);
    expect(ctx.of('gain')[0]?.gain.value).toBeCloseTo(5, 5);
    expect(handle.measured).toBe(false);
    handle.destroy();
  });

  it('does not tap or report active while the audio context stays suspended', async () => {
    const ctx = new FakeAudioContext();
    ctx.state = 'suspended';
    ctx.resume = vi.fn(async () => {
      throw new Error('blocked');
    });
    use(ctx);
    const handle = attachLoudness(media());
    expect(handle.active).toBe(false);
    expect(ctx.createMediaElementSource).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(handle.active).toBe(false);
  });

  it('starts a held-back context on the first gesture', () => {
    const ctx = new FakeAudioContext();
    ctx.state = 'suspended';
    ctx.resume = vi.fn(async () => undefined);
    use(ctx);
    attachLoudness(media());
    const before = ctx.resume.mock.calls.length;
    window.dispatchEvent(new Event('pointerdown'));
    expect(ctx.resume.mock.calls.length).toBeGreaterThan(before);
  });
});
