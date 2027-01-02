import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Bridge } from '../../bridge';
import { playedDetail, pregameDetail } from '../../test/details';
import { game, snapshot, tile } from '../../test/fixtures';
import { stubObserver } from '../../test/observer';
import type { GameView, Settings, UiSnapshot } from '../../types';
import { newLivePlace } from '../lib/livePlace';
import { Home } from './Home';

const noop = () => undefined;

// Fictional placeholder teams only.
const at = (id: string, abbr: string, over: Partial<GameView>): GameView =>
  game(id, {
    away: { id: abbr, abbr, name: `${abbr} away`, color: '#123456', rank: null },
    home: { id: `${abbr}-h`, abbr: 'HOM', name: `${abbr} home`, color: '#654321', rank: null },
    redZone: false,
    ...over,
  });

function show(
  snap: UiSnapshot,
  bridge: Bridge | null = null,
  shown: number[] = [],
  settings: Settings = DEFAULT_SETTINGS,
  over: Partial<Parameters<typeof Home>[0]> = {},
) {
  render(
    <Home
      snap={snap}
      bridge={bridge}
      settings={settings}
      shown={shown}
      sourceCount={0}
      finding={new Set()}
      onPlay={noop}
      onSources={noop}
      onSettings={noop}
      onRetry={noop}
      onTile={noop}
      onAdd={noop}
      onFind={noop}
      onMultiview={noop}
      {...over}
    />,
  );
  return screen.getByRole('article', { name: /^Featured: / });
}

/** The hero's numbers are a press away in its header (ez-067). */
const openNumbers = () => userEvent.click(screen.getByRole('button', { name: /^(Numbers|Matchup): / }));

// `topRank` is the core's top-game order (ez-019). `snapshot()` has the director's caption
// "Two-minute drill" for its featured tile.
describe('phone Home: the featured game', () => {
  beforeEach(() => localStorage.clear());

  const games = [
    at('g1', 'AAA', { topRank: 3 }),
    at('g2', 'BBB', { topRank: 1 }),
    at('g3', 'CCC', { topRank: 2 }),
  ];

  it('is the featured tile while that tile plays a stream', async () => {
    const hero = show(snapshot({ games, tiles: [tile(0, 'g1', { featured: true })] }));
    expect(hero).toHaveAccessibleName(/AAA/);
    expect(within(hero).queryByText('Two-minute drill')).toBeNull();
    await openNumbers();
    expect(within(hero).getByText('Two-minute drill')).toBeInTheDocument();
  });

  it('says Final beside the score once nothing is on, and how it went long (ez-092)', () => {
    const over = at('over', 'AAA', { status: 'final', clockLabel: 'FINAL', topRank: 1 });
    const hero = show(snapshot({ games: [over], tiles: [] }));
    expect(hero.querySelector('.bb-score')).toHaveTextContent(/^17–20Final$/);
    expect(within(hero).getAllByText(/final/i)).toHaveLength(1);
    expect(hero.querySelector('.thumb')).toHaveClass('is-final');
    cleanup();
    const long = show(snapshot({ games: [{ ...over, period: 5 }], tiles: [] }));
    expect(long.querySelector('.bb-over')).toHaveTextContent('Final / OT');
    cleanup();
    const live = show(snapshot({ games: [at('on', 'AAA', { topRank: 1 })], tiles: [] }));
    expect(live.querySelector('.bb-over')).toBeNull();
    expect(live.querySelector('.m-htag.live')).toHaveTextContent('Live · Q4 2:11');
    expect(live.querySelector('.thumb')).toHaveClass('is-live');
  });

  it('is the top game when the tiles only show scores, without the caption of another game', async () => {
    const tiles = [tile(0, 'g1', { featured: true, source: null }), tile(1, 'g2', { source: null })];
    const hero = show(snapshot({ games, tiles }));
    expect(hero).toHaveAccessibleName(/BBB/);
    await openNumbers();
    expect(within(hero).queryByText('Two-minute drill')).toBeNull();
  });

  it('is a game that is on, ahead of an upcoming game with a better place', () => {
    const soon = at('soon', 'DDD', { status: 'scheduled', startsAt: 1_600_000, topRank: 1 });
    const live = at('live', 'EEE', { topRank: 2 });
    expect(show(snapshot({ games: [soon, live], tiles: [] }))).toHaveAccessibleName(/EEE/);
  });

  it('is the best of today when nothing is on', () => {
    const over = at('over', 'AAA', { status: 'final', topRank: 2 });
    const soon = at('soon', 'BBB', { status: 'scheduled', startsAt: 1_600_000, topRank: 1 });
    expect(show(snapshot({ games: [over, soon], tiles: [] }))).toHaveAccessibleName(/BBB/);
  });
});

