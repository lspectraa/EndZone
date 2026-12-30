import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type {
  AddonInfo,
  ChannelView,
  ClipSourceCheck,
  ClipSourceStatus,
  Command,
  CommandResult,
  DetectedKind,
  DisplayMode,
  EntryChange,
  FeedCheck,
  FeedStatusView,
  GameDetail,
  FoundStream,
  NewsPage,
  NewsQuery,
  RosterTeam,
  LinearChannel,
  ManifestRead,
  SaveSourceRequest,
  Settings,
  SourcePreview,
  SourcesState,
  TestVerdict,
  UiSnapshot,
} from '../types';
import type { PadSnapshot } from '../lib/input/gamepad';
import { SnapshotFeed, type Update, type Whole } from './patch';
import { BridgeError, type Bridge, type TileWas } from './types';

/** What to say when this platform's capability doesn't grant a command (desktop-only, phone-only). */
const NOT_HERE: Record<string, string> = {
  open_provider_window: 'Provider windows open in the desktop app.',
  save_state_now: 'Desktop updates are only in the desktop app.',
  get_display_mode: 'Game Mode detection is in the desktop app.',
  window_mode: 'Fullscreen isn’t available here',
  keep_awake: 'The phone keeps its own screen on.',
  mobile_media: 'Phone features are only in the Android app.',
};

/**
 * The text a failed command shows. Tauri's ACL refusal ("open_provider_window not allowed on
 * window …, referenced by: capability: desktop …") becomes a plain sentence; other errors pass
 * through unchanged.
 */
export function bridgeErrorText(cmd: string, e: unknown): string {
  const raw = typeof e === 'string' ? e : e instanceof Error ? e.message : 'Command failed';
  const denied = raw.startsWith(`${cmd} not allowed`) || raw.startsWith('command not allowed on any window');
  return denied ? (NOT_HERE[cmd] ?? 'That isn’t available in this version of the app.') : raw;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw new BridgeError(bridgeErrorText(cmd, e));
  }
}

/**
 * Save the learned state now (desktop only). The updater calls it before an install or relaunch
 * exits the app, which skips the shell's save on window close (Dec 6 audit, E7).
 */
export function saveStateNow(): Promise<void> {
  return call('save_state_now');
}

/**
 * App fullscreen for the main window (desktop only). Reads the frame, enters or leaves OS
 * fullscreen, or puts a saved frame back. Game fullscreen does not call enter or leave.
 * Not a general window API.
 */
export function windowMode(args: Record<string, unknown>): Promise<unknown> {
  return call('window_mode', args);
}

/** Desktop bridge: the Rust engine runs in the shell and emits `snapshot` events (`patch.ts`). */
export class TauriBridge implements Bridge {
  readonly kind = 'tauri' as const;

  subscribe(onSnapshot: (s: UiSnapshot) => void): () => void {
    let unlisten: (() => void) | null = null;
    let closed = false;
    const feed = new SnapshotFeed(
      () => call<Whole>('get_snapshot'),
      (s) => !closed && onSnapshot(s),
    );
    void listen<Update>('snapshot', (e) => feed.take(e.payload)).then((u) => {
      if (closed) u();
      else unlisten = u;
    });
    void feed.start();
    return () => {
      closed = true;
      unlisten?.();
    };
  }

