import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Bridge } from '../../bridge';
import { playedDetail, pregameDetail } from '../../test/details';
import { game, snapshot, tile } from '../../test/fixtures';
import { stubObserver } from '../../test/observer';
import type { GameView, Settings, UiSnapshot } from '../../types';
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
) {
  render(
    <Home
      snap={snap}
      bridge={bridge}
      settings={settings}
      shown={shown}
      sourceCount={0}
      finding={new Set()}
      onWatch={noop}
      onMultiview={noop}
      onSources={noop}
      onSettings={noop}
      onRetry={noop}
      onTile={noop}
      onAdd={noop}
      onFind={noop}
    />,
  );
  return screen.getByRole('article', { name: /^Featured: / });
}

// `topRank` is the core's top-game order (ez-019). `snapshot()` has the director's caption
// "Two-minute drill" for its featured tile.
describe('phone Home: the featured game', () => {
  beforeEach(() => localStorage.clear());

  const games = [
    at('g1', 'AAA', { topRank: 3 }),
    at('g2', 'BBB', { topRank: 1 }),
    at('g3', 'CCC', { topRank: 2 }),
  ];

  it('is the featured tile while that tile plays a stream', () => {
    const hero = show(snapshot({ games, tiles: [tile(0, 'g1', { featured: true })] }));
    expect(hero).toHaveAccessibleName(/AAA/);
    expect(within(hero).getByText('Two-minute drill')).toBeInTheDocument();
  });

  it('is the top game when the tiles only show scores, without the caption of another game', () => {
    const tiles = [tile(0, 'g1', { featured: true, source: null }), tile(1, 'g2', { source: null })];
    const hero = show(snapshot({ games, tiles }));
    expect(hero).toHaveAccessibleName(/BBB/);
    expect(within(hero).queryByText('Two-minute drill')).toBeNull();
    const worth = screen.getByRole('region', { name: /Worth a look/ });
    expect(
      within(worth)
        .getAllByText(/^Details for /)
        .map((el) => el.textContent),
    ).toEqual(['Details for CCC away at CCC home', 'Details for AAA away at AAA home']);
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
  });

  it('stays as it was for a game that is on, and asks for nothing', async () => {
    const { hero, gameDetail } = await setup(at('on', 'EEE', {}), playedDetail());
    expect(gameDetail).not.toHaveBeenCalled();
    expect(hero.querySelector('.bb-score')).toHaveTextContent('17–20');
    expect(hero.querySelector('time, .mu-sum')).toBeNull();
    expect(hero).not.toHaveTextContent('9-3');
  });

  it('opens its page, which then has the summary to itself, with the list’s own Find', async () => {
    const { gameDetail } = await setup(soon);
    expect(gameDetail).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Catch me up' }));
    const sheet = screen.getByRole('dialog', { name: 'DDD away at DDD home' });
    // Its own answer is on its way; what the hero had is already there.
    expect(within(sheet).getByRole('region', { name: 'Recent results' })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Find a stream for DDD–HOM' })).toBeEnabled();
    expect(gameDetail).toHaveBeenCalledTimes(2);
  });
});

describe('phone Home: what the page shows and when (ez-025)', () => {
  beforeEach(() => localStorage.clear());
  const story = () => screen.queryByRole('region', { name: 'The story right now' });

  it.each(['scheduled', 'postponed'] as const)('no score story for a %s game', (status) => {
    // It said "Tied 0–0" about a game that had not been played.
    const g = at('soon', 'DDD', { status, startsAt: 1_600_000, awayScore: 0, homeScore: 0, clockLabel: '' });
    show(snapshot({ games: [g], tiles: [] }));
    expect(story()).toBeNull();
    expect(document.body).not.toHaveTextContent('Tied');
  });

  it('tells the story once a game is on, a real tie included', () => {
    show(snapshot({ games: [at('on', 'EEE', { awayScore: 0, homeScore: 0 })], tiles: [] }));
    expect(story()).toHaveTextContent('Tied 0–0');
  });

  it('offers the multiview from the list only when something is on it', () => {
    const games = [at('g1', 'AAA', {})];
    const tray = () => document.querySelector('.m-tray');
    show(snapshot({ games, tiles: [] }));
    expect(tray()).toBeNull();
    cleanup();
    show(snapshot({ games, tiles: [tile(0, 'g1', { featured: true })] }), null, [0]);
    expect(tray()).toHaveTextContent('1 on screen');
  });

  it('groups by League, and by Conference only when a game has one', async () => {
    const groups = () =>
      within(screen.getByRole('group', { name: 'Group by' }))
        .getAllByRole('button')
        .map((b) => `${b.textContent}${b.getAttribute('aria-pressed') === 'true' ? ' (on)' : ''}`);
    const plain = at('g1', 'AAA', {});
    show(snapshot({ games: [plain], tiles: [] }));
    // It read "League · Status · League · Start time".
    expect(groups()).toEqual(['League', 'Status (on)', 'Start time']);
    cleanup();

    const named = { ...plain, away: { ...plain.away, conference: 'North' } };
    show(snapshot({ games: [named], tiles: [] }));
    await userEvent.click(screen.getByRole('button', { name: 'Conference' }));
    expect(groups()).toEqual(['League', 'Status', 'Conference (on)', 'Start time']);
    cleanup();

    // Kept from a day with conferences: the list is by league, and the page says so.
    show(snapshot({ games: [plain], tiles: [] }));
    expect(groups()).toEqual(['League (on)', 'Status', 'Start time']);
  });
});

describe('phone Home: dynamic background (ez-026)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());
  const games = [
    at('g1', 'AAA', { sport: 'college_football', topRank: 1 }),
    at('g2', 'BBB', { sport: 'basketball', topRank: 2 }),
    at('g3', 'CCC', { sport: 'hockey', topRank: 3, status: 'final' }),
  ];
  const lit = () => document.querySelector('.bgd-layer[data-on]');
  const said = () =>
    [...document.querySelectorAll<HTMLElement>('[data-bg-sport]')].map(
      (el) => `${el.getAttribute('aria-label')}: ${el.dataset.bgSport}, ${el.dataset.bgState}`,
    );

  it('starts on the featured game, and every group below says what it is about', () => {
    const made = stubObserver();
    show(snapshot({ games, tiles: [] }));
    expect(lit()).toHaveAttribute('data-sport', 'football');
    // The phone opens by status: each group stands for its own top game.
    expect(said()).toEqual([
      'Featured: AAA–HOM: football, live',
      'Live now: football, live',
      'Final: hockey, quiet',
    ]);
    expect(made).toHaveLength(1);
    expect(made[0]?.seen.size).toBe(3);
  });

  it('goes league by league when the games are grouped by league', async () => {
    show(snapshot({ games, tiles: [] }));
    await userEvent.click(screen.getByRole('button', { name: 'League' }));
    expect(said().slice(1)).toEqual([
      'NBA: hoops, live',
      'NHL: hockey, quiet',
      'NCAA Football: football, live',
    ]);
  });

  it('keeps to one league while it is picked', async () => {
    const made = stubObserver();
    show(snapshot({ games, tiles: [] }));
    const sports = screen.getByRole('group', { name: 'Sport' });
    await userEvent.click(within(sports).getByRole('button', { name: 'NHL' }));
    expect(made[0]?.stopped).toBe(true);
    expect(made).toHaveLength(1);
    expect(lit()).toHaveAttribute('data-sport', 'hockey');
    expect(lit()).toHaveAttribute('data-state', 'quiet');
  });

  it('is not there at all when it is turned off', () => {
    show(snapshot({ games, tiles: [] }), null, [], { ...DEFAULT_SETTINGS, dynamicBackground: false });
    expect(document.querySelector('.bgd')).toBeNull();
  });
});