describe('phone Home: a title game or a starred team in the featured card (ez-053)', () => {
  beforeEach(() => localStorage.clear());
  const star = (id: string) => ({ id, sport: 'college_football', name: id, abbr: id });

  it('has neither mark on a regular game', () => {
    const hero = show(snapshot({ games: [at('g1', 'AAA', {})], tiles: [] }));
    expect(hero.querySelector('.gt-champ, .gt-fav, .mk.is-fav')).toBeNull();
    expect(hero).not.toHaveClass('is-fav');
  });

  it('has the pill and the gold tag beside the status, and a ring on the starred mark', () => {
    const games = [at('g1', 'AAA', { champLabel: 'NATIONAL TITLE' })];
    const settings = { ...DEFAULT_SETTINGS, favoriteTeams: [star('AAA')] };
    const hero = show(snapshot({ games, tiles: [] }), null, [], settings);
    const tags = [...hero.querySelectorAll<HTMLElement>('.m-hero-top > *')].slice(2);
    expect(tags.map((e) => e.className)).toEqual(['gt-fav', 'gt-champ']);
    expect(tags[0]!.querySelector('.sr-only')).toHaveTextContent('Your team');
    expect(tags[1]).toHaveTextContent('NATIONAL TITLE');
    expect(hero).toHaveClass('is-fav');
    expect([...hero.querySelectorAll<HTMLElement>('.mk.is-fav')].map((e) => e.dataset.team)).toEqual(['AAA']);
    expect(hero.querySelector('[data-foil="ribbon"]')).not.toBeNull();
  });
});

describe('phone Home: the top event before it starts (ez-023)', () => {
  beforeEach(() => localStorage.clear());
  const soon = at('soon', 'DDD', {
    status: 'scheduled',
    startsAt: 1_000_000 + 3600_000,
    clockLabel: '',
    situationLabel: '',
    homeWp: null,
  });
  const setup = async (g: GameView, detail = pregameDetail()) => {
    const gameDetail = vi.fn((id: string) => Promise.resolve({ ...detail, gameId: id }));
    const hero = show(snapshot({ games: [g], tiles: [] }), { gameDetail } as unknown as Bridge);
    await act(async () => undefined);
    return { hero, gameDetail };
  };

  it('has its start, records and matchup in the card', async () => {
    const { hero } = await setup(soon);
    expect(hero.querySelector('time.bb-start')).not.toBeNull();
    expect(hero.querySelector('.bb-score, .sbar')).toBeNull();
    expect(hero).toHaveTextContent('DDD away 9-3DDD home 8-4');
    expect(within(hero).getByRole('heading', { name: 'Recent results' })).toBeInTheDocument();
    expect(hero).toHaveTextContent('O/U 47.5');
    expect(hero).toHaveTextContent('28°F · Light snow');
    // Its numbers can be closed, and stay so.
    const button = screen.getByRole('button', { name: 'Matchup: DDD–HOM' });
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(button.getAttribute('aria-controls')!)).toBe(
      hero.querySelector('.m-hero-more'),
    );
    await openNumbers();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(hero.querySelector('.m-hero-more')).toBeNull();
    cleanup();
    expect((await setup(soon)).hero.querySelector('.m-hero-more')).toBeNull();
  });

  it('stays as it was for a game that is on, and asks for nothing', async () => {
    const { hero, gameDetail } = await setup(at('on', 'EEE', {}), playedDetail());
    expect(gameDetail).not.toHaveBeenCalled();
    expect(hero.querySelector('.bb-score')).toHaveTextContent('17–20');
    expect(hero.querySelector('time, .mu-sum')).toBeNull();
    expect(hero).not.toHaveTextContent('9-3');
  });

  it('opens its page, which then has the summary to itself, with the card’s own button', async () => {
    const { hero, gameDetail } = await setup(soon);
    expect(gameDetail).toHaveBeenCalledTimes(1);
    await userEvent.click(
      within(hero).getByRole('button', { name: /^Details for DDD–HOM: ?DDD away at DDD home$/ }),
    );
    const sheet = screen.getByRole('dialog', { name: 'DDD away at DDD home' });
    // Its own answer is on its way; what the hero had is already there.
    expect(within(sheet).getByRole('region', { name: 'Recent results' })).toBeInTheDocument();
    // It has not started, so there is nothing to find yet (ez-035).
    expect(within(sheet).getByRole('button', { name: /^Starts .*: DDD–HOM$/ })).toBeDisabled();
    expect(gameDetail).toHaveBeenCalledTimes(2);
  });
});

