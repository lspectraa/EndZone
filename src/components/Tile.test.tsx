import type { ComponentProps } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, vi } from 'vitest';
import type { Player } from '../players';
import type { TileView } from '../types';
import { fallbackWasTried, resetFailedSources, STREAM_FALLBACK_CAP } from '../lib/streamFallback';
import { failedAt, failedForGame, rememberFailedSource } from '../lib/failedSources';
import { saveDefaultPicture, savePicture } from '../lib/picture';
import { LOUDNESS_MENU_NOTE } from './Tile';
import { baseballGame, game, liveBrk, tile } from '../test/fixtures';

// A fake player that lets the test fire a playback error.
const made: { onErr: ((m: string) => void) | null; destroyed: boolean }[] = [];
let captured: (() => { width: number; height: number; gray: string } | null) | null = null;
/** What each picture sample asked for (ez-006 PERF-3: `bands`). */
const captureOpts: ({ bands?: boolean } | undefined)[] = [];
/** Every volume the player was told. */
const volumes: number[] = [];
vi.mock('../players', async (orig) => {
  const real = await orig<typeof import('../players')>();
  return {
    ...real,
    createPlayer: (
      source: { kind: string; url?: string },
      _tile: number,
      opts: { useMpvForTuners: boolean },
    ): Player => {
      const rec = { onErr: null as ((m: string) => void) | null, destroyed: false };
      made.push(rec);
      const path = (source.url ?? '').split(/[?#]/)[0]?.toLowerCase() ?? '';
      const ts = path.endsWith('.ts');
      let backend: Player['backend'] = 'hls';
      if (source.kind === 'video_embed') backend = 'embed';
      else if (source.kind === 'provider_window') backend = 'provider';
      else if ((source.kind === 'tuner' || source.kind === 'stream_url') && ts) {
        backend = opts.useMpvForTuners ? 'mpv' : 'unsupported';
      }
      return {
        backend,
        canReadFrames: backend === 'hls',
        isExternalWindow: backend === 'mpv' || backend === 'provider',
        attach: (container: HTMLElement) => {
          const video = document.createElement('video');
          container.prepend(video);
        },
        setMuted: () => undefined,
        setVolume: (v) => void volumes.push(v),
        setQuality: () => undefined,
        loudnessActive: backend === 'hls' ? false : undefined,
        onError: (cb) => (rec.onErr = cb),
        destroy: () => (rec.destroyed = true),
        captureFrame:
          backend === 'hls'
            ? (o) => {
                captureOpts.push(o);
                return captured?.() ?? { width: 2, height: 2, gray: 'AAAA' };
              }
            : undefined,
      };
    },
  };
});

const { Tile } = await import('./Tile');

const noop = () => undefined;

afterEach(() => {
  resetFailedSources();
});

describe('what the player is told', () => {
  it('is said again every second, also while the tile is not drawn (ez-039)', () => {
    vi.useFakeTimers();
    try {
      const t = tile(0, 'g1', {
        source: {
          label: 'HLS',
          typeLabel: 'HLS stream URL',
          detail: 'stream.example.org',
          kind: { kind: 'stream_url', url: 'https://stream.example.org/live/index.m3u8', headers: [] },
        },
      });
      const el = (volume: number) => (
        <Tile
          tile={t}
          game={game('g1')}
          useMpvForTuners={false}
          masterVolume={volume}
          onPin={noop}
          onFeature={noop}
          onBack={noop}
          onNotBreak={noop}
          onOpenProvider={noop}
          onFocusTile={noop}
          onToggleMute={noop}
          onRemove={noop}
          onKeep={noop}
        />
      );
      const { rerender } = render(el(80));
      volumes.length = 0;
      act(() => vi.advanceTimersByTime(3000));
      expect(volumes).toEqual([0.8, 0.8, 0.8]);
      rerender(el(30));
      act(() => vi.advanceTimersByTime(1000));
      expect(volumes.slice(3)).toEqual([0.3, 0.3]);
      cleanup();
      volumes.length = 0;
      act(() => vi.advanceTimersByTime(3000));
      expect(volumes).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Tile stream errors', () => {
  it('shows a plain-words error with Retry and Sources, and Retry recreates the player', async () => {
    made.length = 0;
    const onOpenSources = vi.fn();
    const t = tile(0, 'g1', {
      source: {
        label: 'HLS stream URL · stream.example.org',
        typeLabel: 'HLS stream URL',
        detail: 'stream.example.org',
        kind: {
          kind: 'stream_url',
          url: 'https://stream.example.org/live/index.m3u8?token=abc',
          headers: [],
        },
      },
    });
    const user = userEvent.setup();
    render(
      <Tile
        tile={t}
        game={game('g1')}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        onPin={noop}
        onFeature={noop}
        onToggleMute={noop}
        onRemove={noop}
        onKeep={noop}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
        onOpenSources={onOpenSources}
      />,
    );
    expect(screen.queryByText('Stream won’t play')).toBeNull();
    act(() =>
      made[0]!.onErr!("Couldn't load the stream. Check the URL, or whether the server is up and reachable."),
    );
    const note = screen.getByText('Stream won’t play').closest('.play-error') as HTMLElement;
    expect(note).toHaveAttribute('role', 'status');
    expect(note.textContent).not.toContain('token=abc');
    await user.click(screen.getByRole('button', { name: 'Sources' }));
    expect(onOpenSources).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(made).toHaveLength(2);
    expect(made[0]!.destroyed).toBe(true);
    expect(screen.queryByText('Stream won’t play')).toBeNull();
  });

  it('tries another source before showing the error, and shows it when none is left', async () => {
    const message = "Couldn't load the stream. Check the URL, or whether the server is up and reachable.";
    const withId = tile(0, 'g1', {
      source: {
        id: 'src-1',
        label: 'Add-on channel',
        typeLabel: 'HLS stream URL',
        detail: '',
        kind: { kind: 'stream_url', url: 'https://stream.example.org/a.m3u8' },
      },
    });
    const props = {
      tile: withId,
      game: game('g1'),
      caption: null,
      dwell: null,
      captionDelayed: false,
      useMpvForTuners: false,
      onPin: noop,
      onFeature: noop,
      onToggleMute: noop,
      onRemove: noop,
      onKeep: noop,
      onBack: noop,
      onNotBreak: noop,
      onOpenProvider: noop,
      onFocusTile: noop,
    };
    made.length = 0;
    const swapped = vi.fn(() => Promise.resolve());
    const { unmount } = render(<Tile {...props} onPlaybackFailed={swapped} />);
    await act(async () => {
      made[0]!.onErr!(message);
    });
    expect(swapped).toHaveBeenCalledWith(0);
    expect(screen.queryByText('Stream won’t play')).toBeNull();
    unmount();
    resetFailedSources();

    made.length = 0;
    const none = vi.fn(() => Promise.reject(new Error('No other stream for this game')));
    render(<Tile {...props} onPlaybackFailed={none} />);
    await act(async () => {
      made[0]!.onErr!(message);
    });
    expect(screen.getByText('Stream won’t play')).toBeInTheDocument();
  });

  it('keeps trying untried sources until they run out, then shows the error', async () => {
    const message = "Couldn't load the stream. Check the URL, or whether the server is up and reachable.";
    const src = (id: string, url: string) =>
      tile(0, 'g1', {
        source: {
          id,
          label: 'Add-on channel',
          typeLabel: 'HLS stream URL',
          detail: '',
          kind: { kind: 'stream_url', url },
        },
      });
    const props = {
      game: game('g1'),
      caption: null,
      dwell: null,
      captionDelayed: false,
      useMpvForTuners: false,
      onPin: noop,
      onFeature: noop,
      onToggleMute: noop,
      onRemove: noop,
      onKeep: noop,
      onBack: noop,
      onNotBreak: noop,
      onOpenProvider: noop,
      onFocusTile: noop,
    };
    made.length = 0;
    let n = 0;
    const fallback = vi.fn(() => {
      n += 1;
      return n < 2 ? Promise.resolve() : Promise.reject(new Error('No other stream for this game'));
    });
    const { rerender } = render(
      <Tile
        {...props}
        tile={src('src-1', 'https://stream.example.org/a.m3u8')}
        onPlaybackFailed={fallback}
      />,
    );
    await act(async () => {
      made[0]!.onErr!(message);
    });
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Stream won’t play')).toBeNull();
    made.length = 0;
    rerender(
      <Tile
        {...props}
        tile={src('src-2', 'https://stream.example.org/b.m3u8')}
        onPlaybackFailed={fallback}
      />,
    );
    await act(async () => {
      made[0]!.onErr!(message);
    });
    expect(fallback).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Stream won’t play')).toBeInTheDocument();
  });

  it('keeps the fallback cap when a source change cancels the previous open', async () => {
    const message = "Couldn't load the stream. Check the URL, or whether the server is up and reachable.";
    const src = (id: string, url: string) =>
      tile(0, 'g1', {
        source: {
          id,
          label: 'Add-on channel',
          typeLabel: 'HLS stream URL',
          detail: '',
          kind: { kind: 'stream_url', url },
        },
      });
    const props = {
      game: game('g1'),
      caption: null,
      dwell: null,
      captionDelayed: false,
      useMpvForTuners: false,
      onPin: noop,
      onFeature: noop,
      onToggleMute: noop,
      onRemove: noop,
      onKeep: noop,
      onBack: noop,
      onNotBreak: noop,
      onOpenProvider: noop,
      onFocusTile: noop,
    };
    made.length = 0;
    const fallback = vi.fn(() => Promise.resolve());
    const { rerender } = render(
      <Tile
        {...props}
        tile={src('src-0', 'https://stream.example.org/0.m3u8')}
        onPlaybackFailed={fallback}
      />,
    );
    for (let i = 0; i < STREAM_FALLBACK_CAP; i++) {
      if (i > 0) {
        made.length = 0;
        rerender(
          <Tile
            {...props}
            tile={src(`src-${i}`, `https://stream.example.org/${i}.m3u8`)}
            onPlaybackFailed={fallback}
          />,
        );
      }
      await act(async () => {
        made[0]!.onErr!(message);
      });
    }
    expect(fallback).toHaveBeenCalledTimes(STREAM_FALLBACK_CAP);
    made.length = 0;
    rerender(
      <Tile
        {...props}
        tile={src(`src-${STREAM_FALLBACK_CAP}`, `https://stream.example.org/${STREAM_FALLBACK_CAP}.m3u8`)}
        onPlaybackFailed={fallback}
      />,
    );
    await act(async () => {
      made[0]!.onErr!(message);
    });
    expect(fallback).toHaveBeenCalledTimes(STREAM_FALLBACK_CAP);
    expect(screen.getByText('Stream won’t play')).toBeInTheDocument();
  });

  it('right-click opens pin, mute, and remove without pinning on the menu click', async () => {
    const onPin = vi.fn();
    const onToggleMute = vi.fn();
    const onRemove = vi.fn();
    const t = tile(0, 'g1', { audible: false, pinned: false });
    const user = userEvent.setup();
    render(
      <Tile
        tile={t}
        game={game('g1')}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        onPin={onPin}
        onFeature={noop}
        onToggleMute={onToggleMute}
        onRemove={onRemove}
        onKeep={noop}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
      />,
    );
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Tile 1:/ }));
    const menu = screen.getByRole('menu', { name: 'Tile 1 · Coldwater Tech at Ironwood State' });
    expect(menu).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Unmute' }));
    expect(onToggleMute).toHaveBeenCalledWith(0);
    expect(onPin).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.contextMenu(screen.getByRole('button', { name: /^Tile 1:/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove stream' }));
    expect(onRemove).toHaveBeenCalledWith(0);
  });

  it('turns commercial detection off and on for that stream', async () => {
    const onToggleCommercials = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <Tile
        tile={tile(0, 'g1')}
        game={game('g1')}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        onPin={noop}
        onFeature={noop}
        onToggleMute={noop}
        onRemove={noop}
        onKeep={noop}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
        onToggleCommercials={onToggleCommercials}
      />,
    );
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Tile 1:/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Turn off commercial detection' }));
    expect(onToggleCommercials).toHaveBeenCalledWith(0, false);
    expect(screen.queryByRole('menu')).toBeNull();

    rerender(
      <Tile
        tile={tile(0, 'g1', { breaksOff: true })}
        game={game('g1')}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        onPin={noop}
        onFeature={noop}
        onToggleMute={noop}
        onRemove={noop}
        onKeep={noop}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
        onToggleCommercials={onToggleCommercials}
      />,
    );
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Tile 1:/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Turn on commercial detection' }));
    expect(onToggleCommercials).toHaveBeenLastCalledWith(0, true);
  });

  it('hides commercial detection on a linear channel', () => {
    render(
      <Tile
        tile={tile(0, 'g1', { linear: true })}
        game={game('g1')}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        onPin={noop}
        onFeature={noop}
        onToggleMute={noop}
        onRemove={noop}
        onKeep={noop}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
        onToggleCommercials={vi.fn()}
      />,
    );
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Tile 1:/ }));
    expect(screen.queryByRole('menuitem', { name: /commercial detection/ })).toBeNull();
  });

  it('finds another stream for the game on this tile', async () => {
    const onFindAnother = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <Tile
        tile={tile(1, 'g1')}
        game={game('g1')}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        onPin={noop}
        onFeature={noop}
        onToggleMute={noop}
        onRemove={noop}
        onKeep={noop}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
        onFindAnother={onFindAnother}
      />,
    );
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Tile 2:/ }));
    expect(screen.getByRole('menu', { name: 'Tile 2 · Coldwater Tech at Ironwood State' })).toHaveTextContent(
      'Coldwater Tech at Ironwood State',
    );
    await user.click(screen.getByRole('menuitem', { name: 'Find another stream' }));
    expect(onFindAnother).toHaveBeenCalledWith(1);

    rerender(
      <Tile
        tile={tile(1, 'g1', { linear: true })}
        game={game('g1')}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        onPin={noop}
        onFeature={noop}
        onToggleMute={noop}
        onRemove={noop}
        onKeep={noop}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
        onFindAnother={onFindAnother}
      />,
    );
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Tile 2:/ }));
    expect(screen.queryByRole('menuitem', { name: 'Find another stream' })).toBeNull();
  });

  it('a click switches the tile without pinning it', async () => {
    const onPin = vi.fn();
    const onFeature = vi.fn();
    const user = userEvent.setup();
    render(
      <Tile
        tile={tile(0, 'g1')}
        game={game('g1')}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        onPin={onPin}
        onFeature={onFeature}
        onToggleMute={noop}
        onRemove={noop}
        onKeep={noop}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
      />,
    );
    await user.click(screen.getByRole('button', { name: /^Tile 1:/ }));
    expect(onFeature).toHaveBeenCalledWith(0);
    expect(onPin).not.toHaveBeenCalled();
  });

  it('offers Remove tile and Keep watching on a final', async () => {
    const onRemove = vi.fn();
    const onKeep = vi.fn();
    const t = tile(0, 'g1', {
      brk: { ...liveBrk, state: 'final', muted: true, evidence: 'game is final' },
    });
    const user = userEvent.setup();
    render(
      <Tile
        tile={t}
        game={game('g1', { status: 'final', clockLabel: 'FINAL' })}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        onPin={noop}
        onFeature={noop}
        onToggleMute={noop}
        onRemove={onRemove}
        onKeep={onKeep}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
      />,
    );
    expect(screen.queryByRole('button', { name: /It’s back/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Close tile 1 now' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close tile 1 now' }));
    expect(onRemove).toHaveBeenCalledWith(0);
    await user.click(screen.getByRole('button', { name: /^Keep watching/ }));
    expect(onKeep).toHaveBeenCalledWith(0);
  });

  it('tries the next mirror when the built-in player cannot start this address', () => {
    const swapped = vi.fn(() => Promise.resolve());
    const t = tile(0, 'g1', {
      source: {
        id: 'src-1',
        label: 'Add-on channel',
        typeLabel: 'HLS stream URL',
        detail: '',
        kind: { kind: 'stream_url', url: 'https://stream.example.org/a.ts' },
      },
    });
    render(
      <Tile
        tile={t}
        game={game('g1')}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        onPin={noop}
        onFeature={noop}
        onToggleMute={noop}
        onRemove={noop}
        onKeep={noop}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
        onPlaybackFailed={swapped}
      />,
    );
    expect(swapped).toHaveBeenCalledWith(0);
    expect(screen.queryByText('Stream won’t play')).toBeNull();
  });

  it('does not retire a tuner when mpv is selected and the player never starts', () => {
    vi.useFakeTimers();
    made.length = 0;
    const onPlaybackFailed = vi.fn();
    const t = tile(0, 'g1', {
      source: {
        id: 'src-1',
        label: 'Antenna tuner · ch 4.1',
        typeLabel: 'Antenna tuner',
        detail: 'ch 4.1',
        kind: {
          kind: 'tuner',
          url: 'http://192.168.1.50/auto/v4.1.ts',
          channel: '4.1',
          name: 'Example',
        },
      },
    });
    render(
      <Tile
        tile={t}
        game={game('g1')}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners
        onPin={noop}
        onFeature={noop}
        onToggleMute={noop}
        onRemove={noop}
        onKeep={noop}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
        onPlaybackFailed={onPlaybackFailed}
      />,
    );
    act(() => made[0]!.onErr!('window closed'));
    act(() => {
      vi.advanceTimersByTime(21_000);
    });
    expect(onPlaybackFailed).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('links out of a YouTube embed that is smaller than 200 by 200', () => {
    const Original = globalThis.ResizeObserver;
    class Small implements ResizeObserver {
      constructor(private cb: ResizeObserverCallback) {}
      observe(): void {
        this.cb([{ contentRect: { width: 120, height: 80 } } as ResizeObserverEntry], this);
      }
      unobserve(): void {}
      disconnect(): void {}
    }
    globalThis.ResizeObserver = Small;
    const t = tile(0, 'g1', {
      source: {
        label: 'Clip',
        typeLabel: 'Video embed',
        detail: '',
        kind: { kind: 'video_embed', video_id: 'abcdefghijk' },
      },
    });
    render(
      <Tile
        tile={t}
        game={game('g1')}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        onPin={noop}
        onFeature={noop}
        onToggleMute={noop}
        onRemove={noop}
        onKeep={noop}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
      />,
    );
    expect(screen.queryByTitle('Tile 1 video embed')).toBeNull();
    const link = screen.getByRole('link', { name: /Open on YouTube/ });
    expect(link).toHaveAttribute('href', 'https://www.youtube.com/watch?v=abcdefghijk');
    expect(link).toHaveAttribute('target', '_blank');
    globalThis.ResizeObserver = Original;
  });

  it('plays an embed in the tile, muted and never by itself', () => {
    const Original = globalThis.ResizeObserver;
    class Large implements ResizeObserver {
      cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(): void {
        this.cb([{ contentRect: { width: 640, height: 360 } } as ResizeObserverEntry], this);
      }
      unobserve(): void {}
      disconnect(): void {}
    }
    globalThis.ResizeObserver = Large;
    render(
      <Tile
        tile={tile(0, 'g1', {
          source: {
            label: 'Clip',
            typeLabel: 'Video embed',
            detail: '',
            kind: { kind: 'video_embed', video_id: 'abcdefghijk' },
          },
        })}
        game={game('g1')}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        onPin={noop}
        onFeature={noop}
        onToggleMute={noop}
        onRemove={noop}
        onKeep={noop}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
      />,
    );
    const frame = screen.getByTitle('Tile 1 video embed');
    expect(frame).toHaveAttribute(
      'src',
      'https://www.youtube-nocookie.com/embed/abcdefghijk?mute=1&controls=1',
    );
    expect(frame).toHaveAttribute('allow', 'encrypted-media; picture-in-picture');
    globalThis.ResizeObserver = Original;
  });

  it('escape closes the tile menu and does not pin', () => {
    const onPin = vi.fn();
    render(
      <Tile
        tile={tile(0, 'g1', { pinned: true })}
        game={game('g1')}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        onPin={onPin}
        onFeature={noop}
        onToggleMute={noop}
        onRemove={noop}
        onKeep={noop}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
      />,
    );
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Tile 1:/ }));
    expect(
      screen.getByRole('menu', { name: 'Tile 1 · Coldwater Tech at Ironwood State' }),
    ).toBeInTheDocument();
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => {
      window.dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onPin).not.toHaveBeenCalled();
  });
});

