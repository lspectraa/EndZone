import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Bridge } from './bridge';
import { game, mockBridge, snapshot, tile } from './test/fixtures';
import type { GameView, NewsView, UiSnapshot } from './types';

// A stream can't be opened before its game's scheduled start (ez-035): every way in on the desktop.

const NAME = 'North Fork at South Fork';
const T0 = Date.now();

const next = (over: Partial<GameView> = {}): GameView =>
  game('next', {
    away: { id: 'nfk', abbr: 'NFK', name: 'North Fork', color: '#2b6cb0', rank: null },
    home: { id: 'sfk', abbr: 'SFK', name: 'South Fork', color: '#b02b4f', rank: null },
    status: 'scheduled',
    period: 0,
    clockLabel: 'PRE',
    situationLabel: '',
    awayScore: 0,
    homeScore: 0,
    redZone: false,
    startsAt: T0 + 60_000,
    ...over,
  });
/** The start has come and the feed has not moved on yet. */
const due = () => next({ startsAt: T0 - 1_000 });

const board = (g: GameView): UiSnapshot => ({
  ...snapshot(),
  mode: 'live',
  now: T0,
  games: [game('on0', { startsAt: T0 - 60_000 }), g],
  tiles: [tile(0, 'on0', { featured: true, audible: true })],
  featured: 0,
  audioTile: 0,
});

async function setup(first: UiSnapshot, bridge = mockBridge(first)) {
  let send: (s: UiSnapshot) => void = () => undefined;
  (bridge as { subscribe: Bridge['subscribe'] }).subscribe = vi.fn((cb: (s: UiSnapshot) => void) => {
    send = cb;
    cb(first);
    return () => undefined;
  });
  vi.mocked(bridge.watchGame).mockResolvedValue(1);
  const user = userEvent.setup();
  render(<App bridge={bridge} />);
  await screen.findByRole('main', { name: 'Scoreboard' });
  const push = async (s: UiSnapshot) => {
    act(() => send(s));
    await act(async () => undefined);
  };
  return { bridge, user, push };
}

const allGames = () => within(screen.getByRole('region', { name: 'All games' }));
const card = () =>
  allGames()
    .getAllByRole('listitem')
    .find((el) => el.getAttribute('aria-label') === NAME)!;

beforeEach(() => {
  for (const key of ['endzone.live.addAtStart', 'endzone.live.view', 'endzone.live.collapsed'])
    localStorage.removeItem(key);
});

describe('before the scheduled start, on the desktop', () => {
  it('a card opens the game page instead, by click and by Enter, and has nothing to watch or select', async () => {
    const { bridge, user } = await setup(board(next()));
    expect(within(card()).getByRole('button', { name: /^Starts .*North Fork/ })).toBeDisabled();
    expect(within(card()).queryByRole('checkbox')).toBeNull();
    expect(card()).toHaveTextContent('A Details');
    await user.click(card().querySelector('.mq-hit')!);
    const sheet = screen.getByRole('dialog', { name: NAME });
    expect(within(sheet).getByRole('button', { name: /^Starts / })).toBeDisabled();
    await user.keyboard('{Escape}');
    act(() => card().focus());
    await user.keyboard('{Enter}');
    expect(screen.getByRole('dialog', { name: NAME })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.pointer({ keys: '[MouseRight]', target: card() });
    const items = within(screen.getByRole('menu'))
      .getAllByRole('menuitem')
      .map((el) => el.textContent);
    expect(items).toContain('Add at game start');
    expect(items).toContain('Details');
    expect(items).not.toContain('Watch');
    expect(items).not.toContain('Select for the multiview');
    expect(bridge.watchGame).not.toHaveBeenCalled();
  });

  it('a delay before the first play is still before the start, in the card and in the row', async () => {
    const held = next({ status: 'delayed' });
    const { user } = await setup(board(held));
    expect(within(card()).getByRole('button', { name: /^Starts / })).toBeDisabled();
    await user.pointer({ keys: '[MouseRight]', target: card() });
    expect(screen.queryByRole('menuitem', { name: 'Watch' })).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(allGames().getByRole('button', { name: 'Rows' }));
    const row = allGames()
      .getByRole('button', { name: `Open ${NAME}` })
      .closest<HTMLElement>('.grow')!;
    expect(within(row).getByRole('button', { name: /^Starts / })).toBeDisabled();
    expect(within(row).queryByRole('checkbox')).toBeNull();
  });

  it('from the start on the same card watches, whatever the feed says', async () => {
    const { bridge, user, push } = await setup(board(next()));
    await push(board(due()));
    expect(card()).toHaveTextContent('A Watch');
    await user.click(card().querySelector('.mq-hit')!);
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('next');
  });

  it('a game without a start time is not held back', async () => {
    const { bridge, user } = await setup(board(next({ startsAt: null })));
    await user.click(within(card()).getByRole('button', { name: `Watch ${NAME}` }));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('next');
  });

  it('a selected game whose start moves later leaves the batch', async () => {
    const { bridge, user, push } = await setup(board(due()));
    await user.click(within(card()).getByRole('checkbox', { name: `Select ${NAME}` }));
    const tray = () => screen.queryByRole('region', { name: 'Selected games' });
    expect(tray()).toBeInTheDocument();
    await push(board(next()));
    expect(tray()).toBeNull();
    expect(bridge.watchGame).not.toHaveBeenCalled();
  });

  it('a story’s Watch says the start; the page of the story stays open', async () => {
    const s = board(next());
    const bridge = mockBridge(s);
    const story: NewsView = {
      id: 'n1',
      feedId: 'f',
      source: 'Placeholder Wire',
      builtin: true,
      headline: 'North Fork names its starter',
      teaser: null,
      author: null,
      categories: [],
      via: null,
      at: T0 - 60_000,
      atFromFeed: true,
      firstSeen: T0 - 60_000,
      url: 'https://news.example.org/a',
      image: null,
      sport: 'college_football',
      teams: [],
      gameId: 'next',
      alsoIn: [],
      yourTeam: false,
      onTile: null,
    };
    vi.mocked(bridge.getNews).mockResolvedValue({
      items: [story],
      rev: 1,
      counts: { stories: 1, feedsOn: 1, forYourTeams: 0 },
      updatedAt: 1,
      failing: 0,
      stale: false,
    });
    const { user, push } = await setup(s, bridge);
    await user.click(screen.getByRole('button', { name: 'News' }));
    await user.click((await screen.findAllByRole('button', { name: /North Fork names its starter/ }))[0]!);
    const page = await screen.findByRole('dialog', { name: 'North Fork names its starter' });
    expect(within(page).getByRole('button', { name: /^Starts / })).toBeDisabled();
    await push(board(due()));
    await user.click(within(page).getByRole('button', { name: 'Watch' }));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('next');
  });
});