describe('phone board: what the page shows and when (ez-025)', () => {
  beforeEach(() => localStorage.clear());

  it('has no second card about the featured game between Headlines and Clips (ez-040)', () => {
    const g = at('on', 'EEE', { awayScore: 21, homeScore: 24, clockLabel: 'Q2 4:13' });
    show(snapshot({ games: [g, at('g2', 'BBB', {})], tiles: [tile(0, 'on', { featured: true })] }));
    expect(screen.queryByRole('region', { name: 'The story right now' })).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(document.body).not.toHaveTextContent(/Situation|Key numbers/i);
    expect(screen.getByRole('article', { name: /^Featured: / })).toHaveTextContent('Q2 4:13');
  });

  it('has a bar that opens the multiview while games are on screen', async () => {
    const onMultiview = vi.fn();
    const tiles = [tile(0, 'g1', { featured: true })];
    show(snapshot({ games: [at('g1', 'AAA', {})], tiles }), null, [0], DEFAULT_SETTINGS, { onMultiview });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Live');
    await userEvent.click(screen.getByRole('button', { name: /Open MV/ }));
    expect(onMultiview).toHaveBeenCalledOnce();
  });

  it('groups by League, and by Conference only when a game has one', async () => {
    const filters = () => userEvent.click(screen.getByRole('button', { name: 'Filters' }));
    const groups = () =>
      within(screen.getByRole('group', { name: 'Group by' }))
        .getAllByRole('button')
        .map((b) => `${b.textContent}${b.getAttribute('aria-pressed') === 'true' ? ' (on)' : ''}`);
    const plain = at('g1', 'AAA', {});
    show(snapshot({ games: [plain], tiles: [] }));
    await filters();
    // It read "League · Status · League · Start time".
    expect(groups()).toEqual(['League', 'Status (on)', 'Start time']);
    cleanup();

    const named = { ...plain, away: { ...plain.away, conference: 'North' } };
    show(snapshot({ games: [named], tiles: [] }));
    await filters();
    await userEvent.click(screen.getByRole('button', { name: 'Conference' }));
    expect(groups()).toEqual(['League', 'Status', 'Conference (on)', 'Start time']);
    cleanup();

    // Kept from a day with conferences: the list is by league, and the page says so.
    show(snapshot({ games: [plain], tiles: [] }));
    await filters();
    expect(groups()).toEqual(['League (on)', 'Status', 'Start time']);
  });
});

describe('phone board: finding the way back (ez-033)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());
  const games = [at('g1', 'AAA', { topRank: 1 }), at('g2', 'BBB', { topRank: 2 })];
  const props = {
    snap: snapshot({ games, tiles: [] }),
    settings: DEFAULT_SETTINGS,
    shown: [],
    sourceCount: 0,
    finding: new Set<string>(),
    onPlay: noop,
    onSources: noop,
    onSettings: noop,
    onRetry: noop,
    onTile: noop,
    onAdd: noop,
    onFind: noop,
    onMultiview: noop,
  };

  it('each view comes back where it was scrolled, also after News (ez-033)', async () => {
    const place = { current: newLivePlace() };
    const page = () => document.querySelector<HTMLElement>('.m-page')!;
    const scroll = (top: number) => {
      page().scrollTop = top;
      page().dispatchEvent(new Event('scroll'));
    };
    const live = (
      <div className="m-page">
        <Home {...props} place={place} />
      </div>
    );
    render(live);
    scroll(400);
    await userEvent.click(screen.getByRole('button', { name: 'All games' }));
    expect(page().scrollTop).toBe(0);
    scroll(250);
    await userEvent.click(screen.getByRole('button', { name: 'Back to Live' }));
    expect(page().scrollTop).toBe(400);
    await userEvent.click(screen.getByRole('button', { name: 'All games' }));
    scroll(120);
    // News takes its place, and Live returns.
    cleanup();
    render(live);
    expect(screen.getByRole('heading', { level: 1, name: 'All games' })).toBeInTheDocument();
    expect(page().scrollTop).toBe(120);
  });

  it('a sport picked on Live is still on in All games, where its chip takes it off', async () => {
    const mixed = [...games, at('g3', 'CCC', { sport: 'hockey', topRank: 3 })];
    show(snapshot({ games: mixed, tiles: [] }));
    await userEvent.click(screen.getByRole('button', { name: 'NHL' }));
    await userEvent.click(screen.getByRole('button', { name: 'All games' }));
    const listed = () => screen.getAllByRole('button', { name: /^Details for/ }).length;
    expect(listed()).toBe(1);
    await userEvent.click(screen.getByRole('button', { name: 'Remove filter NHL' }));
    expect(listed()).toBe(3);
  });
});

