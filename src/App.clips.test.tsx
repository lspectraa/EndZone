import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Player } from './players';
import { DEFAULT_SETTINGS } from './bridge';
import {
  NoNativeMedia,
  parseNativeState,
  type MediaCommand,
  type NativeEvent,
  type NativeMedia,
} from './bridge/mobileNative';
import { clip, heard, playerFrame, say } from './test/clips';
import { game, mockBridge, slotsView, snapshot, tile } from './test/fixtures';
import type { Settings, UiSnapshot } from './types';

/** Clips (ez-022) through both whole apps: the section, the player, and the live sound. */

/** The last mute each live tile's player was given. */
const muted = new Map<number, boolean>();
vi.mock('./players', async (orig) => ({
  ...(await orig<typeof import('./players')>()),
  createPlayer: (_source: unknown, index: number): Player => ({
    backend: 'hls',
    canReadFrames: false,
    isExternalWindow: false,
    attach: () => undefined,
    setMuted: (m) => void muted.set(index, m),
    setVolume: () => undefined,
    setQuality: () => undefined,
    onError: () => undefined,
    destroy: () => undefined,
  }),
}));
const { App } = await import('./App');
const { MobileApp } = await import('./mobile/MobileApp');

const OUTSIDE = 'https://www.youtube.com/watch?v=video-a';

/** One live game with sound on tile 0, one with no stream, and two clips. */
const board = (over: Partial<UiSnapshot> = {}): UiSnapshot => ({
  ...snapshot(),
  mode: 'live',
  games: [game('on0'), game('next')],
  tiles: [tile(0, 'on0', { featured: true, audible: true })],
  featured: 0,
  audioTile: 0,
  scores: [],
  slots: slotsView([90], [0]),
  clips: [clip('a'), clip('b')],
  ...over,
});
const withClips = (over: Partial<Settings> = {}): Settings => ({
  ...DEFAULT_SETTINGS,
  clipSources: [{ id: 'PLfictional-one', label: 'Placeholder reel', enabled: true }],
  ...over,
});

class FakeMedia implements NativeMedia {
  readonly available = true;
  readonly lastError = null;
  readonly sent: MediaCommand[] = [];
  private listeners = new Set<(e: NativeEvent) => void>();
  command(cmd: MediaCommand) {
    this.sent.push(cmd);
    return Promise.resolve(parseNativeState({ pipSupported: true, systemMax: 15 }));
  }
  subscribe(on: (e: NativeEvent) => void) {
    this.listeners.add(on);
    return () => void this.listeners.delete(on);
  }
  emit(e: NativeEvent) {
    act(() => this.listeners.forEach((on) => on(e)));
  }
}

const section = () => screen.queryByRole('region', { name: /^Clips/ });
const play = (title: string) =>
  within(section()!).getByRole('button', { name: new RegExp(`^Play clip: ${title}`) });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const before = (a: Element, b: Element) =>
  !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => {
  localStorage.clear();
  muted.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (document as { hidden?: boolean }).hidden;
});

