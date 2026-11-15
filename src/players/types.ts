import type { SourceKind } from '../types';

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
  /** Featured tiles may use full quality; small tiles request ≈720p. */
  setQuality(q: 'featured' | 'small'): void;
  destroy(): void;
}

export type PlayerFactory = (source: SourceKind, tile: number) => Player;
