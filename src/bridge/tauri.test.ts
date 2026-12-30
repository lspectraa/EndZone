import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bridgeErrorText, TauriBridge } from './tauri';
import type { UiSnapshot } from '../types';
import { BridgeError } from './types';

const tauri = vi.hoisted(() => ({
  invoke: vi.fn<(cmd: string, args?: unknown) => Promise<unknown>>(),
  listen: vi.fn<(event: string, cb: (e: { payload: unknown }) => void) => Promise<() => void>>(
    async () => () => undefined,
  ),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: tauri.listen }));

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

describe('a search for another stream (ez-075)', () => {
  it('tells the shell what the tile showed, so a late stream does not go on another game', async () => {
    tauri.invoke.mockReset();
    tauri.invoke.mockResolvedValue(undefined);
    const bridge = new TauriBridge();
    const was = { gameId: 'g1', sourceId: 's1' };
    await bridge.tryMirror(0, was);
    await bridge.assignSource(0, 's2', was);
    await bridge.findAnother(0, was);
    // The viewer's own picks compare nothing.
    await bridge.assignSource(0, null);
    await bridge.findAnother(0);
    expect(tauri.invoke.mock.calls).toEqual([
      ['try_mirror', { tile: 0, was }],
      ['assign_source', { tile: 0, sourceId: 's2', was }],
      ['find_another_stream', { tile: 0, was }],
      ['assign_source', { tile: 0, sourceId: null, was: null }],
      ['find_another_stream', { tile: 0, was: null }],
    ]);
  });
});

describe('snapshots (ez-039)', () => {
  it('reads the whole one, then follows the events until it is closed', async () => {
    tauri.invoke.mockResolvedValue({ seq: 1, snapshot: { now: 1, games: [{ id: 'a' }] } });
    const seen: UiSnapshot[] = [];
    const off = new TauriBridge().subscribe((s) => seen.push(s));
    const [event, send] = tauri.listen.mock.calls.at(-1)!;
    expect(event).toBe('snapshot');
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    send({ payload: { seq: 2, base: 1, patch: { set: { now: 2 } } } });
    expect(seen[1]?.now).toBe(2);
    expect(seen[1]?.games).toBe(seen[0]?.games);
    off();
    send({ payload: { seq: 3, base: 2, patch: { set: { now: 3 } } } });
    expect(seen).toHaveLength(2);
    expect(tauri.invoke).toHaveBeenCalledExactlyOnceWith('get_snapshot', undefined);
  });
});

describe('the channel list (ez-039)', () => {
  it('says which list it has and keeps that one until a new one comes', async () => {
    const bridge = new TauriBridge();
    const [first, second] = [[{ id: 'a' }], [{ id: 'a' }, { id: 'b' }]];
    tauri.invoke.mockClear();
    tauri.invoke.mockResolvedValueOnce({ rev: 7, channels: first });
    expect(await bridge.listLinearChannels()).toBe(first);
    tauri.invoke.mockResolvedValueOnce({ rev: 7 });
    expect(await bridge.listLinearChannels()).toBe(first);
    tauri.invoke.mockResolvedValueOnce({ rev: 9, channels: second });
    expect(await bridge.listLinearChannels()).toBe(second);
    expect(tauri.invoke.mock.calls).toEqual([
      ['list_linear_channels', { known: null }],
      ['list_linear_channels', { known: 7 }],
      ['list_linear_channels', { known: 7 }],
    ]);
  });
});

describe('window away (ez-006)', () => {
  it('passes the shell window-away event on, true only while away', () => {
    const seen: boolean[] = [];
    const off = new TauriBridge().onWindowAway((away) => seen.push(away));
    const call = tauri.listen.mock.calls.at(-1);
    expect(call?.[0]).toBe('window-away');
    const cb = call?.[1];
    cb?.({ payload: true });
    cb?.({ payload: false });
    cb?.({ payload: 'yes' });
    expect(seen).toEqual([true, false, false]);
    off();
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
