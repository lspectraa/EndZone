import { readFileSync } from 'node:fs';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import type { ComponentProps, ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetFailedSources } from '../lib/streamFallback';
import {
  lookAtPicture,
  SEARCH_POLL_MS,
  SEARCH_SHOW_AFTER_MS,
  SEARCH_STUCK_MS,
  SEARCH_TEXT,
  useTileFinding,
} from '../lib/streamSearch';
import type { Player } from '../players';
import { game, tile } from '../test/fixtures';
import { resizePicture } from '../test/picture';
import type { BreakState, TileView } from '../types';

/** The fake stream's picture: `ready` is `readyState`, and `stuck` holds its clock. */
const stream = { ready: 4, stuck: false, paused: false };
let onErr: ((m: string) => void) | null = null;

vi.mock('../players', async (orig) => ({
  ...(await orig<typeof import('../players')>()),
  createPlayer: (): Player => ({
    backend: 'hls',
    canReadFrames: false,
    isExternalWindow: false,
    attach: (el: HTMLElement) => {
      const video = document.createElement('video');
      Object.defineProperty(video, 'paused', { get: () => stream.paused });
      Object.defineProperty(video, 'readyState', { get: () => stream.ready });
      Object.defineProperty(video, 'currentTime', {
        get: () => (stream.stuck ? 12 : Date.now() / 1000),
        set: () => undefined,
      });
      el.prepend(video);
    },
    setMuted: () => undefined,
    setVolume: () => undefined,
    setQuality: () => undefined,
    onError: (cb) => (onErr = cb),
    reloadAtLiveEdge: () => true,
    destroy: () => undefined,
  }),
}));

const { Tile } = await import('./Tile');
const { MobileTile } = await import('../mobile/MobileTile');

const noop = () => undefined;
const hls = (id: string, over: Partial<TileView> = {}) =>
  tile(0, 'g1', {
    source: {
      id,
      label: 'Placeholder channel',
      typeLabel: 'HLS stream URL',
      detail: 'stream.example.org',
      kind: { kind: 'stream_url', url: `https://stream.example.org/${id}.m3u8` },
    },
    ...over,
  });
const inState = (state: BreakState) => hls('a', { brk: { ...hls('a').brk, state } });

interface Opts {
  finding?: boolean;
  /** The tile is mounted and not drawn. */
  away?: boolean;
  /** Desktop: where the scorebug may go (ez-083). */
  bar?: ComponentProps<typeof Tile>['bar'];
  onPlaybackFailed?: () => Promise<void>;
}

const desktop = (t: TileView, { finding, away, bar, onPlaybackFailed }: Opts = {}): ReactElement => (
  <Tile
    tile={t}
    game={game(t.gameId ?? 'g1')}
    useMpvForTuners={false}
    offscreen={away}
    bar={bar}
    pictureDefault={bar ? 'fit' : undefined}
    finding={finding}
    onPin={noop}
    onFeature={noop}
    onBack={noop}
    onNotBreak={noop}
    onOpenProvider={noop}
    onFocusTile={noop}
    onToggleMute={noop}
    onRemove={noop}
    onKeep={noop}
    onPlaybackFailed={onPlaybackFailed}
  />
);
const phone = (t: TileView, { finding, away, onPlaybackFailed }: Opts = {}): ReactElement => (
  <MobileTile
    tile={t}
    game={game(t.gameId ?? 'g1')}
    role={away ? 'hidden' : 'grid'}
    finding={finding}
    position={0}
    listening={false}
    now={48_000}
    masterVolume={100}
    masterMuted={false}
    sampleMs={null}
    maxHeight={null}
    pinned={false}
    promoted={false}
    bare={false}
    directorOn
    crop={null}
    captions={false}
    onTap={noop}
    onLongPress={noop}
    onItsBack={noop}
    onKeep={noop}
    onRemove={noop}
    onNotBreak={noop}
    onAudio={noop}
    onListen={noop}
    onSources={noop}
    onFrame={async () => undefined}
    onStreamError={noop}
    onPlaybackFailed={onPlaybackFailed ?? (async () => undefined)}
  />
);

