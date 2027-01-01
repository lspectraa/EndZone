import type Hls from 'hls.js';
import { liveCatchUpPlan, onAppForeground } from './liveEdge';
import {
  attachLoudness,
  loudnessContextRunning,
  resumeLoudnessContext,
  type LoudnessHandle,
} from './loudness';
import { loadSourceTrim, nativeElementVolume, saveSourceTrim } from './sourceTrim';
import type { CapturedFrame, Player } from './types';

/** Plain-words playback errors. Never include the URL: it can carry access tokens. */
export const STREAM_ERRORS = {
  network: "Couldn't load the stream. Check the URL, or whether the server is up and reachable.",
  timeout: "The stream didn't start in time. Check the URL, or whether the server is up and reachable.",
  notFound: "The stream wasn't found (HTTP 404). Check the URL.",
  media: 'The stream loaded but its video couldn’t be decoded.',
  playlist: "The stream's playlist couldn't be read. It may not be a valid HLS stream.",
  codec: "This stream's video format isn't supported by the built-in player.",
  unsupported: "This stream's address isn't supported by the built-in player.",
  encrypted: "The stream is encrypted and its key couldn't be loaded.",
  other: 'This stream can’t play in the built-in player.',
} as const;

// A key that times out is an encryption problem (ENCRYPTED_DETAILS), not a slow server.
const TIMEOUT_DETAILS = new Set(['manifestLoadTimeOut', 'levelLoadTimeOut', 'fragLoadTimeOut']);
const PLAYLIST_DETAILS = new Set(['manifestParsingError', 'levelParsingError']);
const CODEC_DETAILS = new Set(['bufferAddCodecError', 'manifestIncompatibleCodecsError']);
const ENCRYPTED_DETAILS = new Set(['fragDecryptError', 'keyLoadError', 'keyLoadTimeOut']);
const MEDIA_DETAILS = new Set(['fragParsingError', 'bufferAppendError', 'remuxAllocError']);

function refused(status: number): string {
  return `The server refused the stream (HTTP ${status}).`;
}

function withStatus(base: string, status: number | undefined): string {
  if (status == null || status <= 0) return base;
  return `${base} The server responded with HTTP ${status}.`;
}

/**
 * Map an hls.js fatal error (type, detail, HTTP status) or a media-element error code to a
 * message. Known causes are named. Nothing from the URL or the raw exception is copied in.
 */
export function streamErrorMessage(
  kind: string | number | undefined,
  detail?: string,
  status?: number,
): string {
  const http = typeof status === 'number' && status > 0 ? status : undefined;
  if (detail && TIMEOUT_DETAILS.has(detail)) return STREAM_ERRORS.timeout;
  if (detail && PLAYLIST_DETAILS.has(detail)) return STREAM_ERRORS.playlist;
  if (detail && CODEC_DETAILS.has(detail)) return STREAM_ERRORS.codec;
  if (detail && ENCRYPTED_DETAILS.has(detail)) return withStatus(STREAM_ERRORS.encrypted, http);
  if (http === 404) return STREAM_ERRORS.notFound;
  if (http === 401 || http === 403) return refused(http);
  if (kind === 'networkError' || kind === 2) return withStatus(STREAM_ERRORS.network, http);
  if (kind === 4) return STREAM_ERRORS.unsupported;
  if (kind === 'mediaError' || kind === 3 || (detail != null && MEDIA_DETAILS.has(detail)))
    return STREAM_ERRORS.media;
  return STREAM_ERRORS.other;
}

/** Index passed to hls.js `autoLevelCapping`. `-1` means no cap. */
export function levelCapIndex(levels: { height?: number }[], limit: number | null): number {
  if (limit == null) return -1;
  let cap = -1;
  let lowest = -1;
  let lowestHeight = Number.POSITIVE_INFINITY;
  levels.forEach((level, i) => {
    const height = level.height ?? 0;
    if (height > 0 && height < lowestHeight) {
      lowestHeight = height;
      lowest = i;
    }
    if (height <= limit) cap = i;
  });
  return cap === -1 ? lowest : cap;
}

