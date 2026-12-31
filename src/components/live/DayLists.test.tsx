import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { kickoffLabel } from '../../lib/format';
import { DAY_LIST_CAP } from '../../lib/liveConfig';
import { game } from '../../test/fixtures';
import type { GameView } from '../../types';
import { Home } from '../Home';

const noop = () => undefined;
/** Local time on Wed Dec 23, 2026. The page clock is 3:00 PM. */
const at = (hour: number, minute = 0) => new Date(2026, 11, 23, hour, minute).getTime();
const NOW = at(15);

/** A game named after its id: "live away at live home". */
const named = (id: string, over: Partial<GameView> = {}): GameView =>
  game(id, {
    away: { id: `${id}-a`, abbr: 'AWY', name: `${id} away`, color: '#123456', rank: null },
    home: { id: `${id}-h`, abbr: 'HOM', name: `${id} home`, color: '#654321', rank: null },
    redZone: false,
    startsAt: at(13),
    ...over,
  });
const soon = (id: string, startsAt: number | null, over: Partial<GameView> = {}) =>
  named(id, { status: 'scheduled', period: 0, clockLabel: 'PRE', situationLabel: '', startsAt, ...over });

type HomeProps = Parameters<typeof Home>[0];
const page = (games: GameView[], over: Partial<HomeProps> = {}) => (
  <Home games={games} onPlay={noop} onWatch={noop} {...over} />
);

const section = () => screen.queryByRole('region', { name: 'Recommended today' });
const list = (name: string) => within(section()!).getByRole('region', { name: new RegExp(`^${name}`) });
/** The lists on the page: heading and the games in it. */
const shown = () =>
  within(section()!)
    .getAllByRole('heading', { level: 3 })
    .map((h) => [
      h.textContent,
      within(h.closest('section')!)
        .getAllByRole('listitem')
        .map((li) => li.getAttribute('aria-label')!.split(' ')[0]),
    ]);
const pick = async (user: ReturnType<typeof userEvent.setup>, group: string, name: RegExp) =>
  user.click(within(screen.getByRole('group', { name: group })).getByRole('button', { name }));

const DAY = [
  named('final', { status: 'final', topRank: 2 }),
  named('live2', { topRank: 5 }),
  named('live1', { topRank: 1, status: 'halftime' }),
  soon('nine', at(21, 30), { topRank: 9 }),
  soon('seven', at(19), { topRank: 3, sport: 'basketball' }),
  soon('six', at(18), { topRank: 7 }),
  soon('four', at(16), { topRank: 8 }),
  soon('tbd', null, { topRank: 11, sport: 'soccer' }),
  soon('dropped', at(19), { offBoard: true }),
  named('ppd', { status: 'postponed' }),
];

