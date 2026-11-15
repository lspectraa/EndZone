import type Hls from 'hls.js';
import type { Player } from './types';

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
  private destroyed = false;

  constructor(
    private url: string,
    private headers: [string, string][] = [],
  ) {
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.autoplay = true;
    this.video.setAttribute('aria-hidden', 'true');
  }

  attach(container: HTMLElement): void {
    container.prepend(this.video);
    void this.load();
  }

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
    this.video.muted = muted;
  }

  setQuality(q: 'featured' | 'small'): void {
    this.quality = q;
    this.applyQuality();
  }

  private applyQuality() {
    if (!this.hls) return;
    if (this.quality === 'featured') {
      this.hls.autoLevelCapping = -1;
      return;
    }
    const levels = this.hls.levels ?? [];
    let cap = -1;
    levels.forEach((l, i) => {
      if ((l.height ?? 0) <= 720) cap = i;
    });
    this.hls.autoLevelCapping = cap;
  }

  destroy(): void {
    this.destroyed = true;
    this.hls?.destroy();
    this.hls = null;
    this.video.removeAttribute('src');
    this.video.load();
    this.video.remove();
  }
}
