import { gameOff } from '../lib/format';
import type { Command, CommandResult, Settings, SourcesState, UiSnapshot } from '../types';
import { BridgeError, DEFAULT_SETTINGS, validateHttpUrl, type Bridge } from './types';
import { placeholderLogo } from '../lib/placeholderLogo';

const DESKTOP_ONLY = 'Available in the desktop app (the browser preview runs the demo only).';
const SETTINGS_KEY = 'endzone.preview.settings';

/** Local, approximate overrides so controls respond in the browser preview. */
interface Overrides {
  directorOn: boolean;
  frozenFeatured: number | null;
  pinned: number | null;
  /** Clicked tile. Featured, but not pinned. */
  chosen: number | null;
  audioFollow: boolean;
  audioTile: number | null;
  forcedLive: Set<number>;
  hidden: Set<number>;
}

function applyOverrides(s: UiSnapshot, o: Overrides): UiSnapshot {
  let featured = o.chosen ?? s.featured;
  if (o.pinned != null) featured = o.pinned;
  else if (!o.directorOn && o.frozenFeatured != null) featured = o.frozenFeatured;
  const audioTile = o.audioFollow ? featured : o.audioTile;
  const tiles = s.tiles
    .map((t) => {
      const forced = o.forcedLive.has(t.index) && t.brk.state !== 'live';
      const brk = forced
        ? { ...t.brk, state: 'live' as const, muted: false, countdown: null, chip: '' }
        : t.brk;
      return {
        ...t,
        brk,
        featured: t.index === featured,
        pinned: t.index === o.pinned,
        audible: t.index === audioTile && !brk.muted,
      };
    })
    .filter((t) => !o.hidden.has(t.index));
  const caption =
    o.pinned != null && s.caption
      ? {
          ...s.caption,
          reason: 'pinned' as const,
          reasonLabel: 'Pinned by you',
          headline: 'You pinned this game',
          context: 'Director paused for this tile · press Enter again or Esc to resume',
        }
      : s.caption;
  return {
    ...s,
    tiles,
    featured,
    pinned: o.pinned,
    directorOn: o.directorOn,
    audioFollow: o.audioFollow,
    audioTile,
    caption,
  };
}

/**
 * Capture controls for the browser preview (used by scripts/screenshots.mjs):
 * `?frame=N` starts the demo timeline at frame N, `&freeze=1` holds it there, `&logos=demo`
 * gives the fictional teams generated placeholder logos (the demo slate has none, so the
 * monogram fallback shows by default).
 */
export function previewParams(search: string): { frame: number; freeze: boolean; logos: boolean } {
  const q = new URLSearchParams(search);
  const n = Number.parseInt(q.get('frame') ?? '', 10);
  return {
    frame: Number.isFinite(n) && n >= 0 ? n : 0,
    freeze: q.get('freeze') === '1',
    logos: q.get('logos') === 'demo',
  };
}

function withPlaceholderLogos(s: UiSnapshot): UiSnapshot {
  return {
    ...s,
    games: s.games.map((g) => ({
      ...g,
      away: { ...g.away, logo: g.away.logo ?? placeholderLogo(g.away) },
      home: { ...g.home, logo: g.home.logo ?? placeholderLogo(g.home) },
    })),
  };
}

/** Browser preview bridge: plays the engine-exported demo timeline (src/demo/timeline.json). */
export class BrowserBridge implements Bridge {
  readonly kind = 'browser' as const;
  private frames: UiSnapshot[] = [];
  private i = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<(s: UiSnapshot) => void>();
  private o: Overrides = {
    directorOn: true,
    frozenFeatured: null,
    pinned: null,
    chosen: null,
    audioFollow: true,
    audioTile: null,
    forcedLive: new Set(),
    hidden: new Set(),
  };
  private sources: SourcesState = { sources: [], tiles: [] };
  private loading: Promise<void> | null = null;

  private freeze = false;
  private logos = false;

  constructor(
    private stepMs = 2000,
    search: string = typeof location !== 'undefined' ? location.search : '',
  ) {
    const p = previewParams(search);
    this.i = p.frame;
    this.freeze = p.freeze;
    this.logos = p.logos;
  }

  private async load() {
    if (!this.loading) {
      this.loading = import('../demo/timeline.json').then((m) => {
        this.frames = (m.default as unknown as UiSnapshot[]) ?? [];
        if (this.i >= this.frames.length) this.i = 0;
      });
    }
    return this.loading;
  }

  private current(): UiSnapshot | null {
    const f = this.frames[this.i];
    if (!f) return null;
    const s = applyOverrides(f, this.o);
    return this.logos ? withPlaceholderLogos(s) : s;
  }

  private emit() {
    const s = this.current();
    if (s) this.listeners.forEach((l) => l(s));
  }

