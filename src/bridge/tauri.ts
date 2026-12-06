import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type {
  Command,
  CommandResult,
  LinearChannel,
  ManifestRead,
  Settings,
  SourcesState,
  StreamTriage,
  TunerChannel,
  UiSnapshot,
} from '../types';
import { BridgeError, type Bridge } from './types';

/** What to say when this platform's capability doesn't grant a command (desktop-only, phone-only). */
const NOT_HERE: Record<string, string> = {
  open_provider_window: 'Provider windows open in the desktop app.',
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

/** Desktop bridge: the Rust engine runs in the shell and emits `snapshot` events. */
export class TauriBridge implements Bridge {
  readonly kind = 'tauri' as const;

  subscribe(onSnapshot: (s: UiSnapshot) => void): () => void {
    let unlisten: (() => void) | null = null;
    let closed = false;
    void listen<UiSnapshot>('snapshot', (e) => onSnapshot(e.payload)).then((u) => {
      if (closed) u();
      else unlisten = u;
    });
    void call<UiSnapshot>('get_snapshot').then((s) => !closed && onSnapshot(s));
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
  setSecret(kind: 'cfbd' | 'youtube', value: string): Promise<Settings> {
    return call('set_secret', { kind, value });
  }
  retryData(): Promise<void> {
    return call('retry_data');
  }
  listSources(): Promise<SourcesState> {
    return call('list_sources');
  }
  addStreamUrl(url: string, hint: string | null): Promise<SourcesState> {
    return call('add_stream_url', { url, hint });
  }
  readManifest(url: string): Promise<ManifestRead> {
    return call('read_manifest', { url });
  }
  readChannelStreams(manifestUrl: string, channelId: string, contentType: string): Promise<StreamTriage> {
    return call('read_channel_streams', { manifestUrl, channelId, contentType });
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
  readTuner(host: string): Promise<TunerChannel[]> {
    return call('read_tuner', { host });
  }
  importM3u(text: string): Promise<TunerChannel[]> {
    return call('import_m3u', { text });
  }
  addChannel(channel: TunerChannel): Promise<SourcesState> {
    return call('add_channel', { channel });
  }
  removeSource(id: string): Promise<SourcesState> {
    return call('remove_source', { id });
  }
  assignSource(tile: number, sourceId: string | null): Promise<SourcesState> {
    return call('assign_source', { tile, sourceId });
  }
  watchGame(gameId: string): Promise<number> {
    return call('watch_game', { gameId });
  }
  listLinearChannels(): Promise<LinearChannel[]> {
    return call('list_linear_channels');
  }
  watchChannel(manifestUrl: string, channelId: string, contentType: string, name: string): Promise<number> {
    return call('watch_channel', { manifestUrl, channelId, contentType, name });
  }
  tryMirror(tile: number): Promise<SourcesState> {
    return call('try_mirror', { tile });
  }
  findAnother(tile: number): Promise<number> {
    return call('find_another_stream', { tile });
  }
  openExternal(url: string): Promise<void> {
    return call('open_external', { url });
  }
  openProviderWindow(tile: number, url: string): Promise<void> {
    return call('open_provider_window', { tile, url });
  }
}
