import type { SourceKind } from '../types';
import { DemoFieldPlayer } from './demoField';
import { HlsPlayer } from './hlsPlayer';
import type { Player } from './types';

export type { CapturedFrame, Player } from './types';
export { DemoFieldPlayer } from './demoField';

/** A tile that renders a note instead of video (provider window, mpv window, unsupported). */
export class NotePlayer implements Player {
  readonly canReadFrames = false;
  constructor(
    readonly backend: 'provider' | 'mpv' | 'unsupported' | 'embed',
    readonly isExternalWindow: boolean,
  ) {}
  attach(): void {}
  setMuted(): void {}
  setVolume(): void {}
  setQuality(): void {}
  destroy(): void {}
}

/** True when the URL is something the webview player can try (HLS or progressive). */
export function webPlayable(url: string): boolean {
  const path = url.split(/[?#]/)[0]?.toLowerCase() ?? '';
  return !(path.endsWith('.ts') || /\/auto\/v[\d.]+$/.test(path));
}

/** Pick the backend for a source (ADR-004). */
export function createPlayer(source: SourceKind, tile: number, opts: { useMpvForTuners: boolean }): Player {
  switch (source.kind) {
    case 'demo':
      return new DemoFieldPlayer(tile * 1.7 + 0.3);
    case 'stream_url':
      return webPlayable(source.url)
        ? new HlsPlayer(source.url, source.headers ?? [])
        : new NotePlayer(opts.useMpvForTuners ? 'mpv' : 'unsupported', opts.useMpvForTuners);
    case 'tuner':
      if (webPlayable(source.url)) return new HlsPlayer(source.url);
      return new NotePlayer(opts.useMpvForTuners ? 'mpv' : 'unsupported', opts.useMpvForTuners);
    case 'video_embed':
      return new NotePlayer('embed', false);
    case 'provider_window':
      return new NotePlayer('provider', true);
  }
}
