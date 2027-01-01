/**
 * Loudness leveling for decoded streams (ez-043, rebuilt in ez-082).
 *
 * hls.js plays through Media Source, whose blob URL is same-origin, so Web Audio can read it.
 * A native HLS `<video src>` on a cross-origin host cannot be routed without CORS, and asking
 * for CORS would break streams that do not send it. Those keep the element's own mute and volume.
 *
 * While the graph is active the element stays at full volume. The meter hears the decoded
 * stream, and the output gain alone applies the mute and the master volume.
 *
 * The meter works like a broadcast one (ITU-R BS.1770 / EBU R128): it weighs the sound the way
 * ears do, and leaves pauses out of the average, and short spikes too. A stream is measured while
 * it is muted, as long as another one is heard, so its gain is right when the director moves the
 * audio to it.
 */

/** The loudness every stream is brought to, in dB (LUFS, near enough). EBU R128's own number. */
export const LOUDNESS_TARGET_DB = -23;
/** How far a stream may be turned up or down. */
export const LOUDNESS_BOOST_MAX_DB = 24;
export const LOUDNESS_CUT_MAX_DB = 14;
/** The same limits as gains, for the trim a stream is remembered by. */
export const LOUDNESS_GAIN_MAX = 10 ** (LOUDNESS_BOOST_MAX_DB / 20);
export const LOUDNESS_GAIN_MIN = 10 ** (-LOUDNESS_CUT_MAX_DB / 20);
/** How often the meter is read. One reading covers about this much sound. */
export const LOUDNESS_LEVEL_MS = 400;
/** Readings kept: about 20 s, so commentary against crowd noise does not pump the gain. */
export const LOUDNESS_WINDOW = 50;
/** Audible readings before the gain is trusted (about 1.2 s). */
export const LOUDNESS_READY = 3;
/** Until this many audible readings (about 6 s) the gain follows the meter directly. */
export const LOUDNESS_SETTLED = 15;
/** After that it moves at most this far on one reading, and not at all for less than the deadband. */
export const LOUDNESS_STEP_UP_DB = 0.4;
export const LOUDNESS_STEP_DOWN_DB = 1;
export const LOUDNESS_DEADBAND_DB = 1;
/** Quieter than this is silence: a dead feed is not turned up. */
export const LOUDNESS_SILENCE_DB = -60;
/** A reading this far under the average is a pause, and does not count. */
export const LOUDNESS_PAUSE_DB = 10;
/** The loudest share of the readings does not count either: a whistle is not the stream's level. */
export const LOUDNESS_SPIKE_SHARE = 0.1;
/** Time constants of the gain: quick while the stream is new, then too slow to hear. */
const FAST_S = 0.12;
const SLOW_S = 0.6;
/** The limiter starts here, in dB. */
export const LOUDNESS_LIMITER_THRESHOLD_DB = -6;
/** Nothing leaves the app above this (−1 dB). Under the knee the sound is untouched. */
export const LOUDNESS_CEILING = 0.89;
export const LOUDNESS_KNEE = 0.7;
const CURVE_POINTS = 4097;
/** The shaper's curve spans this much input, so a peak far over full scale still bends. */
const CURVE_RANGE = 4;

export interface LoudnessHandle {
  /** True only while the graph is tapped and the audio context is running. */
  readonly active: boolean;
  /** Current leveling gain. 1 when the graph is idle. */
  readonly gain: number;
  /** True after enough audible sound was measured to set the gain. */
  readonly measured: boolean;
  setMuted(muted: boolean): void;
  setVolume(volume: number): void;
  destroy(): void;
}

const idle: LoudnessHandle = {
  active: false,
  gain: 1,
  measured: false,
  setMuted() {},
  setVolume() {},
  destroy() {},
};

let shared: AudioContext | null = null;
let resumeBound = false;
/** Where every graph ends: one ceiling over the sum of all the streams that are heard. */
let bus: AudioNode | null = null;
/** Graphs with their sound on. While there is one, the muted ones are measured. */
const heard = new Set<object>();
const graphs = new Set<() => void>();