describe('Clips on the desktop', () => {
  async function desktop(s: UiSnapshot = board(), settings: Settings = withClips()) {
    const bridge = mockBridge(s, settings);
    const user = userEvent.setup();
    render(<App bridge={bridge} />);
    // Demo mode starts on Multiview.
    if (s.mode === 'demo') {
      await user.click(
        within(await screen.findByRole('navigation', { name: 'Screens' })).getByRole('button', {
          name: 'Live',
        }),
      );
    }
    await screen.findByRole('main', { name: 'Scoreboard' });
    await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
    return { bridge, user };
  }

  it('sit after Recommended today and before All games, and leave the hero alone', async () => {
    const { user } = await desktop();
    const clips = section()!;
    expect(before(document.getElementById('sec-today')!, clips)).toBe(true);
    expect(before(clips, document.getElementById('sec-games')!)).toBe(true);
    expect(before(document.querySelector('.hero-card')!, clips)).toBe(true);
    expect(within(clips).getAllByRole('listitem')).toHaveLength(2);
    expect(button('Clips')).toBeInTheDocument();
    // The game filters are about games.
    await user.click(button(/^Final /));
    expect(within(section()!).getAllByRole('listitem')).toHaveLength(2);
    // Collapses like the other sections, and stays that way.
    await user.click(button('Collapse Clips'));
    expect(play.bind(null, 'Clip a')).toThrow();
    expect(localStorage.getItem('endzone.live.collapsed')).toContain('"clips":true');
  });

  it('open from the keyboard, close with Escape, and give focus back to the card', async () => {
    const { user } = await desktop();
    const card = within(section()!).getAllByRole('listitem')[0]!;
    card.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('dialog', { name: 'Clip a' })).toBeInTheDocument();
    expect(new URL(playerFrame('Clip a').src).pathname).toBe('/embed/video-a');
    // Shortcuts for the page under it are off.
    await user.keyboard('n');
    expect(screen.getByRole('main', { name: 'Scoreboard' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('iframe')).toBeNull();
    expect(card).toHaveFocus();
  });

  it('open outside through the shell, then close; a failure is said and the clip stays', async () => {
    const { bridge, user } = await desktop();
    await user.click(play('Clip a'));
    vi.mocked(bridge.openExternal).mockRejectedValueOnce(new Error('No browser found'));
    await user.click(button('Open in browser'));
    expect(await screen.findByText('No browser found')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Clip a' })).toBeInTheDocument();
    await user.click(button('Open in browser'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(vi.mocked(bridge.openExternal).mock.calls).toEqual([[OUTSIDE], [OUTSIDE]]);
  });

  it('silence the live tiles while one is open, without touching the mute setting', async () => {
    const { bridge, user } = await desktop();
    // A stream found while the clip plays moves the page to Multiview under it.
    let found: (index: number) => void = () => undefined;
    vi.mocked(bridge.watchGame).mockReturnValue(new Promise((ok) => (found = ok)));
    await user.click(screen.getAllByRole('button', { name: /^Watch Coldwater Tech/ })[0]!);
    await user.click(play('Clip a'));
    await act(async () => found(0));
    await waitFor(() => expect(screen.queryByRole('main', { name: 'Scoreboard' })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Clip a' })).toBeInTheDocument();
    await waitFor(() => expect(muted.get(0)).toBe(true));
    await user.click(button('Close'));
    await waitFor(() => expect(muted.get(0)).toBe(false));
    expect(bridge.saveSettings).not.toHaveBeenCalled();
  });

  it('are absent when no channel is on', async () => {
    await desktop(board({ clips: [] }), withClips({ clipSources: [] }));
    expect(section()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clips' })).toBeNull();
  });

  it('need no key: an empty list leads to Settings › News & clips, where a channel can be added', async () => {
    const { bridge, user } = await desktop(board({ clips: [] }), withClips());
    await within(section()!).findByText(/No clips yet/);
    expect(section()).not.toHaveTextContent(/key/);
    await user.click(button('Open News & clips'));
    expect(await screen.findByRole('heading', { name: /News & clips/ })).toBeInTheDocument();
    await user.type(
      screen.getByRole('textbox', { name: 'YouTube channel or playlist link' }),
      '@placeholder',
    );
    await user.click(button('Add'));
    expect(bridge.checkClipSource).toHaveBeenCalledWith('@placeholder');
    await waitFor(() =>
      expect(bridge.saveSettings).toHaveBeenCalledWith({
        clipSources: [
          { id: 'PLfictional-one', label: 'Placeholder reel', enabled: true },
          { id: 'PLfictional-new', label: 'Placeholder highlights', enabled: true },
        ],
      }),
    );
  });

  it('a demo clip explains itself, and its Settings button closes it', async () => {
    const demo = clip('a', { videoId: null, url: null, gameId: 'on0' });
    const { user } = await desktop(board({ mode: 'demo', clips: [demo] }), DEFAULT_SETTINGS);
    await user.click(play('Clip a'));
    expect(screen.getByRole('dialog', { name: 'Clip a' })).toHaveTextContent('This is a demo clip');
    expect(document.querySelector('iframe')).toBeNull();
    await user.click(button('Open News & clips'));
    expect(await screen.findByRole('heading', { name: /News & clips/ })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Clip a' })).toBeNull();
  });
});

describe('Clips on the phone', () => {
  async function phone(
    s: UiSnapshot = board(),
    settings: Settings = withClips(),
    media: NativeMedia = new NoNativeMedia(),
  ) {
    const bridge = mockBridge(s, settings);
    const user = userEvent.setup();
    render(<MobileApp bridge={bridge} media={media} />);
    await screen.findByRole('navigation', { name: 'Main' });
    await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
    return { bridge, user };
  }
  const back = () => {
    let handled = false;
    act(() => {
      handled = (window as Window & { __endzoneBack?: () => boolean }).__endzoneBack?.() ?? false;
    });
    return handled;
  };
  const setHidden = (hidden: boolean) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
  };
  const sheet = () => screen.queryByRole('dialog', { name: 'Clip' });

  it('sit after Recommended today, on Live and not in All games, and play in a sheet Back closes', async () => {
    const { user } = await phone();
    expect(before(document.getElementById('m-sec-today')!, section()!)).toBe(true);
    // All games is a view of its own (ez-033), with games only.
    await user.click(button('All games'));
    expect(section()).toBeNull();
    expect(back()).toBe(true);
    await user.click(play('Clip a'));
    expect(sheet()).toHaveTextContent('Clip a');
    expect(new URL(playerFrame('Clip a').src).pathname).toBe('/embed/video-a');
    // The WebView drops a page's fullscreen, so the player doesn't offer it here.
    expect(playerFrame('Clip a').getAttribute('allow')).not.toContain('fullscreen');
    expect(back()).toBe(true);
    expect(sheet()).toBeNull();
    expect(section()).toBeInTheDocument();
  });

  it('silence the game while one plays, and the sound is back when it closes', async () => {
    const { bridge, user } = await phone();
    await waitFor(() => expect(muted.get(0)).toBe(false));
    await user.click(play('Clip a'));
    expect(muted.get(0)).toBe(true);
    await user.click(button('Close clip'));
    expect(muted.get(0)).toBe(false);
    expect(bridge.saveSettings).not.toHaveBeenCalled();
  });

  it('pause in the background, where the game can be heard again', async () => {
    const { user } = await phone();
    await user.click(play('Clip a'));
    const frame = playerFrame('Clip a');
    const sent = heard(frame);
    fireEvent.load(frame);
    say(frame, { event: 'infoDelivery', info: { playerState: 1 } });
    setHidden(true);
    expect(sent().at(-1)).toBe('pauseVideo()');
    expect(muted.get(0)).toBe(false);
    setHidden(false);
    expect(muted.get(0)).toBe(true);
    expect(playerFrame('Clip a')).toBe(frame);
  });

  it('stay paused when the app was already in the background before the player was ready', async () => {
    const { user } = await phone();
    await user.click(play('Clip a'));
    const frame = playerFrame('Clip a');
    const sent = heard(frame);
    const pauses = () => sent().filter((m) => m === 'pauseVideo()').length;
    // Nothing is there to take a pause yet, and the game is heard again.
    setHidden(true);
    expect(pauses()).toBe(0);
    expect(muted.get(0)).toBe(false);

    fireEvent.load(frame);
    say(frame, { event: 'onReady' });
    expect(pauses()).toBe(1);
    // That pause can be too early to stop the autoplay, so every sign of playing gets one.
    say(frame, { event: 'infoDelivery', info: { playerState: 3 } });
    expect(pauses()).toBe(2);
    say(frame, { event: 'infoDelivery', info: { playerState: 1 } });
    expect(pauses()).toBe(3);
    say(frame, { event: 'infoDelivery', info: { playerState: 2 } });
    expect(pauses()).toBe(3);

    // Back in the app the clip waits for Play, as after any other pause, and is left alone.
    setHidden(false);
    expect(muted.get(0)).toBe(true);
    await user.click(button('Play'));
    expect(sent().at(-1)).toBe('playVideo()');
    say(frame, { event: 'infoDelivery', info: { playerState: 1 } });
    expect(pauses()).toBe(3);
    expect(playerFrame('Clip a')).toBe(frame);
  });

  it('start as usual when the app is back before the player is ready', async () => {
    const { user } = await phone();
    await user.click(play('Clip a'));
    const frame = playerFrame('Clip a');
    const sent = heard(frame);
    setHidden(true);
    setHidden(false);
    fireEvent.load(frame);
    say(frame, { event: 'onReady' });
    say(frame, { event: 'infoDelivery', info: { playerState: 1 } });
    expect(sent()).not.toContain('pauseVideo()');
    expect(button('Pause')).toBeInTheDocument();
  });

  it('do not mute the app when the clip takes the speaker, but a call still does', async () => {
    const media = new FakeMedia();
    const { bridge, user } = await phone(board(), withClips(), media);
    await user.click(play('Clip a'));
    // Long after the tap: the video took a while to load.
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 60_000);
    media.emit({ type: 'focus', state: 'loss' });
    expect(media.sent).toContainEqual({ type: 'release_focus' });
    await user.click(button('Close clip'));
    media.emit({ type: 'focus', state: 'loss' });
    await new Promise((r) => setTimeout(r, 450));
    expect(bridge.saveSettings).not.toHaveBeenCalled();
    expect(muted.get(0)).toBe(false);

    media.emit({ type: 'focus', state: 'loss_transient' });
    expect(muted.get(0)).toBe(true);
  });

  it('close when the app shrinks to a floating window', async () => {
    const media = new FakeMedia();
    const { user } = await phone(board(), withClips(), media);
    await user.click(play('Clip a'));
    media.emit({ type: 'pip', active: true });
    expect(document.querySelector('iframe')).toBeNull();
    media.emit({ type: 'pip', active: false });
    expect(sheet()).toBeNull();
  });

  it('open outside through the shell', async () => {
    const { bridge, user } = await phone();
    await user.click(play('Clip a'));
    await user.click(button('Open in browser'));
    await waitFor(() => expect(sheet()).toBeNull());
    expect(bridge.openExternal).toHaveBeenCalledExactlyOnceWith(OUTSIDE);
  });

  it('are absent when no channel is on', async () => {
    await phone(board({ clips: [] }), withClips({ clipSources: [] }));
    expect(section()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clips' })).toBeNull();
  });

  it('need no key: an empty list says so and leads to Settings › News & clips', async () => {
    const { user } = await phone(board({ clips: [] }), withClips());
    const none = await screen.findByRole('region', { name: /^Clips/ });
    expect(none).toHaveTextContent('No clips yet');
    expect(none).not.toHaveTextContent(/key/);
    await user.click(button('Open News & clips'));
    expect(await screen.findByRole('heading', { level: 3, name: 'News & clips' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'YouTube channel or playlist link' })).toBeInTheDocument();
  });
});
