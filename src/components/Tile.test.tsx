import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import type { Player } from '../players';
import { game, tile } from '../test/fixtures';

// A fake player that lets the test fire a playback error.
const made: { onErr: ((m: string) => void) | null; destroyed: boolean }[] = [];
vi.mock('../players', async (orig) => {
  const real = await orig<typeof import('../players')>();
  return {
    ...real,
    createPlayer: (): Player => {
      const rec = { onErr: null as ((m: string) => void) | null, destroyed: false };
      made.push(rec);
      return {
        backend: 'hls',
        canReadFrames: true,
        isExternalWindow: false,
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
});
