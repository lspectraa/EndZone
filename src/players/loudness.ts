/**
 * Loudness leveling for decoded streams (ez-043).
 *
 * hls.js plays through Media Source, whose blob URL is same-origin, so Web Audio can read it.
 * A native HLS `<video src>` on a cross-origin host cannot be routed without CORS, and asking
 * for CORS would break streams that do not send it. Those keep the element's own mute and volume.
 *
 * While the graph is active the element stays at full volume. The analyser hears the decoded
 * stream, and the output gain alone applies the master volume.
 *
 * The leveling window is long enough to even out stream-to-stream loudness (ez-057). A short
 * window pumped between commentary and crowd noise.
 */

/** Target RMS the leveling gain aims for. Quiet streams rise; loud ones ease down. */
export const LOUDNESS_TARGET_RMS = 0.12;
/** How far the leveling gain may move from unity. */
export const LOUDNESS_GAIN_MIN = 0.35;
export const LOUDNESS_GAIN_MAX = 2.4;
/** Time constant for the leveling gain, so a step does not zipper. */
export const LOUDNESS_LEVEL_SMOOTH_S = 1.2;
/** How much of the new target is mixed in on each sample. Slow, so crowd peaks do not pump. */
export const LOUDNESS_GAIN_BLEND = 0.05;
/** Ceiling of the post-compressor limiter, in dB. */
export const LOUDNESS_LIMITER_THRESHOLD_DB = -1;
/** How often the analyser is read. */
export const LOUDNESS_LEVEL_MS = 400;
/** RMS samples averaged before the gain moves (~3 s at LOUDNESS_LEVEL_MS). */
export const LOUDNESS_RMS_WINDOW = 8;
const RMS_FLOOR = 0.004;

export interface LoudnessHandle {
  /** True only while the graph is tapped and the audio context is running. */
  readonly active: boolean;
  /** Current leveling gain. 1 when the graph is idle. */
  readonly gain: number;
  /** True after the RMS window has measured real audible samples and moved the gain. */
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

function audioContext(): AudioContext | null {
  const Ctor =
    typeof AudioContext !== 'undefined'
      ? AudioContext
      : typeof window !== 'undefined'
        ? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;
  if (!Ctor) return null;
  if (!shared || shared.state === 'closed') shared = new Ctor();
  return shared;
}

/** Drop the shared context so a later attach builds a fresh one. */
export function resetLoudnessContext(): void {
  shared = null;
}

/** True when the shared context exists and is running. */
export function loudnessContextRunning(): boolean {
  return shared?.state === 'running';
}

/** Resume the shared context after a gesture, an unmute, or a return to the foreground. */
export function resumeLoudnessContext(): Promise<void> {
  const ctx = shared;
  if (!ctx || ctx.state !== 'suspended') return Promise.resolve();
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

/** Mean of the RMS window. Empty or silent windows leave the caller on the last reading. */
export function integratedRms(samples: readonly number[]): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const v of samples) sum += v;
  return sum / samples.length;
}

/** Next leveling gain from a measured RMS, clamped so silence does not explode. */
export function nextLoudnessGain(rms: number, current: number): number {
  if (!Number.isFinite(rms) || rms < RMS_FLOOR) return current;
  const wanted = LOUDNESS_TARGET_RMS / rms;
  const blended = current * (1 - LOUDNESS_GAIN_BLEND) + wanted * LOUDNESS_GAIN_BLEND;
  return Math.min(LOUDNESS_GAIN_MAX, Math.max(LOUDNESS_GAIN_MIN, blended));
}

function rmsOf(analyser: AnalyserNode, buf: Float32Array<ArrayBuffer>): number {
  analyser.getFloatTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i] ?? 0;
    sum += v * v;
  }
  return Math.sqrt(sum / buf.length);
}

function limiter(ctx: AudioContext): DynamicsCompressorNode {
  const node = ctx.createDynamicsCompressor();
  node.threshold.value = LOUDNESS_LIMITER_THRESHOLD_DB;
  node.knee.value = 0;
  node.ratio.value = 20;
  node.attack.value = 0.001;
  node.release.value = 0.05;
  return node;
}

/**
 * Route `video` through a leveling gain, a compressor and a limiter. Returns an idle handle when
 * Web Audio is missing, the source is cross-origin, or `createMediaElementSource` throws.
 * Playback itself is left alone in that case.
 */
export function attachLoudness(video: HTMLMediaElement): LoudnessHandle {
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
  bindResume();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -24;
  compressor.knee.value = 18;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.25;
  const level = ctx.createGain();
  const ceiling = limiter(ctx);
  const output = ctx.createGain();
  // Level sits before the compressor and limiter so a boost cannot clip the destination.
  source.connect(analyser);
  analyser.connect(level);
  level.connect(compressor);
  compressor.connect(ceiling);
  ceiling.connect(output);
  output.connect(ctx.destination);
  resumeLoudnessContext();

  const samples = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
  const windowRms: number[] = [];
  let gain = 1;
  let measured = false;
  let muted = video.muted;
  let volume = 1;
  const apply = () => {
    output.gain.value = muted ? 0 : volume;
  };
  apply();
  const timer = window.setInterval(() => {
    if (muted) return;
    windowRms.push(rmsOf(analyser, samples));
    if (windowRms.length > LOUDNESS_RMS_WINDOW) windowRms.shift();
    if (windowRms.length < LOUDNESS_RMS_WINDOW) return;
    const rms = integratedRms(windowRms);
    // Silence and a still-filling window leave the default gain of 1; do not treat that as a trim.
    if (!Number.isFinite(rms) || rms < RMS_FLOOR) return;
    gain = nextLoudnessGain(rms, gain);
    measured = true;
    level.gain.setTargetAtTime(gain, ctx.currentTime, LOUDNESS_LEVEL_SMOOTH_S);
  }, LOUDNESS_LEVEL_MS);

  return {
    get active() {
      return ctx.state === 'running';
    },
    get gain() {
      return gain;
    },
    get measured() {
      return measured;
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
      try {
        source.disconnect();
        analyser.disconnect();
        level.disconnect();
        compressor.disconnect();
        ceiling.disconnect();
        output.disconnect();
      } catch {
        // The graph may already be gone with the element.
      }
    },
  };
}
