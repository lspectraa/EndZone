import { render, screen } from '@testing-library/react';
import { game, liveBrk, tile } from '../test/fixtures';
import { MobileTile } from './MobileTile';

const noop = () => undefined;

describe('MobileTile', () => {
  it('compact final countdown', () => {
    render(
      <MobileTile
        tile={tile(0, 'g1', {
          source: null,
          brk: { ...liveBrk, state: 'final', muted: true },
          closesAt: 300_000,
          closeTotalMs: 300_000,
        })}
        game={game('g1', { status: 'final' })}
        role="grid"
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
        onTap={noop}
        onLongPress={noop}
        onItsBack={noop}
        onKeep={noop}
        onSwapLive={noop}
        onRemove={noop}
        onFrame={async () => undefined}
        onPlaybackFailed={async () => undefined}
        onStreamError={noop}
      />,
    );
    expect(screen.getByText('Final · 4:12')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close now' })).toBeInTheDocument();
  });
});
