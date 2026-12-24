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
    onWatch={noop}
    onMultiview={noop}
    onSources={noop}
    onSettings={noop}
    onRetry={noop}
    onTile={noop}
    onAdd={noop}
    onFind={noop}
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
        .map((b) => b.getAttribute('aria-label')!.replace(/^Details for (.*)–HOM$/, '$1')),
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
    const after = (id: string) =>
      section()!.compareDocumentPosition(document.getElementById(id)!) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(after('m-sec-teams')).toBeFalsy();
    expect(after('m-sec-games')).toBeTruthy();
  });

  it('leaves the featured game and Worth a look as they were', () => {
    render(page([named('a', { topRank: 2 }), named('b', { topRank: 1 })]));
    expect(screen.getByRole('article', { name: /^Featured: B–/ })).toBeInTheDocument();
    const worth = screen.getByRole('region', { name: /Worth a look/ });
    expect(
      within(worth)
        .getAllByText(/^Details for /)
        .map((el) => el.textContent),
    ).toEqual(['Details for a away at a home']);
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

  it('is not there, nor its jump link, when nothing is on or still to come', () => {
    const jump = () => screen.queryByRole('button', { name: 'Recommended today' });
    const { rerender } = render(page([]));
    expect(section()).toBeNull();
    expect(jump()).toBeNull();
    rerender(page([named('over', { status: 'final', topRank: 1 })]));
    expect(section()).toBeNull();
    rerender(page(DAY));
    expect(jump()).toBeInTheDocument();
  });

  it('caps a list, and orders by start time when the snapshot has no places', () => {
    const n = DAY_LIST_CAP.phone + 2;
    render(page(Array.from({ length: n }, (_, i) => soon(`g${i}`, at(20, 30 - i)))));
    const first = Array.from({ length: DAY_LIST_CAP.phone }, (_, i) => `G${n - 1 - i}`);
    expect(shown()).toEqual([[`This evening ${DAY_LIST_CAP.phone} of ${n} games`, first]]);
  });

  it('follows the sport and status chips', async () => {
    const user = userEvent.setup();
    render(page(DAY));
    await pick(user, 'Status', /^Live/);
    expect(shown()).toEqual([['On now 2 games', ['LIVE1', 'LIVE2']]]);
    await pick(user, 'Status', /^Final/);
    expect(section()).toBeNull();
    await pick(user, 'Status', /^All/);
    await pick(user, 'Sport', /^NHL$/);
    expect(shown()).toEqual([['This evening 1 game', ['SEVEN']]]);
  });

  it('a card finds a stream, selects, stars and opens the sheet like the other cards', async () => {
    const user = userEvent.setup();
    const onFind = vi.fn();
    const onToggleTeam = vi.fn();
    const option = { on: false, toggle: vi.fn() };
    const startAdds = {
      option: (g: GameView) => (g.status === 'scheduled' ? option : null),
      note: () => null,
    };
    render(page(DAY, { onFind, onToggleTeam, startAdds }));
    const live = within(list('On now'));
    await user.click(live.getByRole('button', { name: 'Find a stream for LIVE2–HOM' }));
    expect(onFind).toHaveBeenCalledWith(expect.objectContaining({ id: 'live2' }));
    await user.click(live.getByRole('checkbox', { name: 'Select live2 away at live2 home' }));
    expect(screen.getByRole('region', { name: 'Selected games' })).toHaveTextContent('1 selected');
    await user.click(live.getByRole('button', { name: 'Favorite live2 home' }));
    expect(onToggleTeam).toHaveBeenCalledWith(expect.objectContaining({ id: 'live2-h' }));
    await user.click(within(list('This evening')).getByRole('button', { name: 'Details for SIX–HOM' }));
    const sheet = screen.getByRole('dialog', { name: 'six away at six home' });
    await user.click(within(sheet).getByRole('button', { name: 'Add at game start' }));
    expect(option.toggle).toHaveBeenCalledOnce();
  });

  it('shows Adds at start on a marked game', () => {
    const startAdds = { option: () => ({ on: true, toggle: noop }), note: () => null };
    render(page([soon('six', at(18))], { startAdds }));
    expect(within(list('This evening')).getByText('Adds at start')).toBeInTheDocument();
  });
});
