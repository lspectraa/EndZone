/**
 * Loudness leveling for decoded streams (ez-043).
 *
 * hls.js plays through Media Source, whose blob URL is same-origin, so Web Audio can read it.
 * A native HLS `<video src>` on a cross-origin host cannot be routed without CORS, and asking
 * for CORS would break streams that do not send it. Those keep the element's own mute and volume.
 */

/** Target RMS the leveling gain aims for. Quiet streams rise; loud ones ease down. */
export const LOUDNESS_TARGET_RMS = 0.12;
/** How far the leveling gain may move from unity. */
export const LOUDNESS_GAIN_MIN = 0.35;
export const LOUDNESS_GAIN_MAX = 2.4;
const LEVEL_MS = 120;
const RMS_FLOOR = 0.004;

export interface LoudnessHandle {
  readonly active: boolean;
  setMuted(muted: boolean): void;
  setVolume(volume: number): void;
  destroy(): void;
}

const idle: LoudnessHandle = {
  active: false,
  setMuted() {},
  setVolume() {},
  destroy() {},
};

let shared: AudioContext | null = null;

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

/** Next leveling gain from a measured RMS, clamped so silence does not explode. */
export function nextLoudnessGain(rms: number, current: number): number {
  if (!Number.isFinite(rms) || rms < RMS_FLOOR) return current;
  const wanted = LOUDNESS_TARGET_RMS / rms;
  const blended = current * 0.82 + wanted * 0.18;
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

/**
 * Route `video` through a compressor and a leveling gain. Returns an idle handle when Web Audio
 * is missing, the source is cross-origin, or `createMediaElementSource` throws. Playback itself
 * is left alone in that case.
 */
export function attachLoudness(video: HTMLMediaElement): LoudnessHandle {
  if (!canRouteMediaElement(video)) return idle;
  const ctx = audioContext();
  if (!ctx) return idle;
  let source: MediaElementAudioSourceNode;
  try {
    source = ctx.createMediaElementSource(video);
  } catch {
    return idle;
  }
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -24;
  compressor.knee.value = 18;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.25;
  const level = ctx.createGain();
  const output = ctx.createGain();
  source.connect(analyser);
  analyser.connect(compressor);
  compressor.connect(level);
  level.connect(output);
  output.connect(ctx.destination);
  void ctx.resume().catch(() => undefined);

  const samples = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
  let gain = 1;
  let muted = video.muted;
  let volume = video.volume;
  const apply = () => {
    output.gain.value = muted ? 0 : volume;
  };
  apply();
  const timer = window.setInterval(() => {
    if (muted) return;
    gain = nextLoudnessGain(rmsOf(analyser, samples), gain);
    level.gain.value = gain;
  }, LEVEL_MS);

  return {
    active: true,
    setMuted(next) {
      muted = next;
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
        compressor.disconnect();
        level.disconnect();
        output.disconnect();
      } catch {
        // The graph may already be gone with the element.
      }
    },
  };
}