describe('Recommended today on the desktop Live page', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    localStorage.clear();
  });
  afterEach(() => vi.useRealTimers());

  it('lists the best games for now and each later part of the day, in the core’s order', () => {
    render(page(DAY));
    expect(shown()).toEqual([
      ['On now 2 games', ['live1', 'live2']],
      ['This afternoon 1 game', ['four']],
      ['This evening 2 games', ['seven', 'six']],
      ['Late night 1 game', ['nine']],
      ['Time TBD 1 game', ['tbd']],
    ]);
    const first = within(list('This evening')).getAllByRole('listitem')[0]!;
    expect(within(first).getAllByText(kickoffLabel(at(19))).length).toBeGreaterThan(0);
  });

  it('sits after Your teams and before All games', () => {
    render(page(DAY));
    const follows = (a: string, b: string) =>
      document.getElementById(a)!.compareDocumentPosition(document.getElementById(b)!) &
      Node.DOCUMENT_POSITION_FOLLOWING;
    expect(follows('sec-teams', 'sec-today')).toBeTruthy();
    expect(follows('sec-today', 'sec-games')).toBeTruthy();
  });

  it('leaves the hero as it was', () => {
    render(page([named('a', { topRank: 2 }), named('b', { topRank: 1 }), named('c', { topRank: 3 })]));
    expect(screen.getByRole('article', { name: 'Top pick: b away at b home' })).toBeInTheDocument();
    expect(shown()).toEqual([['On now 3 games', ['b', 'a', 'c']]]);
  });

  it('is not there, nor its jump link, when nothing is on or still to come', () => {
    const jump = () =>
      within(screen.getByRole('navigation', { name: 'Jump to a section' })).queryByRole('button', {
        name: 'Recommended today',
      });
    const { rerender } = render(page([]));
    expect(section()).toBeNull();
    expect(jump()).toBeNull();
    rerender(page([named('over', { status: 'final', topRank: 1 })]));
    expect(section()).toBeNull();
    rerender(page([soon('six', at(18))]));
    expect(section()).toBeInTheDocument();
    expect(jump()).toBeInTheDocument();
  });

  it('the jump link scrolls to it', async () => {
    const scroll = vi.fn();
    HTMLElement.prototype.scrollIntoView = scroll;
    render(page(DAY));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Recommended today' }));
    expect(scroll.mock.instances[0]).toBe(document.getElementById('sec-today'));
  });

  it('follows a game from its start time to live to final', () => {
    const g = (over: Partial<GameView> = {}) => [soon('four', at(16), over)];
    const { rerender } = render(page(g()));
    expect(shown()).toEqual([['This afternoon 1 game', ['four']]]);
    rerender(page(g({ status: 'in_progress', period: 1 })));
    expect(shown()).toEqual([['On now 1 game', ['four']]]);
    rerender(page(g({ status: 'final', topRank: 1 })));
    expect(section()).toBeNull();
  });

  it('caps a list and says how many games there are', () => {
    const n = DAY_LIST_CAP.desktop + 3;
    render(page(Array.from({ length: n }, (_, i) => soon(`g${i}`, at(19), { topRank: i + 1 }))));
    const cards = within(list('This evening')).getAllByRole('listitem');
    expect(cards).toHaveLength(DAY_LIST_CAP.desktop);
    expect(cards[0]).toHaveAccessibleName('g0 away at g0 home');
    expect(
      screen.getByRole('heading', { name: `This evening ${DAY_LIST_CAP.desktop} of ${n} games` }),
    ).toBeVisible();
  });

  it('renders by start time when the snapshot has no places (the browser preview)', () => {
    render(page([soon('seven', at(19)), named('b'), named('a'), soon('six', at(18))]));
    expect(shown()).toEqual([
      ['On now 2 games', ['a', 'b']],
      ['This evening 2 games', ['six', 'seven']],
    ]);
  });

  it('puts NFL games ahead of other leagues', () => {
    render(
      page([
        soon('nba', at(19), { topRank: 1, sport: 'basketball' }),
        soon('nfl', at(19), { topRank: 2, sport: 'pro_football' }),
      ]),
    );
    expect(shown()).toEqual([['This evening 2 games', ['nfl', 'nba']]]);
  });

  it('a starred team’s game keeps the place the core gave it', () => {
    const favorites = [{ id: 'six-a', name: 'six away', abbr: 'AWY', sport: 'college_football' }];
    const games = (mine: number) => [
      soon('six', at(18), { topRank: mine }),
      soon('seven', at(19), { topRank: 5 }),
    ];
    const { rerender } = render(page(games(1), { favorites }));
    expect(shown()).toEqual([['This evening 2 games', ['six', 'seven']]]);
    rerender(page(games(8), { favorites }));
    expect(shown()).toEqual([['This evening 2 games', ['seven', 'six']]]);
  });

  it('has every game of a starred team, however full the list is (ez-078)', () => {
    const n = DAY_LIST_CAP.desktop + 3;
    const nfl = Array.from({ length: n }, (_, i) =>
      soon(`nfl${i}`, at(19), { topRank: i + 5, sport: 'pro_football' }),
    );
    const games = [...nfl, soon('mine', at(18), { topRank: 1, sport: 'hockey' })];
    const favorites = [{ id: 'mine-h', name: 'mine home', abbr: 'HOM', sport: 'hockey' }];
    const title = `This evening ${DAY_LIST_CAP.desktop} of ${n + 1} games`;
    const ids = (count: number) => nfl.slice(0, count).map((g) => g.id);
    const { rerender } = render(page(games));
    expect(shown()).toEqual([[title, ids(DAY_LIST_CAP.desktop)]]);
    rerender(page(games, { favorites }));
    expect(shown()).toEqual([[title, [...ids(DAY_LIST_CAP.desktop - 1), 'mine']]]);
    // Your teams has it too, as before.
    const teams = screen.getByRole('region', { name: 'Your teams' });
    expect(within(teams).getByRole('listitem', { name: 'mine away at mine home' })).toBeInTheDocument();
  });

  it('follows the sport, status and conference chips', async () => {
    const user = userEvent.setup();
    const lakes = (g: GameView): GameView => ({ ...g, away: { ...g.away, conference: 'Lakes' } });
    render(page([...DAY, lakes(soon('lake', at(20), { topRank: 10 }))]));

    await pick(user, 'Status', /^Later/);
    expect(shown().map(([title]) => title)).toEqual([
      'This afternoon 1 game',
      'This evening 3 games',
      'Late night 1 game',
      'Time TBD 1 game',
    ]);
    await pick(user, 'Status', /^Live/);
    expect(shown()).toEqual([['On now 2 games', ['live1', 'live2']]]);
    await pick(user, 'Status', /^Final/);
    expect(section()).toBeNull();

    await pick(user, 'Status', /^All/);
    await pick(user, 'League or conference', /^Lakes$/);
    expect(shown()).toEqual([['This evening 1 game', ['lake']]]);
    await pick(user, 'League or conference', /^All$/);
    await pick(user, 'Sport', /^NBA, /);
    expect(shown()).toEqual([['This evening 1 game', ['seven']]]);
  });

  it('collapses, and stays collapsed next time', async () => {
    const user = userEvent.setup();
    const { unmount } = render(page(DAY));
    await user.click(screen.getByRole('button', { name: 'Collapse Recommended today' }));
    expect(document.getElementById('sec-today-body')).toHaveAttribute('hidden');
    unmount();
    render(page(DAY));
    expect(document.getElementById('sec-today-body')).toHaveAttribute('hidden');
    expect(screen.getByRole('button', { name: 'Expand Recommended today' })).toBeInTheDocument();
  });

  it('a card watches, selects, stars and opens the sheet like the other cards', async () => {
    const user = userEvent.setup();
    const onPlay = vi.fn();
    const onToggleTeam = vi.fn();
    render(page(DAY, { onPlay, onToggleTeam }));
    const live = within(list('On now'));
    await user.click(live.getByRole('button', { name: 'Watch live2 away at live2 home' }));
    expect(onPlay).toHaveBeenCalledWith([expect.objectContaining({ id: 'live2' })]);
    await user.click(live.getByRole('checkbox', { name: 'Select live2 away at live2 home' }));
    expect(screen.getByRole('region', { name: 'Selected games' })).toHaveTextContent('1 selected');
    await user.click(live.getByRole('button', { name: 'Favorite live2 home' }));
    expect(onToggleTeam).toHaveBeenCalledWith(expect.objectContaining({ id: 'live2-h' }));
    await user.click(within(list('This evening')).getByRole('button', { name: 'Open six away at six home' }));
    expect(screen.getByRole('dialog', { name: 'six away at six home' })).toBeInTheDocument();
  });

  it('says Watching on a game already on a tile, and Finding on the one looked up', () => {
    const open = [{ index: 0, gameId: 'live1', sourceId: 's1', label: 'HLS stream' }];
    render(page(DAY, { open, pendingId: 'live2' }));
    const live = within(list('On now'));
    expect(live.getByRole('button', { name: 'Watching live1 away at live1 home' })).toBeInTheDocument();
    expect(
      live.getByRole('button', { name: 'Finding a stream for live2 away at live2 home' }),
    ).toBeDisabled();
  });
});