/**
 * Built-in player for HLS/HTTP URLs: hls.js (MSE) where available, native HLS otherwise
 * (WebKit). Small tiles cap the level at ≈720p (GameDay-TV pattern, research §2.5).
 * Request headers from add-on `proxyHeaders` can't be set from a webview for media requests
 * except via hls.js xhrSetup, which is used when present.
 */
export class HlsPlayer implements Player {
  readonly backend = 'hls' as const;
  readonly canReadFrames = true;
  readonly isExternalWindow = false;
  private video: HTMLVideoElement;
  private hls: Hls | null = null;
  private quality: 'featured' | 'small' = 'small';
  private maxHeight: number | null = null;
  private destroyed = false;
  private errorCb: ((message: string) => void) | null = null;
  private failed = false;
  private grab: HTMLCanvasElement | null = null;
  private stopForeground: (() => void) | null = null;
  /** True from attach until the first frame, so catch-up does not restart an opening stream. */
  private loading = false;
  /** True while a live reload is in flight, so a second catch-up cannot start another. */
  private reloading = false;
  private loudness: LoudnessHandle | null = null;
  private muted = true;
  private volume = 1;
  /** Remembered per-source trim for native playback. 1 until a trim is loaded. */
  private trim = 1;
  /** True after `armLoudness` has decided whether Web Audio can tap this stream. */
  private loudnessArmed = false;
  private trimTimer = 0;

  constructor(
    private url: string,
    private headers: [string, string][] = [],
  ) {
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.autoplay = true;
    this.video.setAttribute('aria-hidden', 'true');
    // Native playback (and hls.js when the media element itself gives up).
    this.video.addEventListener('error', () => this.fail(this.video.error?.code));
    this.stopForeground = onAppForeground(() => {
      resumeLoudnessContext();
      this.catchUpLive();
    });
  }

  onError(cb: (message: string) => void): void {
    this.errorCb = cb;
  }

  private fail(kind?: string | number, detail?: string, status?: number) {
    if (this.destroyed || this.failed) return;
    this.failed = true;
    this.errorCb?.(streamErrorMessage(kind, detail, status));
  }

  attach(container: HTMLElement): void {
    container.prepend(this.video);
    this.loading = true;
    this.video.addEventListener('loadeddata', this.onMediaReady);
    this.video.addEventListener('playing', this.onMediaReady);
    void this.load();
  }

  /**
   * True when Web Audio leveling is running. False after arming when the stream is native or
   * cross-origin. Undefined until the media is ready and leveling has been tried.
   */
  get loudnessActive(): boolean | undefined {
    if (this.loudness?.active) return true;
    if (!this.loudnessArmed) return undefined;
    return false;
  }

  /** After the media has a source, try Web Audio leveling. Cross-origin native HLS stays on the element. */
  private armLoudness(): void {
    if (this.destroyed || this.loudness?.active) return;
    const src = this.video.currentSrc || this.video.src;
    if (!src) return;
    this.trim = loadSourceTrim(this.url);
    if (this.loudness && !this.loudness.active) {
      void resumeLoudnessContext().then(() => {
        if (this.destroyed) return;
        if (this.loudness?.active) {
          this.video.volume = 1;
          this.loudness.setMuted(this.muted);
          this.loudness.setVolume(this.volume);
          return;
        }
        this.applyElementVolume();
      });
      return;
    }
    // It starts at the gain this stream settled on before, not at 1 (ez-082).
    const handle = attachLoudness(this.video, this.trim);
    if (!handle.active) {
      // Native / cross-origin, or the context is still suspended: keep audio on the element.
      this.loudnessArmed = true;
      this.applyElementVolume();
      if (!loudnessContextRunning()) {
        void resumeLoudnessContext().then(() => {
          if (this.destroyed || this.loudness?.active) return;
          if (!loudnessContextRunning()) return;
          this.loudnessArmed = false;
          this.armLoudness();
        });
      }
      return;
    }
    this.loudnessArmed = true;
    this.loudness = handle;
    // The graph applies master volume. Full element volume keeps the meter unscaled.
    this.video.volume = 1;
    handle.setMuted(this.muted);
    handle.setVolume(this.volume);
    if (!this.trimTimer) {
      this.trimTimer = window.setInterval(() => {
        if (this.destroyed || !this.loudness?.active || !this.loudness.measured) return;
        saveSourceTrim(this.url, this.loudness.gain);
      }, 2_000);
    }
  }

