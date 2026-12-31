import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../bridge';
import { DAY_LIST_CAP } from '../../lib/liveConfig';
import { game, snapshot, tile } from '../../test/fixtures';
import type { GameView } from '../../types';
import { Home } from './Home';

const noop = () => undefined;
/** Local time on Wed Dec 23, 2026. The engine clock is 3:00 PM. */
const at = (hour: number, minute = 0, day = 23) => new Date(2026, 11, day, hour, minute).getTime();
const NOW = at(15);

const named = (id: string, over: Partial<GameView> = {}): GameView =>
  game(id, {
    away: { id: `${id}-a`, abbr: id.toUpperCase(), name: `${id} away`, color: '#123456', rank: null },
    home: { id: `${id}-h`, abbr: 'HOM', name: `${id} home`, color: '#654321', rank: null },
    redZone: false,
    startsAt: at(13),
    ...over,
  });
const soon = (id: string, startsAt: number | null, over: Partial<GameView> = {}) =>
  named(id, { status: 'scheduled', period: 0, clockLabel: 'PRE', situationLabel: '', startsAt, ...over });

type HomeProps = Parameters<typeof Home>[0];
const page = (games: GameView[], { now = NOW, ...over }: Partial<HomeProps> & { now?: number } = {}) => (
  <Home
    snap={snapshot({ games, now, tiles: [tile(0, 'none', { source: null })] })}
    settings={DEFAULT_SETTINGS}
    shown={[]}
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
  />
);

const section = () => screen.queryByRole('region', { name: /^Recommended today/ });
const list = (name: string) => within(section()!).getByRole('region', { name });
const shown = () =>
  within(section()!)
    .getAllByRole('region')
    .map((r) => [
      within(r).getByRole('heading', { level: 3 }).textContent,
      within(r)
        .getAllByRole('button', { name: /^Details for / })
        .map((b) => b.textContent!.replace(/^Details for (.*)–HOM: .*$/, '$1')),
    ]);
const pick = async (user: ReturnType<typeof userEvent.setup>, group: string, name: RegExp) =>
  user.click(within(screen.getByRole('group', { name: group })).getByRole('button', { name }));

const DAY = [
  named('final', { status: 'final', topRank: 2 }),
  named('live2', { topRank: 5 }),
  named('live1', { topRank: 1, status: 'delayed' }),
  soon('nine', at(21, 30), { topRank: 9 }),
  soon('seven', at(19), { topRank: 3, sport: 'hockey' }),
  soon('six', at(18), { topRank: 7 }),
  soon('tbd', null, { sport: 'soccer' }),
  soon('dropped', at(19), { offBoard: true }),
  named('ppd', { status: 'postponed' }),
];

