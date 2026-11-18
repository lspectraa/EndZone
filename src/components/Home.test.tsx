import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { kickoffLabel } from '../lib/format';
import { baseballGame, game } from '../test/fixtures';
import { Home } from './Home';

const noop = () => undefined;

describe('Home', () => {
  it('shows a finished game from this slate and its score', () => {
    render(
      <Home
        games={[
          game('g1', {
            status: 'final',
            clockLabel: 'FINAL',
            awayScore: 17,
            homeScore: 24,
            away: {
              id: 'cwt',
              abbr: 'CWT',
              name: 'Coldwater Tech',
              color: '#123456',
              rank: null,
              logo: 'https://cdn.example.org/cwt.png',
            },
          }),
          game('old', {
            status: 'final',
            startsAt: new Date(2020, 0, 1).getTime(),
            clockLabel: 'FINAL',
          }),
        ]}
        adapter="espn"
        onPlay={noop}
        onWatch={noop}
      />,
    );
    expect(screen.getByText('Final score')).toBeInTheDocument();
    expect(screen.getByText('17')).toBeInTheDocument();
    expect(screen.getByText('24')).toBeInTheDocument();
    expect(document.querySelector('.hm-mark img')).toHaveAttribute(
      'src',
      'https://cdn.example.org/cwt.png',
    );
    expect(screen.queryByRole('button', { name: /Watch/ })).toBeNull();
    expect(screen.getByText(/None live/)).toHaveTextContent('1 final');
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
        adapter="espn"
        onPlay={noop}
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
        adapter="espn"
        onPlay={noop}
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
        adapter="espn"
        favorites={[{ id: '2', name: 'Lakeshire', abbr: 'LKS', sport: 'pro_football' }]}
        onPlay={noop}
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

  it('shows streams already on the multiview and does not look one up before Watch', () => {
    render(
      <Home
        games={[
          game('g1', {
            status: 'in_progress',
            away: { id: 'a', abbr: 'CWT', name: 'Coldwater Tech', color: '#123456', rank: null },
            home: { id: 'b', abbr: 'IWS', name: 'Ironwood State', color: '#654321', rank: null },
          }),
        ]}
        open={[
          {
            index: 1,
            gameId: 'g1',
            sourceId: 'src-2',
            label: 'Add-on channel · Coldwater Tech at Ironwood State · mirror',
          },
        ]}
        adapter="espn"
        onPlay={noop}
        onWatch={noop}
      />,
    );
    const now = screen.getByRole('region', { name: 'On the multiview' });
    expect(within(now).getByRole('button', { name: /Coldwater Tech at Ironwood State/ })).toBeInTheDocument();
    expect(within(now).getByText(/mirror/)).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'Watching Coldwater Tech at Ironwood State' }).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Watch Coldwater Tech at Ironwood State' })).toBeNull();
  });

  it('recommends a close game ahead of the rest of the board', () => {
    render(
      <Home
        games={[
          game('blow', {
            status: 'in_progress',
            awayScore: 45,
            homeScore: 3,
            redZone: false,
            homeWp: 0.97,
            away: { id: 'g', abbr: 'GBU', name: 'Granite Bluff', color: '#123456', rank: null },
            home: { id: 'm', abbr: 'MVU', name: 'Marrow Valley', color: '#654321', rank: null },
          }),
          game('tied', {
            status: 'in_progress',
            awayScore: 14,
            homeScore: 14,
            away: { id: 'c', abbr: 'CWT', name: 'Coldwater Tech', color: '#123456', rank: 4 },
            home: { id: 'i', abbr: 'IWS', name: 'Ironwood State', color: '#654321', rank: null },
          }),
        ]}
        adapter="espn"
        onPlay={noop}
        onWatch={noop}
      />,
    );
    const rec = screen.getByRole('region', { name: 'Recommended' });
    expect(within(rec).getByText(/Tied/)).toBeInTheDocument();
    expect(within(rec).getByText(/No\. 4/)).toBeInTheDocument();
    expect(within(rec).queryByText(/Granite Bluff/)).toBeNull();
  });

  it('sends the selected games to the multiview', async () => {
    const onPlay = vi.fn();
    const user = userEvent.setup();
    render(
      <Home
        games={[
          game('g1', { status: 'in_progress' }),
          game('g2', {
            status: 'in_progress',
            away: { id: 'g', abbr: 'GBU', name: 'Granite Bluff', color: '#123456', rank: null },
            home: { id: 'm', abbr: 'MVU', name: 'Marrow Valley', color: '#654321', rank: null },
          }),
        ]}
        adapter="espn"
        onPlay={onPlay}
        onWatch={noop}
      />,
    );
    await user.click(screen.getByRole('checkbox', { name: 'Select Coldwater Tech at Ironwood State' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Granite Bluff at Marrow Valley' }));
    await user.click(screen.getByRole('button', { name: 'Add to multiview' }));
    expect(onPlay).toHaveBeenCalledTimes(1);
    const sent = onPlay.mock.calls[0]?.[0] as { id: string }[];
    expect(sent.map((g) => g.id)).toEqual(['g1', 'g2']);
  });

  it('lists a favorited team and the game they are in', async () => {
    const onPlay = vi.fn();
    const user = userEvent.setup();
    render(
      <Home
        games={[game('g1', { status: 'in_progress' })]}
        adapter="espn"
        favorites={[{ id: 'cwt', name: 'Coldwater Tech', abbr: 'CWT', sport: 'college_football' }]}
        onPlay={onPlay}
        onWatch={noop}
      />,
    );
    const yours = screen.getByRole('region', { name: 'Your teams' });
    expect(within(yours).getByText(/Coldwater Tech/)).toBeInTheDocument();
    await user.click(within(yours).getByRole('button', { name: 'Watch CWT at IWS' }));
    expect(onPlay).toHaveBeenCalledWith([expect.objectContaining({ id: 'g1' })]);
  });

  it('offers a Baseball filter, stars baseball teams and marks doubleheaders', async () => {
    const onToggle = vi.fn();
    const user = userEvent.setup();
    const second = Date.now() + 5 * 60 * 60 * 1000;
    render(
      <Home
        games={[
          game('c', { status: 'in_progress' }),
          baseballGame('b1', {}, { doubleheaderGame: 1 }),
          baseballGame(
            'b2',
            { status: 'scheduled', clockLabel: 'PRE', startsAt: second, awayScore: 0, homeScore: 0 },
            { doubleheaderGame: 2 },
          ),
        ]}
        adapter="espn"
        onPlay={noop}
        onWatch={noop}
        onToggleTeam={onToggle}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Baseball' }));
    expect(screen.queryByRole('region', { name: 'Football' })).toBeNull();
    const baseball = screen.getByRole('region', { name: 'Baseball' });
    expect(within(baseball).getByRole('heading', { name: /^Pro/ })).toBeInTheDocument();
    expect(within(baseball).getByText('Game 1')).toBeInTheDocument();
    expect(within(baseball).getByText(/Game 2/)).toBeInTheDocument();
    expect(within(baseball).getByText(kickoffLabel(second))).toBeInTheDocument();
    expect(within(baseball).getAllByRole('listitem')).toHaveLength(2);
    await user.click(within(baseball).getAllByRole('button', { name: 'Favorite Ember Ridge' })[0]!);
    expect(onToggle).toHaveBeenCalledWith({ id: 'eru', name: 'Ember Ridge', abbr: 'ERU', sport: 'baseball' });
  });

  it('lists an upcoming game with its start in local time', () => {
    const startsAt = Date.now() + 3 * 60 * 60 * 1000;
    render(
      <Home
        games={[
          game('later', {
            status: 'scheduled',
            clockLabel: 'PRE',
            startsAt,
            awayScore: 0,
            homeScore: 0,
            situationLabel: '',
          }),
        ]}
        adapter="espn"
        favorites={[{ id: 'cwt', name: 'Coldwater Tech', abbr: 'CWT', sport: 'college_football' }]}
        onPlay={noop}
        onWatch={noop}
      />,
    );
    const when = kickoffLabel(startsAt);
    const cards = screen.getAllByRole('listitem').filter((el) => el.classList.contains('home-card'));
    expect(cards).toHaveLength(1);
    const card = cards[0]!;
    expect(card).toHaveClass('home-card', 'is-soon');
    expect(within(card).getByText('Upcoming')).toBeInTheDocument();
    expect(within(card).getByText('Coldwater Tech')).toBeInTheDocument();
    expect(within(card).getByText('Ironwood State')).toBeInTheDocument();
    expect(within(card).getByText(when)).toBeInTheDocument();
    expect(within(card).getByText(`Starts ${when}`)).toBeInTheDocument();
    expect(screen.getByText(/None live/)).toHaveTextContent('1 upcoming');
    expect(screen.queryByRole('button', { name: /Watch Coldwater Tech/ })).toBeNull();
    const yours = screen.getByRole('region', { name: 'Your teams' });
    expect(within(yours).getByText(`Starts ${when}`)).toBeInTheDocument();
    expect(within(yours).queryByRole('button', { name: /Watch/ })).toBeNull();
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
        adapter="espn"
        onPlay={noop}
        onWatch={noop}
      />,
    );
    expect(screen.getByText('Delayed')).toHaveClass('is-paused');
    expect(screen.queryByText('Postponed')).toBeNull();
  });

  it('shows Finding a stream on the one game being looked up', () => {
    render(
      <Home
        games={[
          game('g1'),
          game('g2', {
            away: { id: 'e', abbr: 'ERU', name: 'Ember Ridge', color: '#123456', rank: null },
            home: { id: 'l', abbr: 'LSH', name: 'Lakeshire', color: '#654321', rank: null },
          }),
        ]}
        adapter="espn"
        pendingId="g2"
        onPlay={noop}
        onWatch={noop}
      />,
    );
    const watching = screen.getAllByRole('button', { name: 'Watch Coldwater Tech at Ironwood State' });
    expect(watching.length).toBeGreaterThan(0);
    for (const button of watching) expect(button).toBeEnabled();
    const finding = screen.getAllByRole('button', { name: 'Finding a stream for Ember Ridge at Lakeshire' });
    expect(finding.length).toBeGreaterThan(0);
    for (const button of finding) expect(button).toBeDisabled();
  });
});