  command(cmd: Command): Promise<CommandResult> {
    return call('engine_command', { cmd });
  }
  getSettings(): Promise<Settings> {
    return call('get_settings');
  }
  saveSettings(patch: Partial<Settings>): Promise<Settings> {
    return call('save_settings', { patch });
  }
  setSecret(kind: 'youtube', value: string): Promise<Settings> {
    return call('set_secret', { kind, value });
  }
  retryData(): Promise<void> {
    return call('retry_data');
  }
  listSources(): Promise<SourcesState> {
    return call('list_sources');
  }
  sourceCount(): Promise<number> {
    return call('source_count');
  }
  readManifest(url: string): Promise<ManifestRead> {
    return call('read_manifest', { url });
  }
  addAddonStream(
    manifestUrl: string,
    channelId: string,
    channelName: string,
    index: number,
    contentType: string,
  ): Promise<SourcesState> {
    return call('add_addon_stream', {
      manifestUrl,
      channelId,
      channelName,
      index,
      contentType,
    });
  }
  detectSource(text: string, fileName?: string | null, kind?: DetectedKind | null): Promise<SourcePreview> {
    return call('detect_source', { text, fileName: fileName ?? null, kind: kind ?? null });
  }
  saveSource(request: SaveSourceRequest): Promise<SourcesState> {
    return call('save_source', { request });
  }
  editSource(id: string, change: EntryChange): Promise<SourcesState> {
    return call('edit_source', { id, change });
  }
  removeSourceEntry(id: string): Promise<SourcesState> {
    return call('remove_source_entry', { id });
  }
  undoRemoveSource(id: string): Promise<SourcesState> {
    return call('undo_remove_source', { id });
  }
  listChannels(id: string): Promise<ChannelView[]> {
    return call('list_channels', { id });
  }
  checkSource(id: string | null): Promise<SourcesState> {
    return call('check_source', { id });
  }
  refreshSource(id: string): Promise<SourcesState> {
    return call('refresh_source', { id });
  }
  findStreams(query: string): Promise<FoundStream[]> {
    return call('find_streams', { query });
  }
  testStream(
    target: { sourceId: string } | { url: string; headers: [string, string][] },
  ): Promise<TestVerdict> {
    return 'sourceId' in target
      ? call('test_stream', { sourceId: target.sourceId, url: null, headers: null })
      : call('test_stream', { sourceId: null, url: target.url, headers: target.headers });
  }
  pinStream(gameId: string, sourceId: string | null): Promise<SourcesState> {
    return call('pin_stream', { gameId, sourceId });
  }
  addonDetails(id: string): Promise<AddonInfo> {
    return call('addon_details', { id });
  }
  removeSource(id: string): Promise<SourcesState> {
    return call('remove_source', { id });
  }
  assignSource(tile: number, sourceId: string | null, was?: TileWas): Promise<SourcesState> {
    return call('assign_source', { tile, sourceId, was: was ?? null });
  }
  watchGame(gameId: string): Promise<number> {
    return call('watch_game', { gameId });
  }
  /** The last channel list and its number. The shell sends the list again only when it changed. */
  private channels: { rev: number | null; list: LinearChannel[] } = { rev: null, list: [] };

  async listLinearChannels(): Promise<LinearChannel[]> {
    const answer = await call<{ rev: number; channels?: LinearChannel[] }>('list_linear_channels', {
      known: this.channels.rev,
    });
    if (answer.channels) this.channels = { rev: answer.rev, list: answer.channels };
    return this.channels.list;
  }
  watchChannel(manifestUrl: string, channelId: string, contentType: string, name: string): Promise<number> {
    return call('watch_channel', { manifestUrl, channelId, contentType, name });
  }
  tryMirror(tile: number, was?: TileWas): Promise<SourcesState> {
    return call('try_mirror', { tile, was: was ?? null });
  }
  findAnother(tile: number, was?: TileWas): Promise<number> {
    return call('find_another_stream', { tile, was: was ?? null });
  }
  getNews(query?: NewsQuery): Promise<NewsPage> {
    return call('get_news', { query: query ?? null });
  }
  teamCatalog(): Promise<RosterTeam[]> {
    return call('team_catalog');
  }
  getFeeds(): Promise<FeedStatusView[]> {
    return call('get_feeds');
  }
  checkFeed(url: string): Promise<FeedCheck> {
    return call('check_feed', { url });
  }
  getClipSources(): Promise<ClipSourceStatus[]> {
    return call('get_clip_sources');
  }
  checkClipSource(text: string): Promise<ClipSourceCheck> {
    return call('check_clip_source', { text });
  }
  refreshNews(feedId?: string): Promise<void> {
    return call('refresh_news', { feedId: feedId ?? null });
  }
  openNews(id: string): Promise<void> {
    return call('open_news', { id });
  }
  gameDetail(gameId: string): Promise<GameDetail | null> {
    return call('game_detail', { gameId });
  }
  openExternal(url: string): Promise<void> {
    return call('open_external', { url });
  }
  openProviderWindow(tile: number, url: string): Promise<void> {
    return call('open_provider_window', { tile, url });
  }
  displayMode(): Promise<DisplayMode> {
    return call('get_display_mode');
  }
  keepAwake(on: boolean): Promise<void> {
    return call('keep_awake', { on });
  }
  /** Minimized or hidden desktop window (the shell's `window-away` event; ez-006). */
  onWindowAway(cb: (away: boolean) => void): () => void {
    let unlisten: (() => void) | null = null;
    let closed = false;
    void listen<boolean>('window-away', (e) => cb(e.payload === true)).then(
      (u) => {
        if (closed) u();
        else unlisten = u;
      },
      () => undefined,
    );
    return () => {
      closed = true;
      unlisten?.();
    };
  }
  /** Native controllers (desktop shell). The phone never sends the event. */
  onPads(cb: (pads: PadSnapshot[]) => void): () => void {
    let unlisten: (() => void) | null = null;
    let closed = false;
    void listen<PadSnapshot[]>('pads', (e) => cb(Array.isArray(e.payload) ? e.payload : [])).then(
      (u) => {
        if (closed) u();
        else unlisten = u;
      },
      () => undefined,
    );
    return () => {
      closed = true;
      unlisten?.();
    };
  }
}