function audioContext(): AudioContext | null {
  const Ctor =
    typeof AudioContext !== 'undefined'
      ? AudioContext
      : typeof window !== 'undefined'
        ? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;
  if (!Ctor) return null;
  if (!shared || shared.state === 'closed') {
    shared = new Ctor();
    bus = null;
    // Before the first graph: a context the browser holds back starts on the first gesture.
    bindResume();
  }
  return shared;
}

/** Drop the shared context so a later attach builds a fresh one. */
export function resetLoudnessContext(): void {
  shared = null;
  bus = null;
  heard.clear();
  graphs.clear();
}

/** True when the shared context exists and is running. */
export function loudnessContextRunning(): boolean {
  return shared?.state === 'running';
}

/** Resume the shared context after a gesture, an unmute, or a return to the foreground. */
export function resumeLoudnessContext(): Promise<void> {
  const ctx = shared;
  // WebKit also has 'interrupted' (a call, another app's sound), which resumes the same way.
  if (!ctx || ctx.state === 'running' || ctx.state === 'closed') return Promise.resolve();
  return ctx.resume().then(
    () => undefined,
    () => undefined,
  );
}

function bindResume(): void {
  if (resumeBound || typeof window === 'undefined') return;
  resumeBound = true;
  const resume = () => resumeLoudnessContext();
  window.addEventListener('pointerdown', resume);
  window.addEventListener('keydown', resume);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') resume();
  });
}

/** True when the media is same-origin (blob, mediastream, or this page) and Web Audio may tap it. */
export function canRouteMediaElement(video: HTMLMediaElement, pageOrigin = location.origin): boolean {
  const src = video.currentSrc || video.src;
  if (!src) return false;
  if (src.startsWith('blob:') || src.startsWith('mediastream:')) return true;
  try {
    return new URL(src, pageOrigin).origin === pageOrigin;
  } catch {
    return false;
  }
}

/** Mean power as dB. Silence is −∞. */
export function powerDb(power: number): number {
  return power > 0 ? 10 * Math.log10(power) : -Infinity;
}

const gainOf = (db: number) => 10 ** (db / 20);

/**
 * The loudness of a run of readings (each a mean power), in dB. Silence and the few loudest ones are
 * left out first, then everything well under the average of the rest. A pause does not make a stream
 * look quiet, and a whistle does not make it look loud.
 */
export function gatedLoudness(powers: readonly number[]): number {
  const mean = (list: readonly number[]) => list.reduce((sum, p) => sum + p, 0) / list.length;
  const sound = powers.filter((p) => powerDb(p) > LOUDNESS_SILENCE_DB).sort((a, b) => a - b);
  if (sound.length === 0) return -Infinity;
  const spikes = sound.length < LOUDNESS_READY ? 0 : Math.ceil(sound.length * LOUDNESS_SPIKE_SHARE);
  const usual = sound.slice(0, sound.length - spikes);
  const floor = powerDb(mean(usual)) - LOUDNESS_PAUSE_DB;
  return powerDb(mean(usual.filter((p) => powerDb(p) >= floor)));
}

/** The gain (dB) that brings a stream of this loudness to the target, inside the limits. */
export function wantedGainDb(loudnessDb: number): number {
  return Math.min(LOUDNESS_BOOST_MAX_DB, Math.max(-LOUDNESS_CUT_MAX_DB, LOUDNESS_TARGET_DB - loudnessDb));
}

/** One stream's gain, from the readings of its meter. No Web Audio in here, so tests can run it. */
export class LoudnessLeveler {
  private powers: number[] = [];
  private audible = 0;
  private db: number;
  private set = false;

  /** `start` is the gain this stream settled on before, or 1. */
  constructor(start = 1) {
    this.db = 20 * Math.log10(Math.min(LOUDNESS_GAIN_MAX, Math.max(LOUDNESS_GAIN_MIN, start || 1)));
  }

  get gain(): number {
    return gainOf(this.db);
  }