describe('Tile commercial check', () => {
  const stream = (
    breakCheckMs?: number,
    over: Partial<TileView> = {},
    extra: Partial<ComponentProps<typeof Tile>> = {},
  ) => {
    const onFrame = vi.fn();
    const t = tile(0, 'g1', {
      source: {
        label: 'HLS stream URL · stream.example.org',
        typeLabel: 'HLS stream URL',
        detail: 'stream.example.org',
        kind: { kind: 'stream_url', url: 'https://stream.example.org/live/index.m3u8', headers: [] },
      },
      ...over,
    });
    const props: ComponentProps<typeof Tile> = {
      ...extra,
      tile: t,
      game: game('g1'),
      caption: null,
      dwell: null,
      captionDelayed: false,
      useMpvForTuners: false,
      breakCheckMs,
      onFrame,
      onPin: noop,
      onFeature: noop,
      onToggleMute: noop,
      onRemove: noop,
      onKeep: noop,
      onBack: noop,
      onNotBreak: noop,
      onOpenProvider: noop,
      onFocusTile: noop,
    };
    const view = render(<Tile {...props} />);
    return { onFrame, view, t, props };
  };

  it('samples the picture on the Settings interval and follows a change', () => {
    vi.useFakeTimers();
    try {
      const { onFrame } = stream();
      act(() => vi.advanceTimersByTime(10_000));
      expect(onFrame).toHaveBeenCalledTimes(10);
      onFrame.mockClear();
      const slow = stream(2_500);
      act(() => vi.advanceTimersByTime(10_000));
      expect(slow.onFrame).toHaveBeenCalledTimes(4);
      // A new value from Settings restarts the sampler on it.
      slow.view.rerender(
        <Tile
          tile={slow.t}
          game={game('g1')}
          caption={null}
          dwell={null}
          captionDelayed={false}
          useMpvForTuners={false}
          breakCheckMs={500}
          onFrame={slow.onFrame}
          onPin={noop}
          onFeature={noop}
          onToggleMute={noop}
          onRemove={noop}
          onKeep={noop}
          onBack={noop}
          onNotBreak={noop}
          onOpenProvider={noop}
          onFocusTile={noop}
        />,
      );
      slow.onFrame.mockClear();
      act(() => vi.advanceTimersByTime(5_000));
      expect(slow.onFrame).toHaveBeenCalledTimes(10);
    } finally {
      vi.useRealTimers();
    }
  });

  it('samples at the rate the engine gives the tile, the lower-scoring half at half rate (ez-006)', () => {
    vi.useFakeTimers();
    try {
      const { onFrame, view, props, t } = stream(1_000, { sampleMs: 2_000 });
      act(() => vi.advanceTimersByTime(10_000));
      expect(onFrame).toHaveBeenCalledTimes(5);
      // Ranked back into the upper half: the full rate again.
      view.rerender(<Tile {...props} tile={{ ...t, sampleMs: 1_000 }} />);
      onFrame.mockClear();
      act(() => vi.advanceTimersByTime(4_000));
      expect(onFrame).toHaveBeenCalledTimes(4);
      // An old snapshot with no interval uses the Settings value.
      view.rerender(<Tile {...props} tile={{ ...t, sampleMs: 0 }} breakCheckMs={500} />);
      onFrame.mockClear();
      act(() => vi.advanceTimersByTime(2_000));
      expect(onFrame).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('pauses while the app is hidden or minimized and picks up when it is back (ez-006)', () => {
    vi.useFakeTimers();
    try {
      const { onFrame, view, props } = stream(undefined, {}, { away: true });
      act(() => vi.advanceTimersByTime(10_000));
      expect(onFrame).not.toHaveBeenCalled();
      view.rerender(<Tile {...props} away={false} />);
      act(() => vi.advanceTimersByTime(3_000));
      expect(onFrame).toHaveBeenCalledTimes(3);
      view.rerender(<Tile {...props} away />);
      onFrame.mockClear();
      act(() => vi.advanceTimersByTime(5_000));
      expect(onFrame).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('skips the OCR bands where no system text engine reads them (ez-006 PERF-3)', () => {
    vi.useFakeTimers();
    try {
      captureOpts.length = 0;
      const { onFrame, view, props } = stream(undefined, {}, { systemText: false });
      act(() => vi.advanceTimersByTime(3_000));
      expect(onFrame).toHaveBeenCalledTimes(3);
      expect(captureOpts).toEqual([{ bands: false }, { bands: false }, { bands: false }]);
      // Windows, macOS and Android read them; settings not loaded yet captures them as before.
      for (const systemText of [true, undefined]) {
        view.rerender(<Tile {...props} systemText={systemText} />);
        captureOpts.length = 0;
        act(() => vi.advanceTimersByTime(2_000));
        expect(captureOpts).toEqual([{ bands: true }, { bands: true }]);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not sample a linear channel, which the engine never reads (ez-006 PERF-5)', () => {
    vi.useFakeTimers();
    try {
      const { onFrame } = stream(undefined, { linear: true });
      act(() => vi.advanceTimersByTime(10_000));
      expect(onFrame).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Tile baseball bug', () => {
  const actions = {
    onPin: noop,
    onFeature: noop,
    onToggleMute: noop,
    onRemove: noop,
    onKeep: noop,
    onBack: noop,
    onNotBreak: noop,
    onOpenProvider: noop,
    onFocusTile: noop,
  };
  const show = (
    t: ReturnType<typeof tile>,
    g: ReturnType<typeof game>,
    extra: Partial<Parameters<typeof Tile>[0]> = {},
  ) =>
    render(
      <Tile
        tile={t}
        game={g}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        {...actions}
        {...extra}
      />,
    ).container;

  it('draws the inning, outs, count and occupied bases, with the words in the tile label', () => {
    const c = show(tile(0, 'b1', { scoringPosition: true }), baseballGame('b1'));
    const bug = c.querySelector('.bug') as HTMLElement;
    expect(bug).toHaveAttribute('aria-hidden', 'true');
    expect(bug.querySelector('.inn')).toHaveTextContent('▼8');
    expect(bug.querySelectorAll('.outs i')).toHaveLength(3);
    expect(bug.querySelectorAll('.outs i.on')).toHaveLength(1);
    expect(bug.querySelector('.cnt')).toHaveTextContent('2-1');
    expect(bug.querySelectorAll('.dia rect')).toHaveLength(3);
    const on = [...bug.querySelectorAll('.dia rect.on')].map((r) => r.getAttribute('data-base'));
    expect(on.sort()).toEqual(['second', 'third']);
    expect(bug.querySelector('.dh')).toBeNull();
    expect(screen.getByRole('button', { name: /^Tile 1:/ })).toHaveAccessibleName(
      'Tile 1: Ember Ridge 3, Lakeshire 2, live, bottom of the 8th, 1 out, 2 balls 1 strike, runners on 2nd and 3rd',
    );
  });

  it('shows only the inning between halves and a G2 tag for a doubleheader', () => {
    const c = show(
      tile(0, 'b1'),
      baseballGame('b1', { clockLabel: 'Mid 5th', period: 5 }, { half: 'middle', doubleheaderGame: 2 }),
    );
    expect(c.querySelector('.inn')).toHaveTextContent('Mid 5');
    expect(c.querySelector('.bb')).toBeNull();
    expect(c.querySelector('.dh')).toHaveTextContent('G2');
    expect(screen.getByRole('button', { name: /^Tile 1:/ }).getAttribute('aria-label')).toContain(
      'middle of the 5th, game 2 of a doubleheader',
    );
  });

  it('shows the clock read off the stream instead of the feed clock', () => {
    const c = show(tile(0, 'g1', { screenClock: 'Q3 12:04' }), game('g1'));
    expect(c.querySelector('.bug .qc')).toHaveTextContent('Q3 12:04');
    expect(c.querySelector('.bug .qc')).not.toHaveTextContent('Q4 2:11');
    expect(screen.getByRole('button', { name: /^Tile 1:/ }).getAttribute('aria-label')).toContain(
      'stream clock Q3 12:04',
    );
  });

  it('keeps the last stream clock on a break instead of the feed clock', () => {
    const c = show(
      tile(0, 'g1', {
        screenClock: 'Q3 12:04',
        brk: { ...liveBrk, state: 'break', muted: true },
      }),
      game('g1'),
    );
    expect(c.querySelector('.bug .qc')).toHaveTextContent('Q3 12:04 · BRK');
    expect(c.querySelector('.bug .qc')).not.toHaveTextContent('Q4 2:11');
  });

  it('has no PGM chip on the program and no tile number anywhere (ez-040)', () => {
    const scores = { awayScore: 21, homeScore: 24, clockLabel: 'Half', situationLabel: '' };
    const c = show(tile(6, 'g1', { featured: true }), game('g1', scores));
    expect(c.querySelector('.bug .air')).toBeNull();
    expect(c.querySelector('.bug')).not.toHaveTextContent('PGM');
    expect(c.querySelector('.bug')).not.toHaveTextContent('7');
    expect(c.querySelector('.bug')!.firstElementChild).toHaveClass('tm');
    expect(c.querySelector('.bug .qc')).toHaveTextContent('Half');
    // It is still how the menus, the keys and a screen reader name a tile.
    expect(screen.getByRole('button', { name: /^Tile 7:/ })).toBeInTheDocument();
    cleanup();
    const other = show(tile(6, 'g1'), game('g1', scores));
    expect(other.querySelector('.bug .air')).toBeNull();
    expect(other.querySelector('.bug')!.firstElementChild).toHaveClass('tm');
    cleanup();
    // A tile without a game has nothing to put there.
    const empty = render(
      <Tile
        tile={tile(6, 'none')}
        game={undefined}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        {...actions}
      />,
    ).container;
    expect(empty.querySelector('.bug')).toBeNull();
  });

  it('adds nothing new to a football bug', () => {
    const c = show(tile(0, 'g1', { redZone: true }), game('g1'));
    expect(c.querySelector('.bug .qc')).toHaveTextContent('Q4 2:11');
    expect(c.querySelector('.bug .bb, .bug .inn, .bug .dia, .bug .outs, .bug .dh')).toBeNull();
    const el = c.querySelector('.tile') as HTMLElement;
    expect(el).toHaveClass('redzone');
    expect(el).not.toHaveClass('risp');
  });

  it('marks runners in scoring position while live only', () => {
    const live = show(tile(0, 'b1', { scoringPosition: true }), baseballGame('b1'));
    expect(live.querySelector('.tile')).toHaveClass('risp');
    expect(live.querySelector('.tile')).not.toHaveClass('redzone');
    const brk = show(
      tile(1, 'b1', { scoringPosition: true, brk: { ...liveBrk, state: 'likely_break' } }),
      baseballGame('b1'),
    );
    expect(brk.querySelector('.tile')).not.toHaveClass('risp');
  });

  it('titles a weather delay and a postponed game', () => {
    show(
      tile(0, 'b1', {
        brk: { ...liveBrk, state: 'delay', muted: true, countdown: 'Back when play resumes' },
      }),
      baseballGame('b1', { status: 'delayed', clockLabel: 'DELAY', situationLabel: '' }),
    );
    expect(screen.getByText('Weather delay')).toBeInTheDocument();
    expect(screen.queryByText(/Back when play resumes/)).toBeNull();
    expect(screen.getByRole('button', { name: /^Tile 1:/ }).getAttribute('aria-label')).toContain(
      'in a weather delay, muted',
    );
    show(
      tile(1, 'b2', { brk: { ...liveBrk, state: 'final', muted: true } }),
      baseballGame('b2', { status: 'postponed', clockLabel: 'PPD', situationLabel: '' }),
    );
    expect(screen.getAllByText('Postponed').length).toBeGreaterThan(0);
    expect(screen.queryByText('Final')).toBeNull();
    expect(screen.getByRole('button', { name: /^Tile 2:/ }).getAttribute('aria-label')).toContain(
      'postponed',
    );
  });

  it('does not paint the why-we-are-here card on the tile', () => {
    const caption = {
      reason: 'high_leverage' as const,
      reasonLabel: 'High leverage',
      kicker: "Why we're here",
      headline: 'LKS down 1 · runners on 2nd & 3rd · 1 out, bottom 8th',
      context: 'Win probability 44%',
      content: 'live_gameplay' as const,
      reasonText: 'Live — LKS high leverage',
    };
    const t = tile(0, 'b1', { featured: true });
    render(
      <Tile
        tile={t}
        game={baseballGame('b1')}
        caption={caption}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        {...actions}
      />,
    );
    expect(screen.queryByText("Why we're here")).toBeNull();
    expect(screen.queryByText(caption.headline)).toBeNull();
    expect(screen.queryByText(/44%/)).toBeNull();
  });
});

describe('Tile picture crop', () => {
  const actions = {
    onPin: noop,
    onFeature: noop,
    onToggleMute: noop,
    onRemove: noop,
    onKeep: noop,
    onBack: noop,
    onNotBreak: noop,
    onOpenProvider: noop,
    onFocusTile: noop,
  };

  beforeEach(() => localStorage.removeItem('endzone.picture'));

  it('starts on fill and applies the crop the user picks', async () => {
    const user = userEvent.setup();
    render(
      <Tile
        tile={tile(0, 'g1')}
        game={game('g1')}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        {...actions}
      />,
    );
    const surface = screen.getByRole('button', { name: /^Tile 1:/ });
    expect(surface).toHaveAttribute('data-crop', 'fill');
    await user.click(screen.getByRole('button', { name: 'Picture: Fill' }));
    await user.click(screen.getByRole('menuitemradio', { name: /Stretch/ }));
    expect(surface).toHaveAttribute('data-crop', 'stretch');
    expect(screen.getByRole('button', { name: 'Picture: Stretch' })).toBeInTheDocument();
    expect(screen.queryByRole('menu', { name: 'Picture' })).toBeNull();
  });

  describe('a picture per tile (ez-071)', () => {
    const wall = (sources?: [string, string, string]) => (
      <>
        {[0, 1, 2].map((i) => (
          <Tile
            key={i}
            tile={tile(i, `g${i}`, {
              ...(sources
                ? {
                    source: {
                      id: sources[i],
                      label: 'Demo',
                      typeLabel: 'Demo graphics',
                      detail: '',
                      kind: { kind: 'demo' },
                    },
                  }
                : {}),
            })}
            game={game(`g${i}`)}
            useMpvForTuners={false}
            {...actions}
          />
        ))}
      </>
    );
    const surface = (n: number) => screen.getByRole('button', { name: new RegExp(`^Tile ${n}:`) });
    const crops = () => [1, 2, 3].map((n) => surface(n).getAttribute('data-crop'));
    /** The tile's menu, then Picture, then a row of it. */
    async function pick(
      user: ReturnType<typeof userEvent.setup>,
      n: number,
      row: RegExp,
      role: 'menuitemradio' | 'menuitem' = 'menuitemradio',
    ) {
      fireEvent.contextMenu(surface(n), { clientX: 40, clientY: 40 });
      await user.click(screen.getByRole('menuitem', { name: /^Picture:/ }));
      await user.click(within(screen.getByRole('menu', { name: 'Picture' })).getByRole(role, { name: row }));
      expect(screen.queryByRole('menu')).toBeNull();
    }

    it('changes one tile from its menu and no other', async () => {
      const user = userEvent.setup();
      const { unmount } = render(wall());
      await pick(user, 2, /^4:3/);
      expect(crops()).toEqual(['fill', '43', 'fill']);
      await pick(user, 3, /^Fit/);
      expect(crops()).toEqual(['fill', '43', 'fit']);
      // As it was after a restart, too.
      unmount();
      render(wall());
      expect(crops()).toEqual(['fill', '43', 'fit']);
    });

    it('Set as default reaches every tile without its own, at once', async () => {
      const user = userEvent.setup();
      render(wall());
      await pick(user, 1, /^4:3/);
      await pick(user, 2, /^Stretch/);
      await pick(user, 2, /^Set as default/, 'menuitem');
      expect(crops()).toEqual(['43', 'stretch', 'stretch']);
      // Tile 3 keeps following: a later change of the default reaches it, and not tiles 1 and 2.
      act(() => saveDefaultPicture('zoom'));
      expect(crops()).toEqual(['43', 'stretch', 'zoom']);
    });

    it('Use default goes back to the setting, and says which one it is', async () => {
      const user = userEvent.setup();
      saveDefaultPicture('fit');
      render(wall());
      await pick(user, 1, /^Zoom/);
      expect(crops()).toEqual(['zoom', 'fit', 'fit']);
      await user.click(within(surface(1)).getByRole('button', { name: 'Picture: Zoom' }));
      const row = screen.getByRole('menuitemradio', { name: /^Use default/ });
      expect(row).toHaveTextContent('Fit');
      expect(row).toHaveAttribute('aria-checked', 'false');
      expect(screen.getByRole('menuitemradio', { name: /^Zoom/ })).toHaveAttribute('aria-checked', 'true');
      await user.click(row);
      expect(crops()).toEqual(['fit', 'fit', 'fit']);
      act(() => saveDefaultPicture('stretch'));
      expect(crops()).toEqual(['stretch', 'stretch', 'stretch']);
    });

    it('offers Set as default only for a picture that is not the default already', async () => {
      const user = userEvent.setup();
      savePicture('tile:1', 'fill');
      savePicture('tile:2', 'zoom');
      render(wall());
      const offered = async (n: number) => {
        await user.click(within(surface(n)).getByRole('button', { name: /^Picture:/ }));
        const found = screen.queryByRole('menuitem', { name: /^Set as default/ }) != null;
        await user.keyboard('{Escape}');
        return found;
      };
      expect([await offered(1), await offered(2), await offered(3)]).toEqual([false, false, true]);
    });

    it('stays with the stream when another one takes the tile', () => {
      savePicture('src-b', '43');
      const { rerender } = render(wall(['src-a', 'src-b', 'src-c']));
      expect(crops()).toEqual(['fill', '43', 'fill']);
      rerender(wall(['src-b', 'src-d', 'src-c']));
      expect(crops()).toEqual(['43', 'fill', 'fill']);
    });

    it('opens from the keyboard on the current choice, and gives focus back to the tile', async () => {
      const user = userEvent.setup();
      savePicture('tile:0', 'zoom');
      render(wall());
      surface(1).focus();
      fireEvent.keyDown(surface(1), { key: 'ContextMenu' });
      const item = screen.getByRole('menuitem', { name: 'Picture: Zoom' });
      item.focus();
      await user.keyboard('{Enter}');
      expect(screen.getByRole('menuitemradio', { name: /^Zoom/ })).toHaveFocus();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('menu')).toBeNull();
      expect(surface(1)).toHaveFocus();
    });

    it('is not in the menu of a provider window, whose picture is not drawn here', () => {
      render(
        <Tile
          tile={tile(0, 'g1', {
            source: {
              label: 'Provider window',
              typeLabel: 'Provider window',
              detail: '',
              kind: { kind: 'provider_window', external_url: 'https://provider.example.com/watch' },
            },
          })}
          game={game('g1')}
          useMpvForTuners={false}
          {...actions}
        />,
      );
      fireEvent.contextMenu(surface(1), { clientX: 40, clientY: 40 });
      expect(screen.getByRole('menuitem', { name: 'Remove stream' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: /^Picture/ })).toBeNull();
    });
  });
});

describe('Tile frame samples', () => {
  it('sends one frame while the previous sample is still in flight', () => {
    vi.useFakeTimers();
    captured = () => ({ width: 2, height: 2, gray: 'AA' });
    const onFrame = vi.fn(() => new Promise<void>(() => undefined));
    const t = tile(0, 'g1', {
      source: {
        label: 'HLS stream URL · stream.example.org',
        typeLabel: 'HLS stream URL',
        detail: 'stream.example.org',
        kind: { kind: 'stream_url', url: 'https://stream.example.org/a.m3u8', headers: [] },
      },
    });
    render(
      <Tile
        tile={t}
        game={game('g1')}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        onPin={noop}
        onFeature={noop}
        onToggleMute={noop}
        onRemove={noop}
        onKeep={noop}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
        onFrame={onFrame}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(onFrame).toHaveBeenCalledTimes(1);
    captured = null;
    vi.useRealTimers();
  });
});

describe('Tile provider window (E10)', () => {
  const providerTile = tile(0, 'g1', {
    source: {
      label: 'Provider',
      typeLabel: 'Provider window',
      detail: '',
      kind: { kind: 'provider_window', external_url: 'https://provider.example.com/watch' },
    },
  });
  const props = {
    tile: providerTile,
    game: game('g1'),
    caption: null,
    dwell: null,
    captionDelayed: false,
    useMpvForTuners: false,
    onPin: noop,
    onFeature: noop,
    onToggleMute: noop,
    onRemove: noop,
    onKeep: noop,
    onBack: noop,
    onNotBreak: noop,
    onFocusTile: noop,
  };
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    vi.unstubAllGlobals();
  });

  it('offers Open window on the desktop', async () => {
    const onOpenProvider = vi.fn();
    render(<Tile {...props} onOpenProvider={onOpenProvider} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open window' }));
    expect(onOpenProvider).toHaveBeenCalledWith(0, 'https://provider.example.com/watch');
  });

  it('has no Open window in the Android app, only a plain note', () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    vi.stubGlobal('navigator', {
      ...navigator,
      userAgent: 'Mozilla/5.0 (Linux; Android 16; SM-S948B) Mobile',
    });
    render(<Tile {...props} onOpenProvider={noop} />);
    expect(screen.queryByRole('button', { name: 'Open window' })).toBeNull();
    expect(screen.getByText('Opens in the desktop app.')).toBeInTheDocument();
  });
});

describe('Tile from a keyboard or controller (ez-002)', () => {
  const props = {
    caption: null,
    dwell: null,
    captionDelayed: false,
    useMpvForTuners: false,
    onPin: noop,
    onFeature: noop,
    onToggleMute: noop,
    onRemove: noop,
    onKeep: noop,
    onBack: noop,
    onNotBreak: noop,
    onOpenProvider: noop,
    onFocusTile: noop,
  };

  it('opens the tile menu with the ContextMenu key, focuses its first item, and gives focus back on Esc', () => {
    const onPin = vi.fn();
    render(<Tile {...props} tile={tile(0, 'g1')} game={game('g1')} onPin={onPin} />);
    const t = screen.getByRole('button', { name: /^Tile 1:/ });
    t.focus();
    fireEvent.keyDown(t, { key: 'ContextMenu' });
    const menu = screen.getByRole('menu', { name: 'Tile 1 · Coldwater Tech at Ironwood State' });
    expect(document.activeElement).toBe(menu.querySelector('[role="menuitem"]'));
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(t);
    expect(onPin).not.toHaveBeenCalled();
  });

  it('opens it with Shift+F10 too', () => {
    render(<Tile {...props} tile={tile(0, 'g1')} game={game('g1')} />);
    const t = screen.getByRole('button', { name: /^Tile 1:/ });
    fireEvent.keyDown(t, { key: 'F10', shiftKey: true });
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('stops an app-decoded stream while suspended and reconnects it on a new epoch', () => {
    made.length = 0;
    const t = tile(0, 'g1', {
      source: {
        label: 'HLS stream URL · stream.example.org',
        typeLabel: 'HLS stream URL',
        detail: 'stream.example.org',
        kind: { kind: 'stream_url', url: 'https://stream.example.org/live/index.m3u8', headers: [] },
      },
    });
    const { rerender } = render(<Tile {...props} tile={t} game={game('g1')} epoch={0} />);
    expect(made).toHaveLength(1);
    rerender(<Tile {...props} tile={t} game={game('g1')} epoch={0} suspended />);
    expect(made[0]!.destroyed).toBe(true);
    expect(made).toHaveLength(1);
    rerender(<Tile {...props} tile={t} game={game('g1')} epoch={0} />);
    expect(made).toHaveLength(2);
    rerender(<Tile {...props} tile={t} game={game('g1')} epoch={1} />);
    expect(made[1]!.destroyed).toBe(true);
    expect(made).toHaveLength(3);
  });

  it('leaves a provider window alone when suspended', () => {
    made.length = 0;
    const t = tile(0, 'g1', {
      source: {
        label: 'Provider window',
        typeLabel: 'Provider window',
        detail: 'provider.example.org',
        kind: { kind: 'provider_window', external_url: 'https://provider.example.org/watch' },
      },
    });
    const { rerender } = render(<Tile {...props} tile={t} game={game('g1')} />);
    const before = made.length;
    rerender(<Tile {...props} tile={t} game={game('g1')} suspended epoch={3} />);
    expect(made.length).toBe(before);
    expect(made.every((m) => !m.destroyed)).toBe(true);
  });
});

describe('Tile failed-source memory, loudness note, and drag (ez-061, ez-057, ez-063)', () => {
  afterEach(() => {
    resetFailedSources();
    cleanup();
  });

  const stream = (id: string, url: string) =>
    tile(0, 'g1', {
      source: {
        id,
        label: 'HLS stream URL · stream.example.org',
        typeLabel: 'HLS stream URL',
        detail: 'stream.example.org',
        kind: { kind: 'stream_url', url, headers: [] },
      },
    });

  const props = {
    game: game('g1'),
    caption: null,
    dwell: null,
    captionDelayed: false,
    useMpvForTuners: false,
    onPin: noop,
    onFeature: noop,
    onToggleMute: noop,
    onRemove: noop,
    onKeep: noop,
    onBack: noop,
    onNotBreak: noop,
    onOpenProvider: noop,
    onFocusTile: noop,
  };

  it('skips a source that already failed for this game when the tile opens again', async () => {
    const url = 'https://stream.example.org/a.m3u8';
    rememberFailedSource('g1', 'src-1', url);
    const fallback = vi.fn(() => Promise.resolve());
    made.length = 0;
    render(<Tile {...props} tile={stream('src-1', url)} onPlaybackFailed={fallback} />);
    await act(async () => undefined);
    expect(fallback).toHaveBeenCalledWith(0);
    expect(failedAt('g1', 'src-1', url)).not.toBeNull();
  });

  // ez-069: the player of a source played as the last resort starts after the sampler does.
  describe('the commercial check on a source that already failed for this game', () => {
    const url = 'https://stream.example.org/a.m3u8';
    const open = (fallback: () => Promise<void>) => {
      rememberFailedSource('g1', 'src-1', url);
      captureOpts.length = 0;
      const onFrame = vi.fn();
      const view = render(
        <Tile
          {...props}
          tile={{ ...stream('src-1', url), detection: 'data_and_scorebug' }}
          breakCheckMs={1_000}
          onFrame={onFrame}
          onPlaybackFailed={fallback}
        />,
      );
      return { onFrame, view };
    };
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    it('runs when that source is played because nothing else is left', async () => {
      const fallback = vi.fn(() => Promise.reject(new Error('none')));
      const { onFrame, view } = open(fallback);
      await act(async () => undefined);
      expect(fallback).toHaveBeenCalledTimes(1);
      act(() => vi.advanceTimersByTime(3_000));
      expect(captureOpts).toHaveLength(3);
      expect(onFrame).toHaveBeenCalledTimes(3);
      view.unmount();
      act(() => vi.advanceTimersByTime(3_000));
      expect(captureOpts).toHaveLength(3);
    });

    it('reads no picture while the search for another source is still running', async () => {
      const { onFrame } = open(() => new Promise<void>(() => undefined));
      await act(async () => undefined);
      act(() => vi.advanceTimersByTime(10_000));
      expect(captureOpts).toHaveLength(0);
      expect(onFrame).not.toHaveBeenCalled();
    });
  });

  it('starts with a clean tried-source set after the tile unmounts and remounts', async () => {
    const url = 'https://stream.example.org/a.m3u8';
    rememberFailedSource('g1', 'src-1', url);
    const fallback = vi.fn(() => Promise.resolve());
    const { unmount } = render(<Tile {...props} tile={stream('src-1', url)} onPlaybackFailed={fallback} />);
    await act(async () => undefined);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(fallbackWasTried(0, 'src-1')).toBe(true);
    unmount();
    expect(fallbackWasTried(0, 'src-1')).toBe(false);
    render(<Tile {...props} tile={stream('src-1', url)} onPlaybackFailed={fallback} />);
    await act(async () => undefined);
    expect(fallback).toHaveBeenCalledTimes(2);
  });

  it('does not ping-pong between two failed saved sources', async () => {
    const a = 'https://stream.example.org/a.m3u8';
    const b = 'https://stream.example.org/b.m3u8';
    rememberFailedSource('g1', 'src-1', a);
    rememberFailedSource('g1', 'src-2', b);
    const fallback = vi.fn(() => Promise.resolve());
    made.length = 0;
    const { rerender } = render(<Tile {...props} tile={stream('src-1', a)} onPlaybackFailed={fallback} />);
    await act(async () => undefined);
    expect(fallback).toHaveBeenCalledTimes(1);
    made.length = 0;
    rerender(<Tile {...props} tile={stream('src-2', b)} onPlaybackFailed={fallback} />);
    await act(async () => undefined);
    expect(fallback).toHaveBeenCalledTimes(2);
    made.length = 0;
    rerender(<Tile {...props} tile={stream('src-1', a)} onPlaybackFailed={fallback} />);
    await act(async () => undefined);
    expect(fallback).toHaveBeenCalledTimes(2);
    expect(made.length).toBe(1);
  });

  it('does not refresh a known failure TTL when the tile skips that source', async () => {
    const url = 'https://stream.example.org/a.m3u8';
    const at = Date.now();
    rememberFailedSource('g1', 'src-1', url, at);
    const fallback = vi.fn(() => Promise.resolve());
    render(<Tile {...props} tile={stream('src-1', url)} onPlaybackFailed={fallback} />);
    await act(async () => undefined);
    expect(fallback).toHaveBeenCalledWith(0);
    expect(failedAt('g1', 'src-1', url)).toBe(at);
  });

  it('says in the tile menu when the stream is not Web-Audio leveled', async () => {
    render(<Tile {...props} tile={stream('src-1', 'https://stream.example.org/a.m3u8')} />);
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Tile 1:/ }));
    expect(await screen.findByRole('note')).toHaveTextContent(LOUDNESS_MENU_NOTE);
  });

  it('trades places on drop and does not treat the drag as a click', () => {
    const onTrade = vi.fn();
    const onFeature = vi.fn();
    const from = stream('src-1', 'https://stream.example.org/a.m3u8');
    render(
      <>
        <Tile {...props} tile={from} onTrade={onTrade} onFeature={onFeature} />
        <Tile {...props} tile={tile(1, 'g2')} onTrade={onTrade} onFeature={onFeature} />
      </>,
    );
    const a = document.querySelector<HTMLElement>('[data-tile="0"]')!;
    const b = document.querySelector<HTMLElement>('[data-tile="1"]')!;
    const original = document.elementFromPoint;
    document.elementFromPoint = () => b;
    fireEvent.pointerDown(a, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(a, { clientX: 40, clientY: 12, pointerId: 1 });
    fireEvent.pointerUp(a, { clientX: 40, clientY: 12, pointerId: 1 });
    fireEvent.click(a);
    document.elementFromPoint = original;
    expect(onTrade).toHaveBeenCalledWith(0, 1);
    expect(onFeature).not.toHaveBeenCalled();
  });

  it('does not swallow a later click when the browser omits the click after a drag', () => {
    vi.useFakeTimers();
    const onFeature = vi.fn();
    render(
      <Tile
        {...props}
        tile={stream('src-1', 'https://stream.example.org/a.m3u8')}
        onTrade={noop}
        onFeature={onFeature}
      />,
    );
    const a = document.querySelector<HTMLElement>('[data-tile="0"]')!;
    const original = document.elementFromPoint;
    document.elementFromPoint = () => a;
    fireEvent.pointerDown(a, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(a, { clientX: 40, clientY: 12, pointerId: 1 });
    fireEvent.pointerUp(a, { clientX: 40, clientY: 12, pointerId: 1 });
    document.elementFromPoint = original;
    act(() => {
      vi.advanceTimersByTime(250);
    });
    fireEvent.click(a);
    expect(onFeature).toHaveBeenCalledWith(0);
    vi.useRealTimers();
  });

  it('clears a remembered failure when the stream starts playing after Retry', async () => {
    const url = 'https://stream.example.org/a.m3u8';
    rememberFailedSource('g1', 'src-1', url);
    const user = userEvent.setup();
    made.length = 0;
    render(<Tile {...props} tile={stream('src-1', url)} />);
    act(() =>
      made[0]!.onErr!("Couldn't load the stream. Check the URL, or whether the server is up and reachable."),
    );
    expect(failedForGame('g1', 'src-1', url)).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    const video = document.querySelector('video');
    expect(video).not.toBeNull();
    fireEvent(video!, new Event('playing'));
    expect(failedForGame('g1', 'src-1', url)).toBe(false);
  });
});
