import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, vi } from 'vitest';
import { dayLabel, kickoffLabel } from '../lib/format';
import { GAME_LIST_CAP, LIVE_SECTION_ORDER } from '../lib/liveConfig';
import { baseballGame, breakdown, daySummary, game, moment } from '../test/fixtures';
import { stubObserver } from '../test/observer';
import type { GameView, LinearChannel, NewsCard } from '../types';
import { Home } from './Home';

const noop = () => undefined;

function headline(id: string, text: string): NewsCard {
  return {
    id,
    source: 'ESPN',
    builtin: true,
    headline: text,
    at: 1_000,
    image: null,
    sport: 'college_football',
    teams: [],
    gameId: null,
    yourTeam: false,
    onTile: null,
    alsoIn: 0,
  };
}

describe('Home', () => {
  beforeEach(() => {
    localStorage.removeItem('endzone.live.collapsed');
    localStorage.removeItem('endzone.live.view');
    localStorage.removeItem('endzone.channels.pinned');
  });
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
        onPlay={noop}
        onWatch={noop}
      />,
    );
    expect(screen.getByText('Final · highlights in News')).toBeInTheDocument();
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

  it('story lane shows 3 rows and All news', async () => {
    const onAll = vi.fn();
    const user = userEvent.setup();
    render(
      <Home
        games={[game('g1', { status: 'in_progress' })]}
        news={['One', 'Two', 'Three', 'Four', 'Five'].map((text, i) => headline(`n${i}`, text))}
        newsAt={60_000}
        onPlay={noop}
        onWatch={noop}
        onOpenNews={vi.fn()}
        onAllNews={onAll}
      />,
    );
    const lane = screen.getByRole('region', { name: 'Headlines' });
    expect(within(lane).getAllByRole('button', { name: /Opens summary/ })).toHaveLength(3);
    expect(within(lane).queryByText('Four')).toBeNull();
    await user.click(within(lane).getByRole('button', { name: 'All news' }));
    expect(onAll).toHaveBeenCalled();
  });

  it('nothing in play shows headline grid', () => {
    render(
      <Home
        games={[]}
        news={Array.from({ length: 8 }, (_, i) => headline(`n${i}`, `Headline ${i}`))}
        newsAt={0}
        onPlay={noop}
        onWatch={noop}
        onOpenNews={vi.fn()}
        onAllNews={vi.fn()}
      />,
    );
    expect(screen.queryByText(/Nothing is in play right now/)).toBeNull();
    const grid = screen.getByRole('region', { name: 'Headlines' });
    expect(grid).toHaveClass('hl-grid');
    expect(within(grid).getAllByRole('button', { name: /Opens summary/ })).toHaveLength(6);
    expect(within(grid).getByRole('button', { name: 'All news' })).toBeInTheDocument();
  });

  it('headlines off hides the lane', () => {
    render(
      <Home
        games={[game('g1', { status: 'in_progress' })]}
        news={[headline('n1', 'One')]}
        newsOnLive={false}
        onPlay={noop}
        onWatch={noop}
      />,
    );
    expect(screen.queryByRole('region', { name: 'Headlines' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'All news' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'The story right now' })).toBeNull();
  });

  it('filters every section by sport tab', async () => {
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
        onPlay={noop}
        onWatch={noop}
      />,
    );
    const sport = screen.getByRole('group', { name: 'Sport' });
    expect(within(sport).getByRole('button', { name: /^NCAA Football, / })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await user.click(within(sport).getByRole('button', { name: 'NHL, 1 game, 1 live' }));
    const games = screen.getByRole('region', { name: 'All games' });
    expect(within(games).getByText('Ember Ridge')).toBeInTheDocument();
    expect(within(games).queryByText('Granite Bluff')).toBeNull();
    expect(within(games).queryByText('Coldwater Tech')).toBeNull();
  });

  it('stars a team without opening the game', async () => {
    const onToggle = vi.fn();
    const user = userEvent.setup();
    render(
      <Home
        games={[game('g1', { status: 'in_progress' })]}
        onPlay={noop}
        onWatch={noop}
        onToggleTeam={onToggle}
      />,
    );
    const games = screen.getByRole('region', { name: 'All games' });
    await user.click(within(games).getByRole('button', { name: 'Favorite Coldwater Tech' }));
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
        favorites={[{ id: '2', name: 'Lakeshire', abbr: 'LKS', sport: 'pro_football' }]}
        onPlay={noop}
        onWatch={noop}
      />,
    );
    const lakes = screen.getAllByRole('button', { name: 'Unfavorite Lakeshire' });
    expect(lakes.length).toBeGreaterThan(0);
    for (const star of lakes) expect(star).toHaveAttribute('aria-pressed', 'true');
    const games = screen.getByRole('region', { name: 'All games' });
    expect(within(games).getByRole('button', { name: 'Favorite Harbor Point' })).toHaveAttribute(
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
        onPlay={noop}
        onWatch={noop}
      />,
    );
    // The top game leads in the featured-game hero.
    const hero = screen.getByRole('article', { name: 'Top pick: Coldwater Tech at Ironwood State' });
    expect(hero.querySelector('.bb-match sup')).toHaveTextContent('4');
    expect(hero.querySelector('.bb-score .score.a')).toHaveTextContent('14');
    expect(hero.querySelector('.bb-score .score.h')).toHaveTextContent('14');
    expect(within(hero).queryByText(/Granite Bluff/)).toBeNull();
  });

  // `topRank` is the core's top-game order (ez-019).
  describe('the top-game order', () => {
    const names = (abbr: string, away: string, home: string) => ({
      away: { id: abbr, abbr, name: away, color: '#123456', rank: null },
      home: { id: `${abbr}-h`, abbr: `${abbr}H`, name: home, color: '#654321', rank: null },
      redZone: false,
    });
    const slate = [
      game('tied', { ...names('CWT', 'Coldwater Tech', 'Ironwood State'), awayScore: 14, homeScore: 14 }),
      game('close', { ...names('ER', 'Ember Ridge', 'Lakeshire'), awayScore: 20, homeScore: 17 }),
      game('rout', { ...names('GBU', 'Granite Bluff', 'Marrow Valley'), awayScore: 45, homeScore: 3 }),
    ];
    const ranked = (places: number[]) => slate.map((g, i) => ({ ...g, topRank: places[i] }));

    it('leads with the first game, even a rout', () => {
      render(<Home games={ranked([3, 2, 1])} onPlay={noop} onWatch={noop} />);
      expect(screen.getByRole('article', { name: 'Top pick: Granite Bluff at Marrow Valley' })).toBeVisible();
    });

    it('keeps the program tile in front of the order', () => {
      render(
        <Home
          games={ranked([1, 2, 3])}
          open={[{ index: 0, gameId: 'close', sourceId: 's1', label: 'HLS stream', featured: true }]}
          onPlay={noop}
          onWatch={noop}
        />,
      );
      expect(screen.getByRole('article', { name: 'On program: Ember Ridge at Lakeshire' })).toBeVisible();
    });

    it('leads with the best-placed game while every game is in a break', () => {
      const paused = ranked([3, 1, 2]).map((g) => ({ ...g, status: 'halftime' as const }));
      render(<Home games={paused} onPlay={noop} onWatch={noop} />);
      expect(screen.getByRole('article', { name: 'Top pick: Ember Ridge at Lakeshire' })).toBeVisible();
    });
  });

  it('has no Worth a look section or jump link, and Headlines keeps its place (ez-029)', () => {
    // An older version may have saved the section as collapsed.
    localStorage.setItem('endzone.live.collapsed', JSON.stringify({ worth: true }));
    render(
      <Home
        games={[
          game('tied', { status: 'in_progress', awayScore: 14, homeScore: 14 }),
          game('close', { status: 'in_progress', awayScore: 20, homeScore: 17, redZone: false }),
        ]}
        open={[{ index: 0, gameId: 'tied', sourceId: 's1', label: 'HLS stream', featured: true }]}
        news={[headline('n1', 'One headline')]}
        onPlay={noop}
        onWatch={noop}
      />,
    );
    expect(screen.queryByText(/Worth a look/)).toBeNull();
    expect(document.getElementById('sec-worth')).toBeNull();
    const order = ['Your teams', 'Recommended today', 'Headlines', 'On the multiview', 'All games'].map(
      (name) => screen.getByRole('region', { name }),
    );
    order.slice(1).forEach((section, i) => {
      expect(order[i]!.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
    const heads = screen.getByRole('region', { name: 'Headlines' });
    expect(within(heads).queryByText('New')).toBeNull();
    expect(within(heads).getByRole('button', { name: 'Catch me up' })).toBeInTheDocument();
  });

  it('Catch me up opens the day’s moments, and What you missed has the newest of them (ez-056)', async () => {
    const user = userEvent.setup();
    const onMoments = vi.fn();
    const games = [game('g1')];
    const momentActions = {
      games,
      isOpen: () => false,
      isFinding: () => false,
      show: vi.fn(),
      openPlays: vi.fn(),
    };
    const live = (moments = [1, 2, 3, 4, 5, 6].map((id) => moment(id))) => (
      <Home
        games={games}
        news={[headline('n1', 'One headline')]}
        onPlay={noop}
        onWatch={noop}
        moments={moments}
        momentActions={momentActions}
        onMoments={onMoments}
      />
    );
    const { unmount } = render(live());
    const heads = screen.getByRole('region', { name: 'Headlines' });
    await user.click(within(heads).getByRole('button', { name: 'Catch me up' }));
    expect(onMoments).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();

    // The section starts closed. Opening it is remembered.
    const missed = () => screen.getByRole('region', { name: 'What you missed' });
    expect(missed()).toHaveTextContent('6 moments');
    expect(within(missed()).queryByRole('listitem')).toBeNull();
    await user.click(within(missed()).getByRole('button', { name: /What you missed/ }));
    expect(within(missed()).getAllByRole('listitem')).toHaveLength(5);
    await user.click(within(missed()).getByRole('button', { name: /All moments/ }));
    expect(onMoments).toHaveBeenCalledTimes(2);
    unmount();
    const again = render(live());
    expect(within(missed()).getAllByRole('listitem')).toHaveLength(5);
    // It is after the clips and before All games.
    const all = screen.getByRole('region', { name: 'All games' });
    expect(missed().compareDocumentPosition(all) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    again.rerender(live([]));
    expect(screen.queryByRole('region', { name: 'What you missed' })).toBeNull();
  });

  it('has the day’s summary first once the last game is over (ez-065)', async () => {
    const user = userEvent.setup();
    const onMoments = vi.fn();
    const live = (over = {}) => (
      <Home
        games={[game('g1', { status: 'final', clockLabel: 'FINAL' })]}
        onPlay={noop}
        onWatch={noop}
        onMoments={onMoments}
        {...over}
      />
    );
    const { rerender } = render(live());
    expect(screen.queryByRole('region', { name: 'Day summary' })).toBeNull();
    rerender(live({ daySummary: daySummary() }));
    const section = screen.getByRole('region', { name: 'Day summary' });
    expect(section).toHaveTextContent('12 finals');
    expect(within(section).getByRole('region', { name: 'Biggest swings' })).toBeVisible();
    const teams = screen.getByRole('region', { name: 'Your teams' });
    expect(section.compareDocumentPosition(teams) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(within(section).getByRole('button', { name: /All moments/ }));
    expect(onMoments).toHaveBeenCalledTimes(1);
    await user.click(within(section).getByRole('button', { name: 'Collapse Day summary' }));
    expect(within(section).queryByRole('listitem')).toBeNull();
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
        onPlay={onPlay}
        onWatch={noop}
      />,
    );
    const hero = screen.getByRole('article', { name: /Coldwater Tech at Ironwood State/ });
    const all = screen.getByRole('region', { name: 'All games' });
    await user.click(within(hero).getByRole('checkbox', { name: 'Select Coldwater Tech at Ironwood State' }));
    await user.click(within(all).getByRole('checkbox', { name: 'Select Granite Bluff at Marrow Valley' }));
    const bar = screen.getByRole('region', { name: 'Selected games' });
    expect(bar).toHaveTextContent('2 selected');
    expect(bar).not.toHaveTextContent('Selected games go to the multiview');
    await user.click(screen.getByRole('button', { name: 'Add to multiview' }));
    expect(onPlay).toHaveBeenCalledTimes(1);
    const sent = onPlay.mock.calls[0]?.[0] as { id: string }[];
    expect(sent.map((g) => g.id)).toEqual(['g1', 'g2']);
  });

  it('gives the picks bar to the triggers (LT adds, RT clears), never to the D-pad', async () => {
    const user = userEvent.setup();
    render(<Home games={[game('g1')]} onPlay={noop} onWatch={noop} triggers={{ add: 'LT', clear: 'RT' }} />);
    await user.click(screen.getAllByRole('checkbox', { name: /^Select / })[0]!);
    const bar = screen.getByRole('region', { name: 'Selected games' });
    expect(bar).toHaveAttribute('data-pad-skip');
    const add = within(bar).getByRole('button', { name: 'Add to multiview' });
    expect(add).toHaveAttribute('data-pad-trigger', 'volumeDown');
    expect(add).toHaveTextContent('LTAdd to multiview');
    const clear = within(bar).getByRole('button', { name: 'Clear' });
    expect(clear).toHaveAttribute('data-pad-trigger', 'volumeUp');
    expect(clear).toHaveTextContent('RTClear');
  });

  it('shows no trigger glyphs on the picks bar without a controller', async () => {
    const user = userEvent.setup();
    render(<Home games={[game('g1')]} onPlay={noop} onWatch={noop} />);
    await user.click(screen.getAllByRole('checkbox', { name: /^Select / })[0]!);
    expect(screen.getByRole('button', { name: 'Add to multiview' })).toHaveTextContent(/^Add to multiview$/);
  });

  it('lists games that are on ahead of upcoming ones', () => {
    localStorage.setItem('endzone.live.view', JSON.stringify({ group: 'status' }));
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
        onPlay={noop}
        onWatch={noop}
      />,
    );
    const live = screen.getByRole('heading', { name: /Live now/ });
    const later = screen.getByRole('heading', { name: /^Later/ });
    expect(live.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      screen.getAllByRole('checkbox', { name: 'Select Ember Ridge at Lakeshire' }).length,
    ).toBeGreaterThan(0);
    // Not before its start (ez-035).
    expect(screen.getAllByRole('button', { name: /^Open Coldwater Tech/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('checkbox', { name: /Coldwater Tech/ })).toBeNull();
  });

  it('lists a favorited team and the game they are in', async () => {
    const onPlay = vi.fn();
    const user = userEvent.setup();
    render(
      <Home
        games={[game('g1', { status: 'in_progress' })]}
        favorites={[{ id: 'cwt', name: 'Coldwater Tech', abbr: 'CWT', sport: 'college_football' }]}
        onPlay={onPlay}
        onWatch={noop}
      />,
    );
    const yours = screen.getByRole('region', { name: 'Your teams' });
    expect(within(yours).getByText(/Coldwater Tech/)).toBeInTheDocument();
    await user.click(within(yours).getByRole('button', { name: 'Watch Coldwater Tech at Ironwood State' }));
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
        onPlay={noop}
        onWatch={noop}
        onToggleTeam={onToggle}
      />,
    );
    await user.click(
      within(screen.getByRole('group', { name: 'Sport' })).getByRole('button', { name: /^MLB, / }),
    );
    expect(screen.queryByText('Coldwater Tech')).toBeNull();
    const games = screen.getByRole('region', { name: 'All games' });
    expect(within(games).getByText('Game 1')).toBeInTheDocument();
    expect(within(games).getByText(/Game 2/)).toBeInTheDocument();
    expect(within(games).getAllByText(kickoffLabel(second)).length).toBeGreaterThan(0);
    expect(within(games).getAllByRole('listitem')).toHaveLength(2);
    await user.click(within(games).getAllByRole('button', { name: 'Favorite Ember Ridge' })[0]!);
    expect(onToggle).toHaveBeenCalledWith({ id: 'eru', name: 'Ember Ridge', abbr: 'ERU', sport: 'baseball' });
  });

  it('hides the Baseball tab when no baseball game is on today', () => {
    render(<Home games={[game('c')]} onPlay={noop} onWatch={noop} />);
    expect(
      within(screen.getByRole('group', { name: 'Sport' })).queryByRole('button', { name: /^Baseball/ }),
    ).toBeNull();
  });

  it('lists an upcoming game with its start in local time', ({ onTestFinished }) => {
    // Noon in the runner's own zone. The day's lists end at 06:00 local time (`dayEnd`), so on the
    // real clock a game three hours ahead is on another day from 03:00 to 06:00 and near midnight.
    onTestFinished(() => void vi.useRealTimers());
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 2, 12) });
    const startsAt = new Date(2026, 11, 2, 15).getTime();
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
        favorites={[{ id: 'cwt', name: 'Coldwater Tech', abbr: 'CWT', sport: 'college_football' }]}
        onPlay={noop}
        onWatch={noop}
      />,
    );
    const when = kickoffLabel(startsAt);
    const cards = screen.getAllByRole('listitem').filter((el) => el.classList.contains('home-card'));
    // The starred row, Recommended today and the league row each show the game.
    expect(cards).toHaveLength(3);
    const card = cards[0]!;
    expect(card).toHaveClass('home-card', 'is-soon');
    expect(within(card).getAllByText('Tonight').length).toBeGreaterThan(0);
    expect(within(card).queryByText('Kickoff')).toBeNull();
    expect(card.querySelector('.mq-sc')).toBeNull();
    expect(within(card).getByText('Coldwater Tech')).toBeInTheDocument();
    expect(within(card).getByText('Ironwood State')).toBeInTheDocument();
    expect(within(card).getAllByText(when).length).toBeGreaterThan(0);
    expect(screen.getByText(/None live/)).toHaveTextContent('1 upcoming');
    // Not before its start (ez-035).
    expect(within(card).queryByRole('button', { name: /Watch Coldwater Tech/ })).toBeNull();
    expect(within(card).getByRole('button', { name: /^Starts .*Coldwater Tech/ })).toBeDisabled();
    const yours = screen.getByRole('region', { name: 'Your teams' });
    expect(within(yours).getAllByText(when).length).toBeGreaterThan(0);
    expect(within(yours).getByRole('button', { name: /^Starts .*Coldwater Tech/ })).toBeDisabled();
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
        onPlay={noop}
        onWatch={noop}
      />,
    );
    const games = screen.getByRole('region', { name: 'All games' });
    expect(within(games).getByText('Delayed')).toHaveClass('is-paused');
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

  it('shows scores on Home, and the win probability in the hero’s numbers', async () => {
    render(
      <Home
        games={[
          game('close', {
            status: 'in_progress',
            awayScore: 23,
            homeScore: 20,
            homeWp: 0.48,
            redZone: false,
            away: { id: 'e', abbr: 'ER', name: 'Ember Ridge', color: '#123456', rank: null },
            home: { id: 'l', abbr: 'LKS', name: 'Lakeshire', color: '#654321', rank: null },
          }),
        ]}
        onPlay={noop}
        onWatch={noop}
      />,
    );
    expect(screen.getAllByText('23').length).toBeGreaterThan(0);
    expect(screen.queryByRole('img', { name: /Win probability/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Numbers' }));
    expect(screen.getByRole('img', { name: 'Win probability ER 52%, LKS 48%' })).toBeInTheDocument();
  });

  describe('Floodlight title and hero', () => {
    it('has the title at rest, and each section its turn in the entrance (ez-067)', () => {
      const { container } = render(<Home games={[game('g')]} onPlay={noop} onWatch={noop} />);
      expect(screen.getByRole('heading', { level: 1, name: 'Live' })).toBeInTheDocument();
      const turns = [...container.querySelectorAll<HTMLElement>('#stage > [style*="--i"]')].map((el) =>
        Number(el.style.getPropertyValue('--i')),
      );
      // The hero, then the sections in their order. One that is missing leaves its turn empty, so none
      // of the others gets a new one (and comes in again) when it turns up.
      expect(turns.length).toBeGreaterThan(2);
      expect(turns[0]).toBe(0);
      expect(turns).toEqual([...new Set(turns)].sort((a, b) => a - b));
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
          onPlay={noop}
          onWatch={noop}
          onWatchChannel={onWatchChannel}
        />,
      );
      expect(screen.queryByText(/Nothing is in play right now/)).toBeNull();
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
          onPlay={noop}
          onWatch={noop}
        />,
      );
      const section = document.getElementById('home-ch-t')?.closest('section');
      expect(section).toBeTruthy();
      expect(
        within(section as HTMLElement).getByRole('button', { name: 'Watch Lakeshore Sports' }),
      ).toBeInTheDocument();
      expect(section).not.toHaveTextContent('No game is on');
    });

    it('keeps the channels section up when nothing is listed yet, and says how to fill it', () => {
      render(<Home games={[]} channels={[]} onPlay={noop} onWatch={noop} />);
      const section = document.getElementById('home-ch-t')?.closest('section') as HTMLElement;
      expect(section).toBeTruthy();
      // Dec 7 audit, E3: a header with a pointer under it, not a header with nothing.
      expect(
        within(section).getByText('Save an add-on in Settings › Sources. Its channels are listed here.'),
      ).toHaveClass('card-note');
      expect(screen.queryByText(/Nothing is in play right now/)).toBeNull();
    });

    it('first run: every empty section says what to do (Dec7-E3)', () => {
      render(<Home games={[]} channels={[]} onPlay={noop} onWatch={noop} />);
      expect(
        screen.getByText('Nothing is on in the data feed. Open the multiview for streams already up.'),
      ).toHaveClass('empty-note');
      expect(screen.queryByRole('region', { name: 'On the multiview' })).toBeNull();
      expect(screen.getByText('Star a team on a game card to follow it here.')).toHaveClass('card-note');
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

  it('keeps the filter bar sticky and jump links scroll to their section', async () => {
    const user = userEvent.setup();
    const scroll = vi.fn();
    HTMLElement.prototype.scrollIntoView = scroll;
    render(<Home games={[game('g')]} onPlay={noop} onWatch={noop} />);
    expect(screen.getByRole('region', { name: 'Filters for this page' })).toHaveClass('fbar');
    await user.click(screen.getByRole('button', { name: 'All games' }));
    expect(scroll).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
  });

  it('collapses and expands each section and remembers it', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Home games={[game('g')]} onPlay={noop} onWatch={noop} />);
    await user.click(screen.getByRole('button', { name: 'Collapse All games' }));
    expect(document.getElementById('sec-games-body')).toHaveAttribute('hidden');
    unmount();
    render(<Home games={[game('g')]} onPlay={noop} onWatch={noop} />);
    expect(document.getElementById('sec-games-body')).toHaveAttribute('hidden');
    await user.click(screen.getByRole('button', { name: 'Expand All games' }));
    expect(document.getElementById('sec-games-body')).not.toHaveAttribute('hidden');
  });

  it('caps a group at GAME_LIST_CAP and offers Show N more / Show fewer', async () => {
    const user = userEvent.setup();
    const games = Array.from({ length: GAME_LIST_CAP.desktopCards + 2 }, (_, i) =>
      game(`g${i}`, {
        away: { id: `a${i}`, abbr: `A${i}`, name: `Away ${i}`, color: '#123456', rank: null },
        home: { id: `h${i}`, abbr: `H${i}`, name: `Home ${i}`, color: '#654321', rank: null },
      }),
    );
    render(<Home games={games} onPlay={noop} onWatch={noop} />);
    expect(document.querySelectorAll('#sec-games .home-card')).toHaveLength(GAME_LIST_CAP.desktopCards);
    const more = screen.getByRole('button', { name: /Show 2 more · NCAA Football/ });
    expect(more).toHaveClass('fbtn', 'gmore');
    await user.click(more);
    expect(screen.getByRole('button', { name: 'Show fewer' })).toBeInTheDocument();
  });

  it('filters games and channel cards to the same slate', async () => {
    const user = userEvent.setup();
    const lakes = (id: string, over: Partial<GameView> = {}): GameView =>
      game(id, {
        broadcasts: ['Harbor Network'],
        away: { id: 'la', abbr: 'LAK', name: 'Lakeside', color: '#123456', rank: null, conference: 'Lakes' },
        home: { id: 'rd', abbr: 'RDG', name: 'Ridge', color: '#654321', rank: null, conference: 'Lakes' },
        ...over,
      });
    const channels: LinearChannel[] = [
      {
        id: 'h',
        type: 'linear',
        name: 'Harbor Network',
        description: '',
        manifestUrl: 'https://example.invalid/h',
      },
      {
        id: 'o',
        type: 'linear',
        name: 'Other Net',
        description: '',
        manifestUrl: 'https://example.invalid/o',
      },
    ];
    render(
      <Home
        games={[
          lakes('live'),
          lakes('later', {
            status: 'scheduled',
            startsAt: Date.now() + 3600_000,
            awayScore: 0,
            homeScore: 0,
          }),
          game('other', {
            sport: 'hockey',
            broadcasts: ['Other Net'],
            away: { id: 'hk', abbr: 'GLC', name: 'Glacier', color: '#123456', rank: null },
            home: { id: 'fg', abbr: 'FRG', name: 'Forge', color: '#654321', rank: null },
          }),
        ]}
        channels={channels}
        onPlay={noop}
        onWatch={noop}
      />,
    );
    await user.click(
      within(screen.getByRole('group', { name: 'League or conference' })).getByRole('button', {
        name: 'Lakes',
      }),
    );
    const games = screen.getByRole('region', { name: 'All games' });
    expect(within(games).getAllByText('Lakeside').length).toBeGreaterThan(0);
    expect(within(games).queryByText('Glacier')).toBeNull();
    expect(screen.getByRole('button', { name: 'Watch Harbor Network' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Watch Other Net' })).toBeNull();
    await user.click(
      within(screen.getByRole('group', { name: 'Status' })).getByRole('button', { name: /^Live / }),
    );
    expect(within(games).queryByText('Upcoming')).toBeNull();
    expect(screen.getByRole('button', { name: 'Watch Harbor Network' })).toBeInTheDocument();
    const hero = screen.getByRole('article');
    expect(within(hero).getByText('Lakeside')).toBeInTheDocument();
  });

  it('shows the Final empty state in the channel grid', async () => {
    const user = userEvent.setup();
    render(
      <Home
        games={[game('g')]}
        channels={[
          {
            id: 'h',
            type: 'linear',
            name: 'Harbor Network',
            description: '',
            manifestUrl: 'https://example.invalid/h',
          },
        ]}
        onPlay={noop}
        onWatch={noop}
      />,
    );
    await user.click(
      within(screen.getByRole('group', { name: 'Status' })).getByRole('button', { name: /^Final / }),
    );
    expect(screen.getByText('Channels show what is live and next, not finals.')).toHaveClass('card-note');
    expect(screen.queryByRole('button', { name: 'Watch Harbor Network' })).toBeNull();
  });

  it('pins a channel, lists it first, and Pinned only hides the rest', async () => {
    const user = userEvent.setup();
    const channels: LinearChannel[] = [
      {
        id: 'a',
        type: 'linear',
        name: 'Alpha Net',
        description: '',
        manifestUrl: 'https://example.invalid/a',
      },
      {
        id: 'b',
        type: 'linear',
        name: 'Beta Net',
        description: '',
        manifestUrl: 'https://example.invalid/b',
      },
    ];
    render(<Home games={[game('g')]} channels={channels} onPlay={noop} onWatch={noop} />);
    const grid = screen.getByRole('list', { name: /Channels, two rows/ });
    grid.scrollLeft = 40;
    const pin = screen.getByRole('button', { name: 'Pin Beta Net' });
    expect(pin).toHaveClass('fbtn');
    await user.click(pin);
    expect(grid.scrollLeft).toBe(40);
    const names = within(grid)
      .getAllByRole('listitem')
      .map((el) => el.textContent ?? '');
    expect(names[0]).toMatch(/Beta Net/);
    await user.click(screen.getByRole('button', { name: 'Pinned only' }));
    expect(screen.queryByRole('button', { name: 'Watch Alpha Net' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Watch Beta Net' })).toBeInTheDocument();
  });

  it('Watch on a channel card calls onWatchChannel', async () => {
    const user = userEvent.setup();
    const onWatchChannel = vi.fn();
    const channel = {
      id: 'h',
      type: 'linear',
      name: 'Harbor Network',
      description: '',
      manifestUrl: 'https://example.invalid/h',
    };
    render(
      <Home
        games={[game('g')]}
        channels={[channel]}
        onPlay={noop}
        onWatch={noop}
        onWatchChannel={onWatchChannel}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Watch Harbor Network' }));
    expect(onWatchChannel).toHaveBeenCalledWith(channel);
  });

  it('opens the game sheet from a row and from a channel Next row', async () => {
    const user = userEvent.setup();
    const later = game('later', {
      status: 'scheduled',
      startsAt: Date.now() + 3600_000,
      broadcasts: ['Harbor Network'],
      away: { id: 'n', abbr: 'NRD', name: 'North Ridge', color: '#123456', rank: null },
      home: { id: 's', abbr: 'SVL', name: 'Southvale', color: '#654321', rank: null },
    });
    render(
      <Home
        games={[game('g'), later]}
        channels={[
          {
            id: 'h',
            type: 'linear',
            name: 'Harbor Network',
            description: '',
            manifestUrl: 'https://example.invalid/h',
          },
        ]}
        onPlay={noop}
        onWatch={noop}
      />,
    );
    await user.click(
      within(screen.getByRole('group', { name: 'Density' })).getByRole('button', { name: 'Rows' }),
    );
    await user.click(screen.getAllByRole('button', { name: 'Open Coldwater Tech at Ironwood State' })[0]!);
    expect(screen.getByRole('dialog', { name: 'Coldwater Tech at Ironwood State' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: /Next North Ridge at Southvale/ }));
    expect(screen.getByRole('dialog', { name: 'North Ridge at Southvale' })).toBeInTheDocument();
  });

  it('has the top pick’s stats behind its Numbers button, and skips an empty multiview', async () => {
    const user = userEvent.setup();
    const show = () => render(<Home games={[game('a')]} onPlay={noop} onWatch={noop} />);
    const { unmount } = show();
    const top = () => document.querySelector<HTMLElement>('.st-top')!;
    expect(top().querySelector('.hero-card .feat.billboard')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'On the multiview' })).toBeNull();
    const button = () => within(top()).getByRole('button', { name: 'Numbers' });
    expect(button()).toHaveClass('hero-tab');
    expect(button()).toHaveAttribute('aria-expanded', 'false');
    expect(top().querySelector('.hero-card')?.lastElementChild).toBe(button());
    expect(screen.queryByRole('region', { name: 'Stats' })).toBeNull();
    await user.click(button());
    expect(button()).toHaveAttribute('aria-expanded', 'true');
    const tray = document.getElementById(button().getAttribute('aria-controls')!);
    expect(top().querySelector('.hero-card')).toContainElement(tray);
    expect(tray).toContainElement(screen.getByRole('region', { name: 'Stats' }));
    expect(tray?.parentElement?.nextElementSibling).toBe(button());
    expect(top().querySelector('.hero-card')?.lastElementChild).toBe(button());
    // It stays open for the next visit, until it is closed.
    unmount();
    show();
    expect(screen.getByRole('region', { name: 'Stats' })).toBeInTheDocument();
    await user.click(button());
    expect(screen.queryByRole('region', { name: 'Stats' })).toBeNull();
  });

  it('says how many games today’s only list has once they are more than a row (ez-067)', () => {
    const list = (n: number) => Array.from({ length: n }, (_, i) => game(`g${i}`));
    const { rerender } = render(<Home games={list(4)} onPlay={noop} onWatch={noop} />);
    const head = () => screen.getByRole('region', { name: 'Recommended today' }).querySelector('.live-sec-h');
    expect(head()).toHaveTextContent('The best games on now and later today.');
    expect(head()).not.toHaveTextContent('4 games');
    rerender(<Home games={list(6)} onPlay={noop} onWatch={noop} />);
    expect(head()).toHaveTextContent('The best games on now and later today. 6 games');
  });

  it('lays sections out in LIVE_SECTION_ORDER', () => {
    render(
      <Home games={[game('a'), game('b', { awayScore: 14, homeScore: 14 })]} onPlay={noop} onWatch={noop} />,
    );
    const ids = LIVE_SECTION_ORDER.filter((id) => id !== 'missed').map((id) =>
      document.getElementById(`sec-${id}`),
    );
    const present = ids.filter((el): el is HTMLElement => el != null);
    expect(present.length).toBeGreaterThan(2);
    for (let i = 1; i < present.length; i++) {
      expect(
        present[i - 1]!.compareDocumentPosition(present[i]!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it('shows the director’s reason in the game sheet, and no director score anywhere', async () => {
    const user = userEvent.setup();
    const g = game('g', { status: 'in_progress' });
    const scores = [
      {
        tile: 0,
        gameId: 'g',
        matchup: 'CWT–IWS',
        score: 87.4,
        reason: 'close_late' as const,
        reasonText: 'Close & late',
        content: 'live_gameplay' as const,
        anticipation: false,
        garbage: false,
        excluded: false,
        breakState: 'live' as const,
        breakdown: breakdown(87.4, { situation: 72, sportWeight: 1.15, userTeam: 4 }),
      },
    ];
    render(<Home games={[g]} scores={scores} onPlay={noop} onWatch={noop} />);
    expect(screen.queryByText('87')).toBeNull();
    expect(screen.queryByText('87.4')).toBeNull();
    await user.click(
      within(screen.getByRole('group', { name: 'Density' })).getByRole('button', { name: 'Rows' }),
    );
    await user.click(screen.getAllByRole('button', { name: 'Open Coldwater Tech at Ironwood State' })[0]!);
    const sheet = screen.getByRole('dialog', { name: 'Coldwater Tech at Ironwood State' });
    const block = within(sheet).getByRole('region', { name: 'Director' });
    expect(block).toHaveTextContent('First');
    expect(block).toHaveTextContent(/Close & late/);
    const factors = within(block).getByRole('list', { name: 'What moves it' });
    expect(factors).toHaveTextContent('Sport weightraises it');
    expect(factors).toHaveTextContent('Your teamraises it');
    expect(sheet).not.toHaveTextContent(/87|72|×1\.15|\+4/);
  });

  describe('grouped by league (Blitz ez-009)', () => {
    const pro = game('p1', {
      status: 'in_progress',
      sport: 'pro_football',
      league: 'GPL',
      away: { id: 'g', abbr: 'GBU', name: 'Granite Bluff', color: '#123456', rank: null },
      home: { id: 'm', abbr: 'MVU', name: 'Marrow Valley', color: '#654321', rank: null },
    });

    it('opens on league sections, the feed naming each league, sport name underneath', () => {
      render(<Home games={[game('g1', { status: 'in_progress' }), pro]} onPlay={noop} onWatch={noop} />);
      const games = screen.getByRole('region', { name: 'All games' });
      const heads = within(games).getAllByRole('heading', { level: 3 });
      expect(heads.map((h) => h.textContent)).toEqual([
        'GPL NFL · 1 game · 1 live',
        'NCAA Football 1 game · 1 live',
      ]);
      expect(screen.getByRole('button', { name: 'League' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('keeps off-season leagues off the home chips and game list', () => {
      render(<Home games={[game('g1', { status: 'in_progress' })]} onPlay={noop} onWatch={noop} />);
      expect(screen.queryByRole('note', { name: 'MLB: off-season' })).toBeNull();
      expect(screen.queryByRole('region', { name: 'MLB: off-season' })).toBeNull();
      expect(screen.queryByText(/off-season/)).toBeNull();
    });

    it('opens a card menu from its ⋮ button', async () => {
      const user = userEvent.setup();
      render(<Home games={[game('g1', { status: 'in_progress' }), pro]} onPlay={noop} onWatch={noop} />);
      const games = screen.getByRole('region', { name: 'All games' });
      expect(within(games).queryByText('from your sources')).toBeNull();
      expect(screen.queryByText('CBS')).toBeNull();
      const kebab = within(games).getAllByRole('button', { name: /^Options for / })[0]!;
      expect(kebab).toHaveAttribute('aria-haspopup', 'menu');
      await user.click(kebab);
      expect(screen.getByRole('menu')).toBeInTheDocument();
    });
  });

  describe('dynamic background (ez-067)', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('is the floodlights, whatever is on', () => {
      const { rerender } = render(<Home games={[game('g')]} onPlay={noop} onWatch={noop} />);
      const lights = document.querySelector('.sl-bg');
      expect(lights).toHaveAttribute('aria-hidden', 'true');
      rerender(<Home games={[game('nhl', { sport: 'hockey' })]} onPlay={noop} onWatch={noop} />);
      rerender(<Home games={[]} onPlay={noop} onWatch={noop} />);
      expect(document.querySelector('.sl-bg')).toBe(lights);
      expect(document.querySelector('.bgd, [data-bg-sport]')).toBeNull();
    });

    it('leaves one observer on the page, the jump links’, which a new score does not make again', () => {
      const made = stubObserver();
      const { rerender } = render(<Home games={[game('g')]} onPlay={noop} onWatch={noop} />);
      rerender(<Home games={[game('g', { awayScore: 24 })]} onPlay={noop} onWatch={noop} />);
      expect(made).toHaveLength(1);
      expect([...made[0]!.seen].map((el) => el.id)).toEqual(expect.arrayContaining(['sec-games']));
    });

    it('is not there at all when turned off', () => {
      render(<Home games={[game('g')]} onPlay={noop} onWatch={noop} dynamicBackground={false} />);
      expect(document.querySelector('.sl-bg, .bgd')).toBeNull();
      expect(screen.getByRole('region', { name: 'All games' })).toBeInTheDocument();
    });
  });

  it('searches live, upcoming, and final games, keeps Watch, and clears with Escape', async () => {
    const user = userEvent.setup();
    const onPlay = vi.fn();
    render(
      <Home
        games={[
          game('live'),
          game('soon', {
            status: 'scheduled',
            startsAt: Date.now() + 3_600_000,
            away: { id: 'eru', abbr: 'ERU', name: 'Ember Ridge', color: '#e05a7a', rank: null },
            home: { id: 'lks', abbr: 'LKS', name: 'Lakeshire', color: '#5aa0e0', rank: null },
            note: 'Rose Bowl',
          }),
          game('done', { status: 'final', clockLabel: 'FINAL' }),
        ]}
        onPlay={onPlay}
        onWatch={noop}
      />,
    );
    const box = screen.getByRole('searchbox', { name: 'Search games' });
    await user.keyboard('/');
    expect(box).toHaveFocus();
    await user.type(box, 'bowl');
    expect(screen.getByRole('region', { name: 'All games' })).toHaveTextContent('Ember Ridge');
    expect(screen.getByRole('region', { name: 'All games' })).not.toHaveTextContent('Coldwater Tech');
    await user.clear(box);
    await user.type(box, 'Coldwater');
    await user.click(screen.getAllByRole('button', { name: /Watch/ })[0]!);
    expect(onPlay).toHaveBeenCalled();
    box.focus();
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('');
    expect(box).not.toHaveFocus();
    await user.type(box, 'zzzz');
    expect(screen.getByRole('status')).toHaveTextContent('No games match that search.');
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByRole('region', { name: 'All games' })).toHaveTextContent('Coldwater Tech');
  });

  it('narrows Your teams to the games that match the search', async () => {
    const user = userEvent.setup();
    render(
      <Home
        games={[
          game('g1'),
          game('g2', {
            away: { id: 'eru', abbr: 'ERU', name: 'Ember Ridge', color: '#e05a7a', rank: null },
            home: { id: 'lks', abbr: 'LKS', name: 'Lakeshire', color: '#5aa0e0', rank: null },
          }),
        ]}
        favorites={[
          { id: 'cwt', name: 'Coldwater Tech', abbr: 'CWT', sport: 'college_football' },
          { id: 'lks', name: 'Lakeshire', abbr: 'LKS', sport: 'college_football' },
        ]}
        onPlay={noop}
        onWatch={noop}
      />,
    );
    const yours = screen.getByRole('region', { name: 'Your teams' });
    expect(within(yours).getByText(/Coldwater Tech/)).toBeInTheDocument();
    expect(within(yours).getByText(/Lakeshire/)).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Search games' }), 'Coldwater');
    expect(
      within(screen.getByRole('region', { name: 'Your teams' })).getByText(/Coldwater Tech/),
    ).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Your teams' })).queryByText(/Lakeshire/)).toBeNull();
    await user.clear(screen.getByRole('searchbox', { name: 'Search games' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search games' }), 'zzzz');
    expect(screen.queryByRole('region', { name: 'Your teams' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Your teams' })).toBeNull();
  });

  it('groups All games by day, and a status filter does not take the choice away (ez-070)', async () => {
    const user = userEvent.setup();
    const now = new Date(2026, 11, 29, 13).getTime();
    const later = (id: string, date: number) =>
      game(id, { status: 'scheduled', startsAt: new Date(2026, 11, date, 18).getTime() });
    const page = (
      <Home
        games={[later('thu', 31), later('wed', 30), game('on'), later('tue', 29)]}
        now={now}
        onPlay={noop}
        onWatch={noop}
      />
    );
    const { unmount } = render(page);
    const list = () => within(screen.getByRole('region', { name: 'All games' }));
    const days = () =>
      list()
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent);
    await user.click(list().getByRole('button', { name: 'Day' }));
    const thursday = `${dayLabel(new Date(2026, 11, 31).getTime(), now)} 1`;
    expect(days()).toEqual(['Today 2', 'Tomorrow 1', thursday]);
    // Live only: every game left is today's.
    await user.click(
      within(screen.getByRole('group', { name: 'Status' })).getByRole('button', { name: /^Live/ }),
    );
    expect(list().getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
    expect(days()).toEqual(['Today 1']);
    // The choice is kept for the next visit.
    await user.click(
      within(screen.getByRole('group', { name: 'Status' })).getByRole('button', { name: /^All/ }),
    );
    unmount();
    render(page);
    expect(days()).toEqual(['Today 2', 'Tomorrow 1', thursday]);
  });
});