  get measured(): boolean {
    return this.set;
  }

  /** Still finding its level: the gain may move quickly. */
  get settling(): boolean {
    return this.audible <= LOUDNESS_SETTLED;
  }

  /** Add one reading. Returns true when the gain moved. */
  add(power: number): boolean {
    if (!Number.isFinite(power) || power < 0) return false;
    // Silence says nothing about the level, and must not push the sound out of the window.
    if (powerDb(power) <= LOUDNESS_SILENCE_DB) return false;
    this.powers.push(power);
    if (this.powers.length > LOUDNESS_WINDOW) this.powers.shift();
    this.audible += 1;
    if (this.audible < LOUDNESS_READY) return false;
    this.set = true;
    const wanted = wantedGainDb(gatedLoudness(this.powers));
    const off = wanted - this.db;
    if (this.settling) {
      this.db = wanted;
      return off !== 0;
    }
    if (Math.abs(off) < LOUDNESS_DEADBAND_DB) return false;
    this.db += Math.min(LOUDNESS_STEP_UP_DB, Math.max(-LOUDNESS_STEP_DOWN_DB, off));
    return true;
  }
}

/** One sample through the ceiling: untouched under the knee, then bent so it never passes the top. */
export function softCeiling(x: number): number {
  const size = Math.abs(x);
  if (size <= LOUDNESS_KNEE) return x;
  const room = LOUDNESS_CEILING - LOUDNESS_KNEE;
  return Math.sign(x) * (LOUDNESS_KNEE + room * Math.tanh((size - LOUDNESS_KNEE) / room));
}

function ceilingCurve(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(CURVE_POINTS * 4));
  for (let i = 0; i < CURVE_POINTS; i++) {
    curve[i] = softCeiling(((i / (CURVE_POINTS - 1)) * 2 - 1) * CURVE_RANGE);
  }
  return curve;
}

/** The one way out: every graph's output is summed here and held under the ceiling. */
function outputBus(ctx: AudioContext): AudioNode {
  if (bus) return bus;
  // A shaper reads −1…1, so the sum is scaled into its curve.
  const scale = ctx.createGain();
  scale.gain.value = 1 / CURVE_RANGE;
  const ceiling = ctx.createWaveShaper();
  ceiling.curve = ceilingCurve();
  scale.connect(ceiling);
  ceiling.connect(ctx.destination);
  bus = scale;
  return bus;
}

/** BS.1770's two weighting filters: less bass, a little more presence. */
function weighting(ctx: AudioContext): [BiquadFilterNode, BiquadFilterNode] {
  const shelf = ctx.createBiquadFilter();
  shelf.type = 'highshelf';
  shelf.frequency.value = 1500;
  shelf.gain.value = 4;
  const bass = ctx.createBiquadFilter();
  bass.type = 'highpass';
  bass.frequency.value = 38;
  bass.Q.value = 0.5;
  return [shelf, bass];
}

/** Evens out commentary and crowd inside a stream. */
function compressor(ctx: AudioContext): DynamicsCompressorNode {
  const node = ctx.createDynamicsCompressor();
  node.threshold.value = -24;
  node.knee.value = 18;
  node.ratio.value = 4;
  node.attack.value = 0.003;
  node.release.value = 0.25;
  return node;
}

/** Turns the peaks of a boosted stream down before the ceiling has to. */
function limiter(ctx: AudioContext): DynamicsCompressorNode {
  const node = ctx.createDynamicsCompressor();
  node.threshold.value = LOUDNESS_LIMITER_THRESHOLD_DB;
  node.knee.value = 3;
  node.ratio.value = 20;
  node.attack.value = 0.002;
  node.release.value = 0.12;
  return node;
}

function meanPower(analyser: AnalyserNode, buf: Float32Array<ArrayBuffer>, count: number): number {
  analyser.getFloatTimeDomainData(buf);
  let sum = 0;
  // The newest samples are at the end.
  for (let i = buf.length - count; i < buf.length; i++) {
    const v = buf[i] ?? 0;
    sum += v * v;
  }
  return sum / count;
}