  subscribe(onSnapshot: (s: UiSnapshot) => void): () => void {
    this.listeners.add(onSnapshot);
    void this.load().then(() => {
      this.emit();
      if (!this.timer && this.frames.length > 1 && !this.freeze) {
        this.timer = setInterval(() => {
          this.i = (this.i + 1) % this.frames.length;
          // Clear forced-live once the recording itself is live again.
          const f = this.frames[this.i];
          f?.tiles.forEach((t) => t.brk.state === 'live' && this.o.forcedLive.delete(t.index));
          this.emit();
        }, this.stepMs);
      }
    });
    return () => {
      this.listeners.delete(onSnapshot);
      if (!this.listeners.size && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    };
  }

  async command(cmd: Command): Promise<CommandResult> {
    const cur = this.current();
    const ok = (message: string | null = null): CommandResult => ({ ok: true, message });
    switch (cmd.type) {
      case 'toggle_pin': {
        const t = cur?.tiles.find((x) => x.index === cmd.tile);
        if (this.o.pinned === cmd.tile) this.o.pinned = null;
        else if (t && gameOff(t.brk.state)) {
          return { ok: false, message: 'That game is in break · press B if it’s back' };
        } else {
          this.o.pinned = cmd.tile;
          this.o.chosen = null;
        }
        break;
      }
      case 'feature':
        this.o.pinned = null;
        this.o.chosen = cmd.tile;
        break;
      case 'unpin':
        this.o.pinned = null;
        break;
      case 'set_director':
        this.o.directorOn = cmd.on;
        this.o.frozenFeatured = cmd.on ? null : (cur?.featured ?? null);
        break;
      case 'set_audio_follow':
        this.o.audioFollow = cmd.on;
        this.o.audioTile = cur?.audioTile ?? null;
        break;
      case 'set_audio_tile':
        this.o.audioFollow = false;
        this.o.audioTile = cmd.tile;
        break;
      case 'clear_audio':
        this.o.audioFollow = false;
        this.o.audioTile = null;
        break;
      case 'keep_stream':
        break;
      case 'its_back':
      case 'not_a_break':
        this.o.forcedLive.add(cmd.tile);
        break;
      case 'map_tile':
        break;
      default:
        return { ok: false, message: DESKTOP_ONLY };
    }
    this.emit();
    return ok();
  }

  async getSettings(): Promise<Settings> {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      return raw ? { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) } : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  }

  async saveSettings(patch: Partial<Settings>): Promise<Settings> {
    const next = { ...(await this.getSettings()), ...patch, dataAdapter: 'demo' as const };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable */
    }
    return next;
  }

  async setSecret(): Promise<Settings> {
    throw new BridgeError(DESKTOP_ONLY);
  }

  async listSources(): Promise<SourcesState> {
    return this.sources;
  }

  async addStreamUrl(url: string, hint: string | null): Promise<SourcesState> {
    const err = validateHttpUrl(url);
    if (err) throw new BridgeError(err);
    const id = `src-${this.sources.sources.length + 1}`;
    const host = new URL(url.trim()).hostname;
    this.sources = {
      ...this.sources,
      sources: [
        ...this.sources.sources,
        {
          id,
          label: `HLS stream URL · ${host}`,
          kind: { kind: 'stream_url', url: url.trim(), headers: [] },
          broadcastHint: hint,
          origin: 'HLS stream URL',
        },
      ],
    };
    return this.sources;
  }

  async readManifest(): Promise<never> {
    throw new BridgeError(DESKTOP_ONLY);
  }
  async readChannelStreams(_manifestUrl: string, _channelId: string, _contentType: string): Promise<never> {
    throw new BridgeError(DESKTOP_ONLY);
  }
  async addAddonStream(
    _manifestUrl: string,
    _channelId: string,
    _channelName: string,
    _index: number,
    _contentType: string,
  ): Promise<never> {
    throw new BridgeError(DESKTOP_ONLY);
  }
  async readTuner(): Promise<never> {
    throw new BridgeError(DESKTOP_ONLY);
  }
  async importM3u(): Promise<never> {
    throw new BridgeError(DESKTOP_ONLY);
  }
  async addChannel(): Promise<never> {
    throw new BridgeError(DESKTOP_ONLY);
  }

  async removeSource(id: string): Promise<SourcesState> {
    this.sources = { ...this.sources, sources: this.sources.sources.filter((s) => s.id !== id) };
    return this.sources;
  }

  async tryMirror(_tile: number): Promise<SourcesState> {
    throw new BridgeError('No other stream for this game');
  }

  async watchGame(): Promise<number> {
    throw new BridgeError('Add a stream in Sources. Looking up an add-on channel is desktop only.');
  }

  async assignSource(tile: number, sourceId: string | null): Promise<SourcesState> {
    while (this.sources.tiles.length <= tile && this.sources.tiles.length < 8) {
      const index = this.sources.tiles.length;
      this.sources.tiles.push({
        index,
        sourceId: null,
        gameId: null,
        matchedBy: null,
        delayMs: 0,
        detection: 'data_only',
      });
    }
    const row = this.sources.tiles.find((t) => t.index === tile);
    if (row) row.sourceId = sourceId;
    if (sourceId == null) this.o.hidden.add(tile);
    else this.o.hidden.delete(tile);
    this.emit();
    return this.sources;
  }

  async openExternal(url: string): Promise<void> {
    if (validateHttpUrl(url)) return;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  /** The browser preview has no data feed; nothing to retry. */
  async retryData(): Promise<void> {}

  async openProviderWindow(_tile: number, url: string): Promise<void> {
    return this.openExternal(url);
  }
}