  /** Native path: master volume times the remembered trim. Never stacked on the Web Audio graph. */
  private applyElementVolume(): void {
    const next = nativeElementVolume(this.volume, this.trim);
    if (this.video.volume !== next) this.video.volume = next;
  }

  private onMediaReady = (): void => {
    this.loading = false;
    this.reloading = false;
    this.armLoudness();
  };

  /** hls.js is loaded lazily so the demo and provider-only setups don't pay for it. */
  private async load() {
    const safeHeaders = this.headers.filter(([k]) => !/^(referer|user-agent|origin)$/i.test(k));
    const { default: HlsCtor } = await import('hls.js');
    if (this.destroyed) return;
    if (HlsCtor.isSupported()) {
      this.hls = new HlsCtor({
        capLevelToPlayerSize: true,
        lowLatencyMode: false,
        xhrSetup: (xhr) => {
          // Browsers forbid Referer/User-Agent here; other headers are passed through.
          for (const [k, v] of safeHeaders) xhr.setRequestHeader(k, v);
        },
      });
      // hls.js retries recoverable errors itself; only fatal ones end playback.
      this.hls.on(HlsCtor.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        const status = data.response?.code;
        this.fail(data.type, data.details, typeof status === 'number' ? status : undefined);
      });
      this.hls.loadSource(this.url);
      this.hls.attachMedia(this.video);
      this.applyQuality();
    } else {
      // Native HLS (WebKit) or progressive file.
      this.video.src = this.url;
    }
    void this.video.play().catch(() => undefined);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    // On the graph, the graph mutes: its stream may be measured while it is not heard (ez-082).
    if (this.loudness) this.loudness.setMuted(muted);
    else this.video.muted = muted;
    if (!muted) {
      void resumeLoudnessContext().then(() => {
        if (!this.destroyed) this.armLoudness();
      });
    } else if (!this.loudness && loudnessContextRunning()) {
      this.armLoudness();
    }
    if (!this.loudness?.active) this.applyElementVolume();
  }

  setVolume(volume: number): void {
    const v = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
    this.volume = v;
    if (this.loudness?.active) {
      if (this.video.volume !== 1) this.video.volume = 1;
      this.loudness.setVolume(v);
      return;
    }
    if (this.loudness && !this.loudness.active) {
      void resumeLoudnessContext();
    }
    this.applyElementVolume();
  }

  setQuality(q: 'featured' | 'small'): void {
    this.quality = q;
    this.applyQuality();
  }

  setMaxHeight(height: number | null): void {
    this.maxHeight = height;
    this.applyQuality();
  }

  private applyQuality() {
    if (!this.hls) return;
    const limit = this.maxHeight ?? (this.quality === 'featured' ? null : 720);
    if (limit == null) {
      this.hls.autoLevelCapping = -1;
      return;
    }
    this.hls.autoLevelCapping = levelCapIndex(this.hls.levels ?? [], limit);
  }

  setCaptions(on: boolean): void {
    const tracks = this.video.textTracks;
    for (let i = 0; i < (tracks?.length ?? 0); i++) {
      const t = tracks[i];
      if (t && (t.kind === 'captions' || t.kind === 'subtitles')) t.mode = on ? 'showing' : 'hidden';
    }
  }

  setPictureInPicture(on: boolean): void {
    const doc = document as Document & {
      pictureInPictureElement?: Element | null;
      exitPictureInPicture?: () => Promise<void>;
    };
    const v = this.video as HTMLVideoElement & { requestPictureInPicture?: () => Promise<unknown> };
    if (on && doc.pictureInPictureElement !== v) void v.requestPictureInPicture?.().catch(() => undefined);
    else if (!on && doc.pictureInPictureElement === v)
      void doc.exitPictureInPicture?.().catch(() => undefined);
  }

  captureFrame(opts?: { bands?: boolean }): CapturedFrame | null {
    const v = this.video;
    if (this.destroyed || v.readyState < 2 || v.videoWidth < 2 || v.videoHeight < 2) return null;
    const scale = Math.min(416 / v.videoWidth, 234 / v.videoHeight, 1);
    const w = Math.max(16, Math.round(v.videoWidth * scale));
    const h = Math.max(9, Math.round(v.videoHeight * scale));
    if (w > 640 || h > 400) return null;
    if (!this.grab) this.grab = document.createElement('canvas');
    fitCanvas(this.grab, w, h);
    const ctx = this.grab.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    try {
      ctx.drawImage(v, 0, 0, w, h);
      const motion = grayOf(ctx, w, h);
      // No system text engine (Linux): the shell would drop the bands unread (ez-006 PERF-3).
      const ocr = opts?.bands === false ? null : captureBands(v);
      return { width: w, height: h, gray: motion, ...(ocr ? { ocr } : {}) };
    } catch {
      return null;
    }
  }

  /**
   * After the app was in the background, jump to the live edge (or reload if the paused point
   * is too far behind). Live sports should not resume from a stale timestamp.
   */
  catchUpLive(): void {
    if (this.destroyed || this.failed || this.loading || this.reloading) return;
    const video = this.video;
    const seekable = video.seekable;
    const seekableStart = seekable.length > 0 ? seekable.start(0) : null;
    const seekableEnd = seekable.length > 0 ? seekable.end(seekable.length - 1) : null;
    const liveSync =
      this.hls && typeof this.hls.liveSyncPosition === 'number' ? this.hls.liveSyncPosition : null;
    const plan = liveCatchUpPlan({
      currentTime: video.currentTime,
      liveSyncPosition: liveSync,
      seekableStart,
      seekableEnd,
      readyState: video.readyState,
      paused: video.paused,
      ended: video.ended,
    });
    switch (plan.action) {
      case 'none':
        if (video.paused) void video.play().catch(() => undefined);
        return;
      case 'seek':
        video.currentTime = plan.target;
        void video.play().catch(() => undefined);
        return;
      case 'reload':
        this.reloadLive();
        return;
      default: {
        const _never: never = plan;
        void _never;
      }
    }
  }

  reloadAtLiveEdge(): boolean {
    if (this.destroyed || this.failed || this.loading) return false;
    // An earlier reload that never brought a picture must not hold this one back.
    this.reloading = false;
    this.reloadLive();
    return true;
  }

  private reloadLive(): void {
    if (this.destroyed || this.reloading) return;
    this.reloading = true;
    if (this.hls) {
      this.hls.stopLoad();
      this.hls.loadSource(this.url);
      this.hls.startLoad(-1);
    } else if (this.video.src) {
      const src = this.video.src;
      this.video.removeAttribute('src');
      this.video.load();
      this.video.src = src;
    }
    void this.video.play().catch(() => undefined);
  }

  destroy(): void {
    this.destroyed = true;
    if (this.trimTimer) {
      window.clearInterval(this.trimTimer);
      this.trimTimer = 0;
    }
    if (this.loudness?.active && this.loudness.measured) saveSourceTrim(this.url, this.loudness.gain);
    this.loudness?.destroy();
    this.loudness = null;
    this.video.volume = this.volume;
    this.stopForeground?.();
    this.stopForeground = null;
    this.video.removeEventListener('loadeddata', this.onMediaReady);
    this.video.removeEventListener('playing', this.onMediaReady);
    this.hls?.destroy();
    this.hls = null;
    this.video.removeAttribute('src');
    this.video.load();
    this.video.remove();
  }
}