/**
 * Route `video` through a leveling gain, a compressor and a limiter. `start` is the gain this stream
 * settled on before. Returns an idle handle when Web Audio is missing, the source is cross-origin, or
 * `createMediaElementSource` throws. Playback itself is left alone in that case.
 */
export function attachLoudness(video: HTMLMediaElement, start = 1): LoudnessHandle {
  if (!canRouteMediaElement(video)) return idle;
  const ctx = audioContext();
  if (!ctx) return idle;
  // A suspended context would swallow the element's audio. Leave playback on the element
  // until resume succeeds, then a later arm can tap it.
  if (ctx.state !== 'running') {
    void resumeLoudnessContext();
    return idle;
  }
  let source: MediaElementAudioSourceNode;
  try {
    source = ctx.createMediaElementSource(video);
  } catch {
    return idle;
  }
  const leveler = new LoudnessLeveler(start);
  const [shelf, bass] = weighting(ctx);
  const meter = ctx.createAnalyser();
  const level = ctx.createGain();
  const even = compressor(ctx);
  const peaks = limiter(ctx);
  const output = ctx.createGain();
  const nodes: AudioNode[] = [source, shelf, bass, meter, level, even, peaks, output];
  // Long enough for a whole reading at any sample rate up to 80 kHz.
  meter.fftSize = 32768;
  level.gain.value = leveler.gain;
  // The meter is a side branch: it hears the stream as it came.
  source.connect(shelf);
  shelf.connect(bass);
  bass.connect(meter);
  // The gain sits before the compressor and the limiter, so a boost cannot clip.
  source.connect(level);
  level.connect(even);
  even.connect(peaks);
  peaks.connect(output);
  output.connect(outputBus(ctx));

  const samples = new Float32Array(new ArrayBuffer(meter.fftSize * 4));
  const count = Math.min(samples.length, Math.round(((ctx.sampleRate || 48000) * LOUDNESS_LEVEL_MS) / 1000));
  const self = {};
  let muted = video.muted;
  let volume = 1;
  // A muted element gives the graph silence. While another stream is heard this one runs with its
  // element on and its output at 0, so it can be measured. With nothing heard the elements stay
  // muted, and the app does not take the device's audio from another one.
  const listen = () => {
    const want = muted && heard.size === 0;
    if (video.muted === want) return;
    const playing = !video.paused;
    video.muted = want;
    if (!want && muted && playing && video.paused) {
      // The browser wants a gesture before a stream may make sound. Go on without measuring.
      video.muted = true;
      void video.play().catch(() => undefined);
    }
  };
  const apply = () => {
    output.gain.value = muted ? 0 : volume;
    const before = heard.size;
    if (muted) heard.delete(self);
    else heard.add(self);
    if ((before === 0) !== (heard.size === 0)) graphs.forEach((g) => g());
    listen();
  };
  graphs.add(listen);
  apply();
  const timer = window.setInterval(() => {
    if (video.muted || video.paused) return;
    const settling = leveler.settling;
    if (!leveler.add(meanPower(meter, samples, count))) return;
    level.gain.setTargetAtTime(leveler.gain, ctx.currentTime, settling ? FAST_S : SLOW_S);
  }, LOUDNESS_LEVEL_MS);

  return {
    get active() {
      return ctx.state === 'running';
    },
    get gain() {
      return leveler.gain;
    },
    get measured() {
      return leveler.measured;
    },
    setMuted(next) {
      muted = next;
      if (!next) void resumeLoudnessContext();
      apply();
    },
    setVolume(next) {
      volume = Number.isFinite(next) ? Math.min(1, Math.max(0, next)) : 1;
      apply();
    },
    destroy() {
      window.clearInterval(timer);
      graphs.delete(listen);
      if (heard.delete(self) && heard.size === 0) graphs.forEach((g) => g());
      try {
        nodes.forEach((n) => n.disconnect());
      } catch {
        // The graph may already be gone with the element.
      }
    },
  };
}