describe('phone Home: dynamic background (ez-067)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());
  const games = [
    at('g1', 'AAA', { sport: 'college_football', topRank: 1 }),
    at('g2', 'BBB', { sport: 'hockey', topRank: 2 }),
  ];

  it('is the floodlights on Live and All games, whatever is picked, and watches nothing', async () => {
    const made = stubObserver();
    show(snapshot({ games, tiles: [] }));
    const lights = document.querySelector('.sl-bg');
    expect(lights).toHaveAttribute('aria-hidden', 'true');
    const sports = screen.getByRole('group', { name: 'Sport' });
    await userEvent.click(within(sports).getByRole('button', { name: 'NHL' }));
    await userEvent.click(screen.getByRole('button', { name: 'All games' }));
    expect(document.querySelector('.sl-bg')).toBe(lights);
    expect(document.querySelector('.bgd, [data-bg-sport]')).toBeNull();
    expect(made).toHaveLength(0);
  });

  it('is not there at all when it is turned off', () => {
    show(snapshot({ games, tiles: [] }), null, [], { ...DEFAULT_SETTINGS, dynamicBackground: false });
    expect(document.querySelector('.sl-bg, .bgd')).toBeNull();
  });
});

describe('phone Home: game search', () => {
  beforeEach(() => localStorage.clear());

  it('filters the board and says when nothing matches', async () => {
    const user = userEvent.setup();
    show(
      snapshot({
        games: [
          at('g1', 'AAA', { topRank: 1 }),
          at('g2', 'BBB', {
            topRank: 2,
            away: { id: 'bbb', abbr: 'BBB', name: 'BBB away', color: '#123456', rank: null },
          }),
        ],
        tiles: [],
      }),
    );
    const box = screen.getByRole('searchbox', { name: 'Search games' });
    await user.type(box, 'AAA');
    expect(screen.getByRole('article', { name: /^Featured: / })).toHaveAccessibleName(/AAA/);
    await user.clear(box);
    await user.type(box, 'BBB');
    expect(screen.getByRole('article', { name: /^Featured: / })).toHaveAccessibleName(/BBB/);
    expect(screen.queryByRole('article', { name: /^Featured: / })).not.toHaveAccessibleName(/AAA/);
    await user.clear(box);
    await user.type(box, 'zzzz');
    expect(screen.getByText('No games match that search.')).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: /^Featured: / })).toBeNull();
  });

  it('filters Home clips to On the wall from the linked game', async () => {
    const user = userEvent.setup();
    show(
      snapshot({
        games: [game('g1'), game('g2')],
        tiles: [tile(0, 'g2', { featured: true })],
        clips: [
          {
            id: 'c1',
            title: 'Coldwater Tech highlights',
            durationSecs: 38,
            gameId: 'g1',
            channel: 'Placeholder channel',
            videoId: null,
            url: null,
            at: 0,
          },
          {
            id: 'c2',
            title: 'ERU 61-yd catch-and-run',
            durationSecs: 38,
            gameId: 'g2',
            channel: 'Placeholder channel',
            videoId: null,
            url: null,
            at: 0,
          },
        ],
      }),
      null,
      [0],
    );
    expect(screen.getByRole('group', { name: 'Clip filters' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'On the wall' }));
    expect(screen.getByRole('button', { name: /ERU 61-yd catch-and-run/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Coldwater Tech highlights/ })).toBeNull();
  });
});
