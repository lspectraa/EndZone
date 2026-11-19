/**
 * Player abstraction (ADR-004). Every tile renders through one of these backends.
 * Never attempts to play or bypass DRM: protected services use the provider-window backend.
 */
export interface Player {
  readonly backend: 'hls' | 'demo' | 'embed' | 'provider' | 'mpv' | 'unsupported';
  /** Whether decoded frames are readable (enables scorebug confirmation). */
  readonly canReadFrames: boolean;
  /** Renders in a separate window (provider window, mpv); the tile shows a placeholder. */
  readonly isExternalWindow: boolean;
  attach(container: HTMLElement): void;
  setMuted(muted: boolean): void;
  /** Master volume, 0–1, for every stream (a client gain on top of mute). */
  setVolume(volume: number): void;
  /** Featured tiles may use full quality; small tiles request ≈720p. */
  setQuality(q: 'featured' | 'small'): void;
  /**
   * One downscaled grayscale frame, or null when the picture isn't readable
   * (not ready, or the canvas is tainted). Provider windows never implement this.
   */
  captureFrame?(): CapturedFrame | null;
  /** Called once when playback fails for good, with a short message that never includes the URL. */
  onError?(cb: (message: string) => void): void;
  destroy(): void;
}

/** A small grayscale sample of a decoded frame. `gray` is base64, one byte per pixel. */
export interface CapturedFrame {
  width: number;
  height: number;
  gray: string;
  /**
   * Top and bottom bands at a larger size, for the system text engine.
   * `gray` is the top band stacked on the bottom band.
   */
  ocr?: {
    width: number;
    height: number;
    top: number;
    top_frac: number;
    bottom_frac: number;
    gray: string;
  };
}