/** Bands a little taller than the edge the core treats as a scorebug. */
const TOP_FRAC = 0.35;
const BOTTOM_FRAC = 0.3;
const OCR_MAX_W = 1280;

let bandCanvas: HTMLCanvasElement | null = null;

function captureBands(video: HTMLVideoElement): NonNullable<CapturedFrame['ocr']> | null {
  const srcW = video.videoWidth;
  const srcH = video.videoHeight;
  const scale = Math.min(OCR_MAX_W / srcW, 2);
  const w = Math.max(16, Math.round(srcW * scale));
  const topH = Math.max(8, Math.round(srcH * TOP_FRAC * scale));
  const botH = Math.max(8, Math.round(srcH * BOTTOM_FRAC * scale));
  const h = topH + botH;
  if (w > OCR_MAX_W || h > 800) return null;
  if (!bandCanvas) bandCanvas = document.createElement('canvas');
  fitCanvas(bandCanvas, w, h);
  const ctx = bandCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, srcW, srcH * TOP_FRAC, 0, 0, w, topH);
  ctx.drawImage(video, 0, srcH * (1 - BOTTOM_FRAC), srcW, srcH * BOTTOM_FRAC, 0, topH, w, botH);
  return {
    width: w,
    height: h,
    top: topH,
    top_frac: TOP_FRAC,
    bottom_frac: BOTTOM_FRAC,
    gray: grayOf(ctx, w, h),
  };
}