/** In short steps, so what one look at the picture changes is drawn before the next. */
const wait = async (ms: number) => {
  for (let left = ms; left > 0; left -= 50) await act(() => vi.advanceTimersByTimeAsync(Math.min(50, left)));
};
/** Long enough for the tile to look at its picture and for the note to come up. */
const SHOWN_MS = SEARCH_POLL_MS + SEARCH_SHOW_AFTER_MS;
const pill = () => document.querySelector<HTMLElement>('.finding');
const note = () => pill()?.querySelector('b')?.textContent ?? null;
const CARD = 'Stream won’t play';

describe.each([
  ['desktop', desktop],
  ['phone', phone],
])('what the %s tile says while it has no stream (ez-084)', (_name, view) => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_800_000_000_000);
    Object.assign(stream, { ready: 4, stuck: false, paused: false });
    onErr = null;
    resetFailedSources();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('says it is loading until the first picture', async () => {
    stream.ready = 0;
    render(view(hls('a')));
    expect(pill()).toBeNull();
    await wait(SHOWN_MS);
    expect(note()).toBe(SEARCH_TEXT.load.long);
    await wait(8_000);
    expect(note()).toBe(SEARCH_TEXT.load.long);
    stream.ready = 4;
    await wait(SEARCH_POLL_MS + 10);
    expect(pill()).toBeNull();
  });

  it('shows nothing for a stream that is there at once', async () => {
    stream.ready = 0;
    const { rerender } = render(view(hls('a')));
    await wait(SEARCH_SHOW_AFTER_MS - SEARCH_POLL_MS);
    stream.ready = 4;
    for (let i = 0; i < 20; i++) {
      await wait(100);
      expect(pill()).toBeNull();
    }
    // Nor for a quick change to another game.
    rerender(view(hls('b', { gameId: 'g2' })));
    await wait(5_000);
    expect(pill()).toBeNull();
  });

  it('stays up long enough to be read', async () => {
    stream.ready = 0;
    render(view(hls('a')));
    while (!pill()) await wait(10);
    stream.ready = 4;
    await wait(SEARCH_POLL_MS + 10);
    expect(pill()).not.toBeNull();
    await wait(SEARCH_POLL_MS);
    expect(pill()).toBeNull();
  });

  it('finds another stream after an error, then loads it, in one go', async () => {
    let found: () => void = noop;
    const onPlaybackFailed = vi.fn(() => new Promise<void>((resolve) => (found = resolve)));
    const { rerender } = render(view(hls('a'), { onPlaybackFailed }));
    await wait(3_000);
    expect(pill()).toBeNull();
    stream.ready = 0;
    await act(async () => onErr?.('The server stopped answering.'));
    await wait(SHOWN_MS);
    expect(note()).toBe(SEARCH_TEXT.find.long);
    // A small note, not a cover over the whole tile.
    expect(document.querySelector('.play-error, .m-note')).toBeNull();
    await act(async () => found());
    rerender(view(hls('b'), { onPlaybackFailed }));
    expect(note()).toBe(SEARCH_TEXT.load.long);
    stream.ready = 4;
    await wait(SHOWN_MS);
    expect(pill()).toBeNull();
  });

  it('goes at once when the search fails and the tile shows the error', async () => {
    let none: () => void = noop;
    const onPlaybackFailed = () =>
      new Promise<void>((_, reject) => (none = () => reject(new Error('No other stream for this game'))));
    render(view(hls('a'), { onPlaybackFailed }));
    await wait(1_000);
    await act(async () => onErr?.('The server stopped answering.'));
    await wait(SHOWN_MS);
    expect(pill()).not.toBeNull();
    await act(async () => none());
    expect(pill()).toBeNull();
    expect(screen.getByText(CARD)).toBeInTheDocument();
    await wait(5_000);
    expect(pill()).toBeNull();
  });

  it('says it is reconnecting when the picture stops, before it counts as frozen', async () => {
    render(view(hls('a')));
    await wait(3_000);
    stream.stuck = true;
    // A hiccup is not worth a note.
    await wait(SEARCH_STUCK_MS);
    expect(pill()).toBeNull();
    await wait(SHOWN_MS + SEARCH_POLL_MS);
    expect(note()).toBe(SEARCH_TEXT.reconnect.long);
    stream.stuck = false;
    await wait(SHOWN_MS);
    expect(pill()).toBeNull();
    // The stream was reloaded and has nothing to show yet.
    stream.ready = 0;
    await wait(SHOWN_MS);
    expect(note()).toBe(SEARCH_TEXT.reconnect.long);
  });

  it('a paused picture is not a stuck one', async () => {
    render(view(hls('a')));
    Object.assign(stream, { stuck: true, paused: true });
    await wait(4_000);
    expect(pill()).toBeNull();
  });

  it('the director puts another game on the tile', async () => {
    const { rerender } = render(view(hls('a')));
    await wait(3_000);
    stream.ready = 0;
    rerender(view(hls('b', { gameId: 'g2' })));
    await wait(SHOWN_MS);
    expect(note()).toBe(SEARCH_TEXT.load.long);
  });

  it('a search the user asked for keeps to the corner of a picture that plays', async () => {
    const { rerender } = render(view(hls('a'), { finding: true }));
    await wait(SHOWN_MS);
    expect(note()).toBe(SEARCH_TEXT.find.long);
    expect(pill()).toHaveAttribute('data-at', 'corner');
    // The new stream is on the tile, and the app has not taken its mark off yet.
    stream.ready = 0;
    rerender(view(hls('b'), { finding: true }));
    await wait(SEARCH_POLL_MS);
    expect(note()).toBe(SEARCH_TEXT.load.long);
    expect(pill()).toHaveAttribute('data-at', 'mid');
    stream.ready = 4;
    await wait(SHOWN_MS);
    expect(pill()).toBeNull();
  });

  it('a search the user asked for shows over an error card, and only while it runs', async () => {
    const failed = { onPlaybackFailed: async () => Promise.reject(new Error('none')) };
    const { rerender } = render(view(hls('a'), failed));
    await act(async () => onErr?.('The server stopped answering.'));
    await wait(SHOWN_MS);
    expect(screen.getByText(CARD)).toBeInTheDocument();
    expect(pill()).toBeNull();
    rerender(view(hls('a'), { ...failed, finding: true }));
    await wait(SHOWN_MS);
    expect(note()).toBe(SEARCH_TEXT.find.long);
    expect(screen.getByText(CARD)).toBeInTheDocument();
    rerender(view(hls('a'), failed));
    expect(pill()).toBeNull();
  });

  it('leaves the bottom of the tile to a break', async () => {
    for (const state of ['likely_break', 'break', 'halftime'] as const) {
      const { unmount } = render(view(inState(state), { finding: true }));
      await wait(SHOWN_MS);
      expect(pill(), state).toHaveAttribute('data-at', 'mid');
      unmount();
    }
  });

  it('shows nothing on a tile that is not drawn, on a final score, and with no stream', async () => {
    stream.ready = 0;
    for (const el of [
      view(hls('a'), { away: true, finding: true }),
      view(inState('final'), { finding: true }),
      view(tile(0, 'g1', { source: null }), { finding: true }),
    ]) {
      const { unmount } = render(el);
      await wait(5_000);
      expect(pill()).toBeNull();
      unmount();
    }
  });

  it('is read out politely, and takes no focus and no click', async () => {
    stream.ready = 0;
    render(view(hls('a')));
    const before = document.activeElement;
    // The region is there from the start and empty, so the words that come later are announced.
    const region = document.querySelector('.sr-only[role="status"]');
    expect(region).toBeEmptyDOMElement();
    await wait(SHOWN_MS);
    expect(region).toHaveTextContent(`Tile 1: ${SEARCH_TEXT.load.long}`);
    // The pill says the same to the eye only.
    expect(pill()).toHaveAttribute('aria-hidden', 'true');
    expect(pill()?.querySelector('button, a, [tabindex]')).toBeNull();
    stream.ready = 4;
    await wait(2_000);
    expect(pill()).toBeNull();
    expect(region).toBeEmptyDOMElement();
    expect(document.activeElement).toBe(before);
  });
});

