import { act, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { vi } from 'vitest';
import type { Player } from '../players';
import { game, liveBrk, tile } from '../test/fixtures';
import { STREAM_FALLBACK_CAP } from '../lib/streamFallback';
import type { TileView } from '../types';

const made: { onErr: ((m: string) => void) | null }[] = [];
vi.mock('../players', async (orig) => {
  const real = await orig<typeof import('../players')>();
  return {
    ...real,
    createPlayer: (): Player => {
      const rec = { onErr: null as ((m: string) => void) | null };
      made.push(rec);
      return {
        backend: 'hls',
        canReadFrames: true,
        isExternalWindow: false,
        attach: () => undefined,
        setMuted: () => undefined,
        setVolume: () => undefined,
        setQuality: () => undefined,
        onError: (cb) => (rec.onErr = cb),
        destroy: () => undefined,
      };
    },
  };
});

const { MobileTile } = await import('./MobileTile');

const noop = () => undefined;
type Props = ComponentProps<typeof MobileTile>;

function props(t: TileView, over: Partial<Props> = {}): Props {
  return {
    tile: t,
    game: game(t.gameId ?? 'g1'),
    role: 'grid',
    position: 0,
    listening: false,
    now: 48_000,
    masterVolume: 100,
    masterMuted: false,
    sampleMs: null,
    maxHeight: null,
    pinned: false,
    promoted: false,
    bare: false,
    directorOn: true,
    crop: null,
    captions: false,
    listenTo: null,
    onTap: noop,
    onLongPress: noop,
    onItsBack: noop,
    onKeep: noop,
    onRemove: noop,
    onNotBreak: noop,
    onAudio: noop,
    onListen: noop,
    onSources: noop,
    onFrame: async () => undefined,
    onPlaybackFailed: async () => undefined,
    onStreamError: noop,
    ...over,
  };
}

const hls = (id: string, url: string) =>
  tile(0, 'g1', {
    source: {
      id,
      label: 'Add-on channel',
      typeLabel: 'HLS stream URL',
      detail: '',
      kind: { kind: 'stream_url', url },
    },
  });

describe('MobileTile stream fallback', () => {
  it('tries another source before showing the error, and shows it when none is left', async () => {
    const message = "Couldn't load the stream. Check the URL, or whether the server is up and reachable.";
    made.length = 0;
    const swapped = vi.fn(() => Promise.resolve());
    const { unmount } = render(
      <MobileTile
        {...props(hls('src-1', 'https://stream.example.org/a.m3u8'), { onPlaybackFailed: swapped })}
      />,
    );
    await act(async () => {
      made[0]!.onErr!(message);
    });
    expect(swapped).toHaveBeenCalledWith(0);
    expect(screen.queryByText('Stream won’t play')).toBeNull();
    unmount();

    made.length = 0;
    const none = vi.fn(() => Promise.reject(new Error('No other stream for this game')));
    render(
      <MobileTile
        {...props(hls('src-1', 'https://stream.example.org/a.m3u8'), { onPlaybackFailed: none })}
      />,
    );
    await act(async () => {
      made[0]!.onErr!(message);
    });
    expect(screen.getByText('Stream won’t play')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sources' })).toBeInTheDocument();
  });

  it('a final keeps its score when its stream has ended; kept, it shows the error (ez-073)', async () => {
    made.length = 0;
    const none = () => Promise.reject(new Error('No other stream for this game'));
    const over = (kept: boolean) => {
      const t = hls('src-1', 'https://stream.example.org/a.m3u8');
      const brk = { ...liveBrk, state: 'final' as const, muted: true };
      return <MobileTile {...props({ ...t, brk, kept }, { onPlaybackFailed: none })} />;
    };
    const { rerender } = render(over(false));
    await act(async () => {
      made[0]!.onErr!('The stream stopped answering.');
    });
    expect(document.querySelector('.ov.fin')).toBeInTheDocument();
    expect(screen.queryByText('Stream won’t play')).toBeNull();
    rerender(over(true));
    expect(document.querySelector('.ov.fin')).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('cycles untried sources and stops when the fallback is exhausted', async () => {
    const message = "Couldn't load the stream. Check the URL, or whether the server is up and reachable.";
    made.length = 0;
    let n = 0;
    const fallback = vi.fn(() => {
      n += 1;
      return n < 2 ? Promise.resolve() : Promise.reject(new Error('No other stream for this game'));
    });
    const { rerender } = render(
      <MobileTile
        {...props(hls('src-1', 'https://stream.example.org/a.m3u8'), { onPlaybackFailed: fallback })}
      />,
    );
    await act(async () => {
      made[0]!.onErr!(message);
    });
    expect(fallback).toHaveBeenCalledTimes(1);
    made.length = 0;
    rerender(
      <MobileTile
        {...props(hls('src-2', 'https://stream.example.org/b.m3u8'), { onPlaybackFailed: fallback })}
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
    made.length = 0;
    const fallback = vi.fn(() => Promise.resolve());
    const { rerender } = render(
      <MobileTile
        {...props(hls('src-0', 'https://stream.example.org/0.m3u8'), { onPlaybackFailed: fallback })}
      />,
    );
    for (let i = 0; i < STREAM_FALLBACK_CAP; i++) {
      if (i > 0) {
        made.length = 0;
        rerender(
          <MobileTile
            {...props(hls(`src-${i}`, `https://stream.example.org/${i}.m3u8`), {
              onPlaybackFailed: fallback,
            })}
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
      <MobileTile
        {...props(
          hls(`src-${STREAM_FALLBACK_CAP}`, `https://stream.example.org/${STREAM_FALLBACK_CAP}.m3u8`),
          {
            onPlaybackFailed: fallback,
          },
        )}
      />,
    );
    await act(async () => {
      made[0]!.onErr!(message);
    });
    expect(fallback).toHaveBeenCalledTimes(STREAM_FALLBACK_CAP);
    expect(screen.getByText('Stream won’t play')).toBeInTheDocument();
  });
});
