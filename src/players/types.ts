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
  /**
   * True when Web Audio leveling is running. False when this stream plays native/cross-origin
   * and cannot be tapped. Absent on backends that do not level.
   */
  readonly loudnessActive?: boolean | undefined;
  /** Featured tiles may use full quality; small tiles request ≈720p. */
  setQuality(q: 'featured' | 'small'): void;
  /** Quality menu: cap every visible tile at this height (null = Auto, by tile size). */
  setMaxHeight?(height: number | null): void;
  /** Broadcast closed captions (608/708) on or off. Not the director's caption. */
  setCaptions?(on: boolean): void;
  /** Pop the picture out (picture-in-picture) or bring it back. */
  setPictureInPicture?(on: boolean): void;
  /**
   * One downscaled grayscale frame, or null when the picture isn't readable
   * (not ready, or the canvas is tainted). Provider windows never implement this.
   */
  /** `bands: false` skips the larger OCR bands where no system text engine reads them. */
  captureFrame?(opts?: { bands?: boolean }): CapturedFrame | null;
  /** Called once when playback fails for good, with a short message that never includes the URL. */
  onError?(cb: (message: string) => void): void;
  /** Jump a live stream to the live edge after the app returns from the background. */
  catchUpLive?(): void;
  /**
   * The picture froze: load this stream again and start at its live edge (ez-054). False when there
   * is nothing to reload, because the stream failed or never started.
   */
  reloadAtLiveEdge?(): boolean;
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