describe('the picture and the searches behind it', () => {
  it('a sleep or a page in the background is not a stuck picture', () => {
    const video = { readyState: 4, currentTime: 5, paused: false };
    let w = lookAtPicture({ picture: 'none', had: false, time: -1, movedAt: 0, lookedAt: 0 }, video, 100);
    w = lookAtPicture(w, video, 60_000);
    expect(w.picture).toBe('moving');
    for (let t = 60_250; t <= 60_000 + SEARCH_STUCK_MS; t += 250) w = lookAtPicture(w, video, t);
    expect(w.picture).toBe('stuck');
    expect(lookAtPicture(w, null, 62_000)).toMatchObject({ picture: 'none', had: true });
  });

  it('marks a tile while its search runs, and a moment longer when it was found', async () => {
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useTileFinding());
      let found: () => void = noop;
      let none: () => void = noop;
      act(() => void result.current.during(2, new Promise<void>((r) => (found = r)), 3_000));
      expect([...result.current.finding]).toEqual([2]);
      await act(async () => found());
      expect(result.current.finding.has(2)).toBe(true);
      await wait(3_000);
      expect(result.current.finding.size).toBe(0);
      // One that fails takes its mark away at once.
      const failing = new Promise<void>((_, reject) => (none = () => reject(new Error('none'))));
      act(() => void result.current.during(1, failing, 3_000).catch(noop));
      expect(result.current.finding.has(1)).toBe(true);
      await act(async () => none());
      expect(result.current.finding.size).toBe(0);
      // An older search that ends leaves a newer one alone.
      act(() => void result.current.during(1, new Promise<void>((r) => (found = r))));
      act(() => void result.current.during(1, new Promise<void>(noop)));
      await act(async () => found());
      expect(result.current.finding.has(1)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stands on the picture, above a scorebug in the black under it', async () => {
    vi.useFakeTimers();
    const layer = document.body.appendChild(document.createElement('div'));
    try {
      // 16:9 in a 600 × 500 tile has 81.25 px of black above and below. Something lies over the top.
      const bar = { at: { x: 0, y: 0, w: 600, h: 500 }, room: { above: -60, below: 0 }, layer };
      render(desktop(hls('a'), { finding: true, bar }));
      resizePicture(document.querySelector('video')!, 1920, 1080);
      await wait(SHOWN_MS);
      const scorebug = layer.querySelector<HTMLElement>('.cbar')!;
      expect(scorebug.dataset.side).toBe('bottom');
      expect(scorebug.style.top).toBe('calc(100% - 81.25px)');
      expect(pill()).toHaveAttribute('data-at', 'corner');
      expect(pill()!.closest<HTMLElement>('.tile')!.style.getPropertyValue('--pic-bottom')).toBe('81.25px');
    } finally {
      cleanup();
      layer.remove();
      vi.useRealTimers();
    }
  });

  it('keeps above that line on the desktop, and inside the outline and off the camera on the phone', () => {
    const css = readFileSync('src/styles/finding.css', 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\s+/g, ' ');
    const rule = (selector: string) => css.split(`} ${selector} {`)[1]?.split('}')[0] ?? '';
    const desk = rule(".finding[data-at='corner']");
    expect(desk).toContain('bottom: calc(max(var(--safe, 0px), var(--pic-bottom, 0px)) + 8px)');
    const onPhone = rule(".m-tile > .finding[data-at='corner']");
    expect(onPhone).toContain('bottom: calc(max(var(--m-lift, 0px), var(--pic-y)) + 8px)');
    expect(onPhone).toMatch(/--in: max\(var\(--m-in-l, 0px\), min\(var\(--pic-x\),/);
    expect(onPhone).toContain('left: calc(var(--in) + 8px)');
  });

  it('stands still with reduced motion, from the system and from the app', () => {
    const css = readFileSync('src/styles/finding.css', 'utf8').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.rm \.finding i \{ animation: none; \}/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \.finding i \{ animation: none; \}/);
    // One moving part, and no pulse or fade beside it.
    expect(css.match(/animation: finding-turn/g)).toHaveLength(1);
    expect(css).not.toMatch(/transition/);
  });
});
