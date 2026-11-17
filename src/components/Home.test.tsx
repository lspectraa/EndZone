import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import type { UserSource } from '../types';
import { baseballGame, game } from '../test/fixtures';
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
    const football = screen.getByRole('region', { name: 'Football' });
    expect(within(football).getByRole('heading', { name: /^College/ })).toBeInTheDocument();
    expect(within(football).getByText('Final score')).toBeInTheDocument();
    expect(within(football).getByText('24')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open/ })).toBeNull();
  });

  it('groups live games by sport and league', async () => {
    const user = userEvent.setup();
    render(
      <Home
        games={[
          game('c', { status: 'in_progress', sport: 'college_football' }),
          game('p', {
            status: 'in_progress',
            sport: 'pro_football',
            away: { id: 'g', abbr: 'GBU', name: 'Granite Bluff', color: '#123456', rank: null },
            home: { id: 'm', abbr: 'MVU', name: 'Marrow Valley', color: '#654321', rank: null },
          }),
          game('h', {
            status: 'in_progress',
            sport: 'hockey',
            away: { id: 'e', abbr: 'ER', name: 'Ember Ridge', color: '#123456', rank: null },
            home: { id: 'l', abbr: 'LKS', name: 'Lakeshire', color: '#654321', rank: null },
          }),
        ]}
        sources={[]}
        adapter="espn"
        onOpen={noop}
        onSources={noop}
        onWatch={noop}
      />,
    );
    const football = screen.getByRole('region', { name: 'Football' });
    expect(within(football).getByRole('heading', { name: /^College/ })).toBeInTheDocument();
    expect(within(football).getByRole('heading', { name: /^Pro/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Hockey' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hockey' }));
    expect(screen.queryByRole('region', { name: 'Football' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Hockey' })).toBeInTheDocument();
  });

  it('stars a team without opening the game', async () => {
    const onToggle = vi.fn();
    const user = userEvent.setup();
    render(
      <Home
        games={[game('g1', { status: 'in_progress' })]}
        sources={[]}
        adapter="espn"
        onOpen={noop}
        onSources={noop}
        onWatch={noop}
        onToggleTeam={onToggle}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Favorite Coldwater Tech' }));
    expect(onToggle).toHaveBeenCalledWith({
      id: 'cwt',
      name: 'Coldwater Tech',
      abbr: 'CWT',
      sport: 'college_football',
    });
  });

  it('stars the same team id in one sport and not the other', () => {
    render(
      <Home
        games={[
          game('p', {
            status: 'in_progress',
            sport: 'pro_football',
            away: { id: '2', abbr: 'LKS', name: 'Lakeshire', color: '#123456', rank: null },
            home: { id: '9', abbr: 'GBU', name: 'Granite Bluff', color: '#654321', rank: null },
          }),
          game('h', {
            status: 'in_progress',
            sport: 'hockey',
            away: { id: '2', abbr: 'HPT', name: 'Harbor Point', color: '#123456', rank: null },
            home: { id: '4', abbr: 'SMU', name: 'Saltmarsh', color: '#654321', rank: null },
          }),
        ]}
        sources={[]}
        adapter="espn"
        favorites={[{ id: '2', name: 'Lakeshire', abbr: 'LKS', sport: 'pro_football' }]}
        onOpen={noop}
        onSources={noop}
        onWatch={noop}
      />,
    );
    expect(screen.getByRole('button', { name: 'Unfavorite Lakeshire' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Favorite Harbor Point' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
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

  it('offers a Baseball filter, stars baseball teams and marks doubleheaders', async () => {
    const onToggle = vi.fn();
    const user = userEvent.setup();
    render(
      <Home
        games={[
          game('c', { status: 'in_progress' }),
          baseballGame('b1', {}, { doubleheaderGame: 1 }),
          baseballGame('b2', { status: 'scheduled', clockLabel: '7:05 PM' }, { doubleheaderGame: 2 }),
        ]}
        sources={[]}
        adapter="espn"
        onOpen={noop}
        onSources={noop}
        onWatch={noop}
        onToggleTeam={onToggle}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Baseball' }));
    expect(screen.queryByRole('region', { name: 'Football' })).toBeNull();
    const baseball = screen.getByRole('region', { name: 'Baseball' });
    expect(within(baseball).getByRole('heading', { name: /^Pro/ })).toBeInTheDocument();
    expect(within(baseball).getByText('Game 1')).toBeInTheDocument();
    expect(within(baseball).getByText(/ERU at LKS · Game 2/)).toBeInTheDocument();
    await user.click(within(baseball).getByRole('button', { name: 'Favorite Ember Ridge' }));
    expect(onToggle).toHaveBeenCalledWith({ id: 'eru', name: 'Ember Ridge', abbr: 'ERU', sport: 'baseball' });
  });

  it('shows delayed games as paused and postponed games without an open button', () => {
    render(
      <Home
        games={[
          baseballGame('wet', { status: 'delayed', clockLabel: 'DELAY', situationLabel: '' }),
          baseballGame('ppd', {
            status: 'postponed',
            clockLabel: 'PPD',
            situationLabel: '',
            away: { id: 'g', abbr: 'GBU', name: 'Granite Bluff', color: '#123456', rank: null },
            home: { id: 'm', abbr: 'MVU', name: 'Marrow Valley', color: '#654321', rank: null },
          }),
        ]}
        sources={[]}
        adapter="espn"
        onOpen={noop}
        onSources={noop}
        onWatch={noop}
      />,
    );
    expect(screen.getByText('Delayed')).toHaveClass('is-paused');
    expect(screen.getByText('Postponed · not played today')).toBeInTheDocument();
    expect(screen.getByText('Postponed')).toHaveClass('is-final');
  });
});
