import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import type { Player } from '../players';
import { game, liveBrk, tile } from '../test/fixtures';

// A fake player that lets the test fire a playback error.
const made: { onErr: ((m: string) => void) | null; destroyed: boolean }[] = [];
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
        attach: () => undefined,
        setMuted: () => undefined,
        setQuality: () => undefined,
        onError: (cb) => (rec.onErr = cb),
        destroy: () => (rec.destroyed = true),
      };
    },
  };
});

const { Tile } = await import('./Tile');

const noop = () => undefined;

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
    const menu = screen.getByRole('menu', { name: 'Tile 1' });
    expect(menu).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Unmute' }));
    expect(onToggleMute).toHaveBeenCalledWith(0);
    expect(onPin).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.contextMenu(screen.getByRole('button', { name: /^Tile 1:/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove stream' }));
    expect(onRemove).toHaveBeenCalledWith(0);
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

  it('closes a final immediately and can keep the stream', async () => {
    const onRemove = vi.fn();
    const onKeep = vi.fn();
    const t = tile(0, 'g1', {
      brk: { ...liveBrk, state: 'final', muted: true, evidence: 'game is final' },
      closesInMs: 9 * 60 * 1000,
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
    await user.click(screen.getByRole('button', { name: 'Close now' }));
    expect(onRemove).toHaveBeenCalledWith(0);
    await user.click(screen.getByRole('button', { name: 'Keep stream' }));
    expect(onKeep).toHaveBeenCalledWith(0);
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
    expect(screen.getByRole('menu', { name: 'Tile 1' })).toBeInTheDocument();
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => {
      window.dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onPin).not.toHaveBeenCalled();
  });
});
