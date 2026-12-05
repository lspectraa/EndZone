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
              logo: `ezlogo://localhost/${'c0ffee00'.repeat(4)}`,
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
    // Feed logos arrive as local cache URLs and are shown by default; a remote URL never is.
    expect(document.querySelector('.hm-mark img')).toHaveAttribute(
      'src',
      `ezlogo://localhost/${'c0ffee00'.repeat(4)}`,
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
    expect(football.querySelector('[data-sport="football"]')).toBeTruthy();
    const hockey = screen.getByRole('region', { name: 'Hockey' });
    expect(hockey.querySelector('[data-sport="hockey"]')).toBeTruthy();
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
    // The top recommendation leads in the featured-game hero; Picks lists the rest.
    const hero = screen.getByRole('article', { name: 'Top pick: Coldwater Tech at Ironwood State' });
    expect(within(hero).getByText(/Tied/)).toBeInTheDocument();
    expect(within(hero).getByText(/No\. 4/)).toBeInTheDocument();
    expect(within(hero).queryByText(/Granite Bluff/)).toBeNull();
    expect(screen.queryByRole('region', { name: 'Recommended' })).toBeNull();
  });

  it('keeps the hero exclusive of Picks and shows the next-best games there', () => {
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
          game('close', {
            status: 'in_progress',
            awayScore: 20,
            homeScore: 17,
            redZone: false,
            away: { id: 'e', abbr: 'ER', name: 'Ember Ridge', color: '#123456', rank: null },
            home: { id: 'l', abbr: 'LKS', name: 'Lakeshire', color: '#654321', rank: null },
          }),
        ]}
        adapter="espn"
        onPlay={noop}
        onWatch={noop}
      />,
    );
    const rec = screen.getByRole('region', { name: 'Recommended' });
    expect(within(rec).getAllByText('ER').length).toBeGreaterThan(0);
    expect(within(rec).queryAllByText('CWT')).toHaveLength(0);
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
    const hero = screen.getByRole('article', { name: /Coldwater Tech at Ironwood State/ });
    const picks = screen.getByRole('region', { name: 'Recommended' });
    await user.click(within(hero).getByRole('checkbox', { name: 'Select Coldwater Tech at Ironwood State' }));
    await user.click(within(picks).getByRole('checkbox', { name: 'Select Granite Bluff at Marrow Valley' }));
    expect(screen.getByRole('region', { name: 'Selected games' })).toHaveTextContent('2 selected');
    await user.click(screen.getByRole('button', { name: 'Add to multiview' }));
    expect(onPlay).toHaveBeenCalledTimes(1);
    const sent = onPlay.mock.calls[0]?.[0] as { id: string }[];
    expect(sent.map((g) => g.id)).toEqual(['g1', 'g2']);
  });

  it('lists games that are on ahead of upcoming ones', () => {
    render(
      <Home
        games={[
          game('later', {
            status: 'scheduled',
            clockLabel: 'PRE',
            startsAt: Date.now() + 3 * 60 * 60 * 1000,
            awayScore: 0,
            homeScore: 0,
            situationLabel: '',
          }),
          game('bb', {
            status: 'in_progress',
            sport: 'basketball',
            away: { id: 'e', abbr: 'ER', name: 'Ember Ridge', color: '#123456', rank: null },
            home: { id: 'l', abbr: 'LKS', name: 'Lakeshire', color: '#654321', rank: null },
          }),
        ]}
        adapter="espn"
        onPlay={noop}
        onWatch={noop}
      />,
    );
    const live = screen.getByRole('heading', { name: 'Pro basketball' });
    const college = screen.getByRole('heading', { name: 'College football' });
    expect(live.closest('.lgh')?.querySelector('[data-sport="basketball"]')).toBeTruthy();
    expect(college.closest('.lgh')?.querySelector('[data-sport="football"]')).toBeTruthy();
    expect(live.compareDocumentPosition(college) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      screen.getAllByRole('checkbox', { name: 'Select Ember Ridge at Lakeshire' }).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole('checkbox', { name: /Coldwater Tech/ })).toBeNull();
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
    expect(baseball.querySelector('[data-sport="baseball"]')).toBeTruthy();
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

  describe('spoiler-free (audit E7)', () => {
    const board = () => [
      game('tied', {
        status: 'in_progress',
        awayScore: 14,
        homeScore: 14,
        homeWp: 0.5,
        away: { id: 'c', abbr: 'CWT', name: 'Coldwater Tech', color: '#123456', rank: null },
        home: { id: 'i', abbr: 'IWS', name: 'Ironwood State', color: '#654321', rank: null },
      }),
      game('close', {
        status: 'in_progress',
        awayScore: 23,
        homeScore: 20,
        homeWp: 0.48,
        redZone: false,
        away: { id: 'e', abbr: 'ER', name: 'Ember Ridge', color: '#123456', rank: null },
        home: { id: 'l', abbr: 'LKS', name: 'Lakeshire', color: '#654321', rank: null },
      }),
    ];

    it('shows no score, margin or win probability anywhere on Home', () => {
      const { container } = render(
        <Home
          games={board()}
          open={[{ index: 0, gameId: 'close', sourceId: 's1', label: 'Antenna tuner', featured: true }]}
          favorites={[{ id: 'e', abbr: 'ER', name: 'Ember Ridge', sport: '' }]}
          adapter="espn"
          spoilerFree
          onPlay={noop}
          onWatch={noop}
        />,
      );
      const text = container.textContent ?? '';
      for (const n of ['14', '23', '20']) expect(text).not.toMatch(new RegExp(`(^|\\D)${n}(\\D|$)`));
      expect(text).not.toMatch(/Tied|One score|Toss-up/);
      expect(screen.queryByRole('img', { name: /Win probability/ })).toBeNull();
      for (const el of container.querySelectorAll('[data-spoiler="score"]'))
        expect(el).toHaveTextContent('–');
    });

    it('shows the scores again when spoiler-free is off', () => {
      render(<Home games={board()} adapter="espn" onPlay={noop} onWatch={noop} />);
      expect(screen.getAllByText('23').length).toBeGreaterThan(0);
      expect(screen.getByRole('img', { name: /Win probability/ })).toBeInTheDocument();
    });
  });

  describe('Floodlight title and hero', () => {
    it('rolls the ON NOW title in on the first render only', () => {
      const onTitlePlayed = vi.fn();
      const { unmount } = render(
        <Home
          games={[game('g')]}
          adapter="espn"
          animateTitle
          onTitlePlayed={onTitlePlayed}
          onPlay={noop}
          onWatch={noop}
        />,
      );
      expect(screen.getByRole('heading', { level: 1, name: 'On now' })).toBeInTheDocument();
      expect(screen.getAllByTestId('eh')[0]).toHaveClass('go');
      expect(onTitlePlayed).toHaveBeenCalledTimes(1);
      unmount();
      render(<Home games={[game('g')]} adapter="espn" animateTitle={false} onPlay={noop} onWatch={noop} />);
      expect(screen.getAllByTestId('eh')[0]).not.toHaveClass('go');
    });

    it('recommends a sports channel when nothing is in play', async () => {
      const user = userEvent.setup();
      const onWatchChannel = vi.fn();
      render(
        <Home
          games={[]}
          channels={[
            {
              id: 'ln:1',
              type: 'channel',
              name: 'Lakeshore Sports',
              description: '',
              manifestUrl: 'https://addons.example.net/events/manifest.json',
            },
            {
              id: 'ln:2',
              type: 'channel',
              name: 'Harbor Network',
              description: '',
              manifestUrl: 'https://addons.example.net/events/manifest.json',
            },
            {
              id: 'ln:3',
              type: 'channel',
              name: 'Granite Bluff TV',
              description: '',
              manifestUrl: 'https://addons.example.net/events/manifest.json',
            },
            {
              id: 'ln:4',
              type: 'channel',
              name: 'Marrow Feed',
              description: '',
              manifestUrl: 'https://addons.example.net/events/manifest.json',
            },
          ]}
          adapter="espn"
          onPlay={noop}
          onWatch={noop}
          onWatchChannel={onWatchChannel}
        />,
      );
      expect(screen.getByText(/Every sports channel/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Watch Harbor Network' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Watch Granite Bluff TV' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Watch Marrow Feed' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Watch Lakeshore Sports' }));
      expect(onWatchChannel).toHaveBeenCalledTimes(1);
    });

    it('keeps the channels section up while a game is on', () => {
      render(
        <Home
          games={[game('g')]}
          channels={[
            {
              id: 'ln:1',
              type: 'channel',
              name: 'Lakeshore Sports',
              description: '',
              manifestUrl: 'https://addons.example.net/events/manifest.json',
            },
          ]}
          adapter="espn"
          onPlay={noop}
          onWatch={noop}
        />,
      );
      const section = document.getElementById('home-ch-t')?.closest('section');
      expect(section).toBeTruthy();
      expect(within(section as HTMLElement).getByRole('button', { name: 'Watch Lakeshore Sports' })).toBeInTheDocument();
      expect(section).not.toHaveTextContent('No game is on');
    });

    it('keeps the channels section up when nothing is listed yet', () => {
      render(<Home games={[]} channels={[]} adapter="espn" onPlay={noop} onWatch={noop} />);
      expect(document.getElementById('home-ch-t')).toBeInTheDocument();
      expect(screen.getByText(/Save an add-on in Sources/)).toBeInTheDocument();
    });

    it('shows a cached network logo and falls back when the address is remote', () => {
      const logo = `ezlogo://localhost/${'ab'.repeat(16)}`;
      render(
        <Home
          games={[]}
          channels={[
            {
              id: 'ln:1',
              type: 'channel',
              name: 'Lakeshore Sports',
              description: '',
              manifestUrl: 'https://addons.example.net/events/manifest.json',
              logo,
            },
            {
              id: 'ln:2',
              type: 'channel',
              name: 'Harbor Network',
              description: '',
              manifestUrl: 'https://addons.example.net/events/manifest.json',
              logo: 'https://cdn.example/marks/harbor.png',
            },
          ]}
          adapter="espn"
          onPlay={noop}
          onWatch={noop}
        />,
      );
      const lake = screen.getByRole('button', { name: 'Watch Lakeshore Sports' }).closest('li');
      expect(lake?.querySelector('img')).toHaveAttribute('src', logo);
      const harbor = screen.getByRole('button', { name: 'Watch Harbor Network' }).closest('li');
      expect(harbor?.querySelector('img')).toBeNull();
      expect(harbor?.querySelector('[data-mark="monogram"]')).toBeTruthy();
    });

    it('leads with the program tile and colours the split from the data', () => {
      const onWatch = vi.fn();
      render(
        <Home
          games={[
            game('a'),
            game('b', { away: { id: 'e', abbr: 'ER', name: 'Ember Ridge', color: '#aa3322', rank: 2 } }),
          ]}
          open={[{ index: 2, gameId: 'b', sourceId: 's2', label: 'HLS stream', featured: true }]}
          adapter="espn"
          onPlay={noop}
          onWatch={onWatch}
        />,
      );
      const hero = screen.getByRole('article', { name: 'On program: Ember Ridge at Ironwood State' });
      expect(hero.style.getPropertyValue('--a')).toBe('#aa3322');
      expect(hero.style.getPropertyValue('--h')).toBe('#c9473f');
      expect(within(hero).getByText('On program · tile 3')).toBeInTheDocument();
      within(hero)
        .getByRole('button', { name: /Watching · tile 3/ })
        .click();
      expect(onWatch).toHaveBeenCalled();
    });
  });
});