/**
 * Size a capture canvas. Setting `width` or `height` reallocates and clears the backing store
 * even to the same value, so it is only done when the sample size changes (ez-006 PERF-7). The
 * draws that follow always cover the whole canvas with an opaque video frame.
 */
export function fitCanvas(canvas: { width: number; height: number }, w: number, h: number): void {
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
}

function grayOf(ctx: CanvasRenderingContext2D, w: number, h: number): string {
  return base64Bytes(grayBytes(ctx.getImageData(0, 0, w, h).data, w * h));
}

/** BT.601 luma of `n` RGBA pixels, one byte each. */
export function grayBytes(rgba: ArrayLike<number>, n: number): Uint8Array {
  const bytes = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const r = rgba[o] ?? 0;
    const g = rgba[o + 1] ?? 0;
    const b = rgba[o + 2] ?? 0;
    bytes[i] = (r * 299 + g * 587 + b * 114) / 1000;
  }
  return bytes;
}

const B64 = Uint8Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', (c) =>
  c.charCodeAt(0),
);
const ascii = new TextDecoder();

/**
 * Standard padded base64, the same text `btoa` gives for these bytes. Written through a table
 * into a byte buffer: spreading samples into `String.fromCharCode` cost 4 ms per motion sample
 * and 26 ms per OCR band on the webview's main thread (ez-006 PERF-1). A webview that has its own
 * encoder (Chromium 140, Safari 18.2) writes the band in 0.05 ms and not 1.6 (ez-039).
 */
export function base64Bytes(bytes: Uint8Array & { toBase64?: () => string }): string {
  if (bytes.toBase64) return bytes.toBase64();
  const n = bytes.length;
  const out = new Uint8Array(Math.ceil(n / 3) * 4);
  let o = 0;
  let i = 0;
  for (; i + 2 < n; i += 3) {
    const v = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out[o++] = B64[v >> 18]!;
    out[o++] = B64[(v >> 12) & 63]!;
    out[o++] = B64[(v >> 6) & 63]!;
    out[o++] = B64[v & 63]!;
  }
  const rest = n - i;
  if (rest > 0) {
    const v = (bytes[i]! << 16) | (rest === 2 ? bytes[i + 1]! << 8 : 0);
    out[o++] = B64[v >> 18]!;
    out[o++] = B64[(v >> 12) & 63]!;
    out[o++] = rest === 2 ? B64[(v >> 6) & 63]! : 61;
    out[o] = 61;
  }
  return ascii.decode(out);
}
