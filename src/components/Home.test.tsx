import { render, screen } from '@testing-library/react';
import type { UserSource } from '../types';
import { game } from '../test/fixtures';
import { Home } from './Home';

const noop = () => undefined;

describe('Home', () => {
  it('shows a final score and does not offer to open the stream', () => {
    render(
      <Home
        games={[
          game('g1', {
            status: 'final',
            clockLabel: 'FINAL',
            awayScore: 17,
            homeScore: 24,
          }),
        ]}
        sources={[]}
        adapter="espn"
        onOpen={noop}
        onSources={noop}
        onWatch={noop}
      />,
    );
    expect(screen.getByRole('region', { name: 'Final' })).toBeInTheDocument();
    expect(screen.getByText('Final score')).toBeInTheDocument();
    expect(screen.getByText('24')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open/ })).toBeNull();
  });

  it('shows the stream that is actually open for the game', () => {
    const saved: UserSource = {
      id: 'src-1',
      label: 'Add-on channel · Coldwater Tech at Ironwood State',
      kind: { kind: 'stream_url', url: 'https://stream.example.org/a.m3u8' },
      broadcastHint: 'Coldwater Tech at Ironwood State',
      origin: 'Add-on manifest',
    };
    const mirror: UserSource = {
      id: 'src-2',
      label: 'Add-on channel · Coldwater Tech at Ironwood State · mirror',
      kind: { kind: 'stream_url', url: 'https://stream.example.org/b.m3u8' },
      broadcastHint: 'Coldwater Tech at Ironwood State',
      origin: 'Add-on manifest',
    };
    render(
      <Home
        games={[
          game('g1', {
            status: 'in_progress',
            away: { id: 'a', abbr: 'CWT', name: 'Coldwater Tech', color: '#123456', rank: null },
            home: { id: 'b', abbr: 'IWS', name: 'Ironwood State', color: '#654321', rank: null },
          }),
        ]}
        sources={[saved, mirror]}
        open={[{ gameId: 'g1', sourceId: 'src-2' }]}
        adapter="espn"
        onOpen={noop}
        onSources={noop}
        onWatch={noop}
      />,
    );
    expect(screen.getByRole('button', { name: /mirror/ })).toBeInTheDocument();
  });
});