describe('Recommended today on the phone', () => {
  beforeEach(() => localStorage.clear());

  it('lists the best games for now and each later part of the day, in the core’s order', () => {
    render(page(DAY));
    expect(shown()).toEqual([
      ['On now 2 games', ['LIVE1', 'LIVE2']],
      ['This evening 2 games', ['SEVEN', 'SIX']],
      ['Late night 1 game', ['NINE']],
      ['Time TBD 1 game', ['TBD']],
    ]);
    // Under the hero and your teams (ez-067), and the rest of the page below it.
    const after = (el: Element) => section()!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(after(screen.getByRole('article', { name: /^Featured: / }))).toBeFalsy();
    expect(after(document.getElementById('m-sec-teams')!)).toBeFalsy();
    expect(after(document.getElementById('m-sec-channels')!)).toBeTruthy();
    // All games is its own view, one tap away.
    expect(document.getElementById('m-sec-games')).toBeNull();
    expect(within(section()!).getByRole('button', { name: 'All games' })).toHaveClass('m-btn');
  });

  it('leaves the featured game as it was, and there is no Worth a look (ez-029)', () => {
    render(page([named('a', { topRank: 2 }), named('b', { topRank: 1 })]));
    expect(screen.getByRole('article', { name: /^Featured: B–/ })).toBeInTheDocument();
    expect(screen.queryByText(/Worth a look/)).toBeNull();
    expect(document.getElementById('m-sec-worth')).toBeNull();
    expect(shown()).toEqual([['On now 2 games', ['B', 'A']]]);
  });

  it('uses the engine clock: last night’s late games until 6:00 AM, then the new day', () => {
    const games = [
      soon('late', at(1, 30, 24)),
      soon('noon', at(12, 0, 24)),
      named('on', { startsAt: at(22) }),
    ];
    const { rerender } = render(page(games, { now: at(0, 40, 24) }));
    expect(shown()).toEqual([
      ['On now 1 game', ['ON']],
      ['Late night 1 game', ['LATE']],
    ]);
    rerender(page([games[1]!], { now: at(6, 0, 24) }));
    expect(shown()).toEqual([['This afternoon 1 game', ['NOON']]]);
  });

  it('gives its place to the first of all games when nothing is on or still to come', async () => {
    const user = userEvent.setup();
    const { rerender } = render(page([]));
    expect(section()).toBeNull();
    expect(screen.queryByRole('region', { name: /^All games/ })).toBeNull();
    const over = Array.from({ length: 6 }, (_, i) => named(`f${i}`, { status: 'final', topRank: i }));
    rerender(page(over));
    expect(section()).toBeNull();
    const some = screen.getByRole('region', { name: /^All games ?6$/ });
    expect(within(some).getAllByRole('button', { name: /^Box score for / })).toHaveLength(4);
    await user.click(within(some).getByRole('button', { name: 'See all games' }));
    expect(screen.getByRole('heading', { level: 1, name: 'All games' })).toBeInTheDocument();
  });

  it('puts NFL games ahead of other leagues', () => {
    render(
      page([
        soon('nba', at(19), { topRank: 1, sport: 'basketball' }),
        soon('nfl', at(19), { topRank: 2, sport: 'pro_football' }),
      ]),
    );
    expect(shown()).toEqual([['This evening 2 games', ['NFL', 'NBA']]]);
  });

  it('caps a list, and orders by start time when the snapshot has no places', () => {
    const n = DAY_LIST_CAP.phone + 2;
    render(page(Array.from({ length: n }, (_, i) => soon(`g${i}`, at(20, 30 - i)))));
    const first = Array.from({ length: DAY_LIST_CAP.phone }, (_, i) => `G${n - 1 - i}`);
    expect(shown()).toEqual([[`This evening ${DAY_LIST_CAP.phone} of ${n} games`, first]]);
  });

  it('has every game of a starred team, however full the list is (ez-078)', () => {
    const n = DAY_LIST_CAP.phone + 3;
    const nfl = Array.from({ length: n }, (_, i) =>
      soon(`nfl${i}`, at(19), { topRank: i + 5, sport: 'pro_football' }),
    );
    const games = [...nfl, soon('mine', at(18), { topRank: 1, sport: 'hockey' })];
    const favoriteTeams = [{ id: 'mine-a', name: 'mine away', abbr: 'MINE', sport: 'hockey' }];
    const title = `This evening ${DAY_LIST_CAP.phone} of ${n + 1} games`;
    const abbrs = (count: number) => nfl.slice(0, count).map((g) => g.away.abbr);
    const { rerender } = render(page(games));
    expect(shown()).toEqual([[title, abbrs(DAY_LIST_CAP.phone)]]);
    rerender(page(games, { settings: { ...DEFAULT_SETTINGS, favoriteTeams } }));
    expect(shown()).toEqual([[title, [...abbrs(DAY_LIST_CAP.phone - 1), 'MINE']]]);
    expect(document.getElementById('m-sec-teams')).toHaveTextContent('mine away');
  });

  it('follows the sport chips; the status list belongs to All games', async () => {
    const user = userEvent.setup();
    render(page(DAY));
    await user.click(screen.getByRole('button', { name: 'All games' }));
    await pick(user, 'Status', /^Final$/);
    await user.click(screen.getByRole('button', { name: 'Back to Live' }));
    expect(shown()).toHaveLength(4);
    await pick(user, 'Sport', /^NHL$/);
    expect(shown()).toEqual([['This evening 1 game', ['SEVEN']]]);
  });

  it('a card has one button; its menu selects and stars, and a tap on it opens the game page (ez-033)', async () => {
    const user = userEvent.setup();
    const onPlay = vi.fn();
    const onFind = vi.fn();
    const onToggleTeam = vi.fn();
    const option = { on: false, toggle: vi.fn() };
    const startAdds = {
      option: (g: GameView) => (g.status === 'scheduled' ? option : null),
      note: () => null,
    };
    render(page(DAY, { onPlay, onFind, onToggleTeam, startAdds }));
    const live = within(list('On now'));
    await user.click(live.getByRole('button', { name: 'Watch LIVE2–HOM, auto-find a stream' }));
    expect(onPlay).toHaveBeenCalledWith(expect.objectContaining({ id: 'live2' }));
    expect(onFind).not.toHaveBeenCalled();
    const menu = async (name: RegExp) => {
      await user.click(live.getByRole('button', { name: 'More for LIVE2–HOM' }));
      return within(screen.getByRole('dialog', { name: 'More for LIVE2–HOM' })).getByRole('button', { name });
    };
    await user.click(await menu(/^Select for Multiview/));
    expect(screen.getByRole('region', { name: 'Selected games' })).toHaveTextContent('1selected');
    await user.click(await menu(/^Favorite live2 home/));
    expect(onToggleTeam).toHaveBeenCalledWith(expect.objectContaining({ id: 'live2-h' }));
    await user.keyboard('{Escape}');
    const six = within(list('This evening'));
    await user.click(six.getByRole('button', { name: /^Add feed at game start: SIX–HOM, / }));
    expect(option.toggle).toHaveBeenCalledOnce();
    await user.click(six.getByRole('button', { name: /^Details for SIX–HOM: ?six away at six home$/ }));
    const sheet = screen.getByRole('dialog', { name: 'six away at six home' });
    await user.click(within(sheet).getByRole('button', { name: 'Add at game start' }));
    expect(option.toggle).toHaveBeenCalledTimes(2);
  });

  it('shows Adds at start on a marked game', () => {
    const startAdds = { option: () => ({ on: true, toggle: noop }), note: () => null };
    render(page([soon('six', at(18))], { startAdds }));
    expect(within(list('This evening')).getByText('Adds at start')).toBeInTheDocument();
  });
});
