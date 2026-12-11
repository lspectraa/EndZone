import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bridgeErrorText, TauriBridge } from './tauri';
import { BridgeError } from './types';

const tauri = vi.hoisted(() => ({ invoke: vi.fn<(cmd: string, args?: unknown) => Promise<unknown>>() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));

// Tauri's own wording when a capability doesn't grant a command (tauri/src/ipc/authority.rs).
const ACL =
  'open_provider_window not allowed on window "main", webview "main", URL: http://tauri.localhost/\n\n' +
  'allowed on: [windows: "main", URL: local]\n\nreferenced by: capability: desktop, permission: allow-open-provider-window';

describe('tauri bridge', () => {
  it('news commands', async () => {
    tauri.invoke.mockResolvedValue(undefined);
    const bridge = new TauriBridge();
    await bridge.getNews({ limit: 12 });
    await bridge.getFeeds();
    await bridge.checkFeed('https://example.org/rss');
    await bridge.refreshNews('espn-ncf');
    await bridge.openNews('n1');
    expect(tauri.invoke.mock.calls.map((c) => c[0])).toEqual([
      'get_news',
      'get_feeds',
      'check_feed',
      'refresh_news',
      'open_news',
    ]);
  });
});

describe('Tauri bridge errors (E10)', () => {
  beforeEach(() => {
    tauri.invoke.mockReset();
  });

  it('turns an ACL refusal of a desktop-only command into a plain sentence', async () => {
    tauri.invoke.mockRejectedValue(ACL);
    const err = await new TauriBridge()
      .openProviderWindow(2, 'https://provider.example.com/watch')
      .catch((e) => e);
    expect(err).toBeInstanceOf(BridgeError);
    expect((err as BridgeError).message).toBe('Provider windows open in the desktop app.');
    expect(tauri.invoke).toHaveBeenCalledWith('open_provider_window', {
      tile: 2,
      url: 'https://provider.example.com/watch',
    });
  });

  it('maps the other ACL wordings, and passes real errors through', () => {
    expect(
      bridgeErrorText('open_provider_window', 'open_provider_window not allowed. Command not found'),
    ).toBe('Provider windows open in the desktop app.');
    expect(bridgeErrorText('mobile_media', 'mobile_media not allowed on window "main"')).toBe(
      'Phone features are only in the Android app.',
    );
    expect(bridgeErrorText('read_tuner', 'command not allowed on any window/webview/URL context')).toBe(
      'That isn’t available in this version of the app.',
    );
    expect(bridgeErrorText('open_provider_window', 'Only http(s) links open here')).toBe(
      'Only http(s) links open here',
    );
    expect(bridgeErrorText('read_tuner', new Error('Tuner unreachable'))).toBe('Tuner unreachable');
    expect(bridgeErrorText('read_tuner', 42)).toBe('Command failed');
  });
});
