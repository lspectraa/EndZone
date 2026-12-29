import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bridge } from '../bridge/types';
import { kickoffLabel } from '../lib/format';
import { matchup, playedDetail, pregameDetail } from '../test/details';
import { game } from '../test/fixtures';
import type { GameDetail, GameView, NewsCard } from '../types';
import { Home } from './Home';

const noop = () => undefined;
const NAME = 'Coldwater Tech at Ironwood State';
// The page drops a start that has passed, so the next hour is always ahead.
const soon = (over: Partial<GameView> = {}) =>
  game('g', {
    status: 'scheduled',
    startsAt: Date.now() + 3600_000,
    awayScore: 0,
    homeScore: 0,
    period: 0,
    clockLabel: 'PRE',
    situationLabel: '',
    homeWp: null,
    possession: null,
    redZone: false,
    broadcasts: ['Harbor Network'],
    ...over,
  });
const other = (id: string, over: Partial<GameView> = {}) =>
  soon({
    id,
    away: { id: `${id}a`, abbr: 'NRD', name: 'North Ridge', color: '#123456', rank: null },
    home: { id: `${id}h`, abbr: 'SVL', name: 'Southvale', color: '#654321', rank: null },
    ...over,
  });
const headline: NewsCard = {
  id: 'n',
  source: 'ESPN',
  builtin: true,
  headline: 'A headline',
  at: 1_000,
  image: null,
  sport: 'college_football',
  teams: [],
  gameId: null,
  yourTeam: false,
  onTile: null,
  alsoIn: 0,
};

async function show(
  games: GameView[],
  detail: GameDetail | null = pregameDetail(),
  over: Partial<Parameters<typeof Home>[0]> = {},
) {
  const gameDetail = vi.fn((id: string) => Promise.resolve(detail && { ...detail, gameId: id }));
  const props = {
    games,
    onPlay: vi.fn(),
    onWatch: noop,
    bridge: { gameDetail } as unknown as Bridge,
    ...over,
  };
  const view = render(<Home {...props} />);
  await act(async () => undefined);
  return { gameDetail, props, view, user: userEvent.setup() };
}

describe('the top event before it starts (ez-023)', () => {
  beforeEach(() => localStorage.clear());

  it('leads Live with its start, records and matchup when nothing is on', async () => {
    await show([soon()], pregameDetail(), { news: [headline] });
    const hero = screen.getByRole('article', { name: `Up next: ${NAME}` });
    expect(hero.querySelector('time')).toHaveAttribute('datetime');
    expect(hero).toHaveTextContent('Coldwater Tech 9-3Ironwood State 8-4');
    // Its numbers are open until it starts. The stadium stays on the banner.
    expect(hero.querySelector('.bb-venue')).toHaveTextContent('Ironwood Field · Ironwood, NA');
    expect(document.getElementById('hero-numbers')).not.toHaveTextContent('Ironwood Field · Ironwood, NA');
    expect(hero.querySelector('.bb-situ')).toBeNull();
    expect(hero).not.toHaveTextContent('Harbor Network');
    // Nothing that only a game in play has.
    expect(hero.querySelector('.bb-score, .sbar, .fwp')).toBeNull();
    expect(hero).not.toHaveTextContent(/Tied|PRE|TBD|–/);
    const panel = screen.getByRole('region', { name: 'Matchup' });
    expect(
      within(panel).getByRole('img', { name: 'Win 31-17 vs SDT, Loss 20-13 @ OAK' }),
    ).toBeInTheDocument();
    expect(panel).toHaveTextContent('Points per game');
    expect(panel).toHaveTextContent('IWS −6.5 · O/U 47.5 Example Sportsbook');
    expect(panel).toHaveTextContent('28°F · Light snow · Gusts 21 mph');
    expect(panel).toHaveTextContent('CWT Pat Placeholder (Questionable), Drew Demo (Out) +1');
    expect(panel).toHaveTextContent('IWS None listed');
    // The headlines keep their place under a hero.
    expect(screen.getByRole('heading', { name: 'Headlines' })).toBeInTheDocument();
  });

  it('keeps its actions: add at the start, the menu and the game page; it can’t be watched yet (ez-035)', async () => {
    const toggle = vi.fn();
    const startAdds = { option: () => ({ on: false, toggle }), note: () => null };
    const { user, props } = await show([soon()], pregameDetail(), { startAdds: startAdds as never });
    const hero = within(screen.getByRole('article', { name: `Up next: ${NAME}` }));
    const starts = hero.getByRole('button', { name: /^Starts .*: Coldwater Tech at Ironwood State$/ });
    expect(starts).toBeDisabled();
    expect(starts).toHaveTextContent(`Starts ${kickoffLabel(props.games[0]!.startsAt)}`);
    await user.click(starts);
    expect(props.onPlay).not.toHaveBeenCalled();
    expect(hero.queryByRole('button', { name: `Watch ${NAME}` })).toBeNull();
    expect(hero.queryByRole('checkbox')).toBeNull();
    await user.click(hero.getByRole('button', { name: 'Add at game start' }));
    expect(toggle).toHaveBeenCalled();
    await user.pointer({ keys: '[MouseRight]', target: document.querySelector('.feat.billboard')! });
    const menu = screen.getByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: 'Watch' })).toBeNull();
    expect(within(menu).getByRole('menuitem', { name: 'Add at game start' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: `Full matchup: ${NAME}` }));
    expect(screen.getByRole('dialog', { name: NAME })).toBeInTheDocument();
  });

  it.each([
    ['at its start, before the feed says it is on', { startsAt: Date.now() - 1000 }],
    ['with no start time in the feed', { startsAt: undefined }],
  ])('can be watched and selected %s', async (_, over) => {
    const { user, props } = await show([soon(over)]);
    const hero = within(screen.getByRole('article', { name: `Up next: ${NAME}` }));
    await user.click(hero.getByRole('button', { name: `Watch ${NAME}` }));
    expect(props.onPlay).toHaveBeenCalledWith([props.games[0]]);
    await user.click(hero.getByRole('checkbox', { name: `Select ${NAME}` }));
    expect(screen.getByRole('region', { name: 'Selected games' })).toBeInTheDocument();
  });

  it('stays compact and quiet without matchup info', async () => {
    await show([soon({ startsAt: undefined })], null);
    const hero = screen.getByRole('article', { name: `Up next: ${NAME}` });
    expect(hero.querySelector('time')).toBeNull();
    expect(hero).not.toHaveTextContent(/TBD/);
    expect(screen.queryByRole('region', { name: 'Matchup' })).toBeNull();
    expect(screen.getByText('Stats show up here when the feed has them.')).toBeInTheDocument();
  });

  it('shows records alone beside the names, with no empty matchup', async () => {
    const only = matchup({
      form: [[], []],
      seasonStats: [],
      seasonLeaders: [],
      injuries: null,
      line: null,
      weather: null,
      series: null,
    });
    await show([soon()], pregameDetail({ matchup: only }));
    expect(screen.getByRole('article', { name: /^Up next/ })).toHaveTextContent('9-3');
    expect(screen.queryByRole('region', { name: 'Matchup' })).toBeNull();
  });

  it('is the best-placed game, and the filters narrow it', async () => {
    const { user } = await show([soon({ topRank: 2 }), other('b', { topRank: 1, sport: 'basketball' })]);
    expect(screen.getByRole('article', { name: /^Up next/ })).toHaveAccessibleName(
      /North Ridge at Southvale/,
    );
    await user.click(screen.getByRole('button', { name: /^NCAA Football/ }));
    expect(screen.getByRole('article', { name: /^Up next/ })).toHaveAccessibleName(`Up next: ${NAME}`);
  });

  it('gives way to any game that is on, with its numbers a press away', async () => {
    const { user } = await show([other('later', { topRank: 1 }), game('g', { topRank: 2 })], playedDetail());
    const hero = screen.getByRole('article', { name: `Top pick: ${NAME}` });
    expect(hero.querySelector('.bb-score .score.a')).toHaveTextContent('17');
    expect(hero.querySelector('.bb-score .score.h')).toHaveTextContent('20');
    expect(hero.querySelector('.bb-clock')).toBeTruthy();
    expect(hero.querySelector('time')).toBeNull();
    expect(hero).not.toHaveTextContent('9-3');
    await user.click(screen.getByRole('button', { name: 'Numbers' }));
    expect(document.querySelector('#hero-numbers [data-clock]')).toBeNull();
    const panel = screen.getByRole('region', { name: 'Stats' });
    expect(panel).toHaveTextContent('The game in numbers');
    expect(panel).not.toHaveTextContent('Recent results');
    expect(screen.queryByRole('region', { name: 'Matchup' })).toBeNull();
  });

  it.each([
    { status: 'intermission', sport: 'hockey' },
    { status: 'halftime' },
    { breakState: 'break' },
  ] as const)('leaves the pause line out of the numbers (%o)', async (over) => {
    const { user } = await show([game('g', over)], playedDetail());
    await user.click(screen.getByRole('button', { name: 'Numbers' }));
    const numbers = document.getElementById('hero-numbers');
    expect(numbers).toHaveTextContent('The game in numbers');
    expect(numbers?.querySelector('.sbar')).toBeNull();
    expect(numbers).not.toHaveTextContent(/back when play resumes|Commercial/);
  });

  it('never leads with a final: with none left to start the headlines are back', async () => {
    await show([game('g', { status: 'final', clockLabel: 'FINAL' })], null, { news: [headline] });
    expect(document.querySelector('.hero-card')).toBeNull();
    expect(screen.getByText('A headline')).toBeInTheDocument();
  });

  it('asks for the hero’s summary only, and lets an open page have the one the shell follows', async () => {
    const { gameDetail, user, view, props } = await show([soon({ topRank: 1 }), other('b', { topRank: 2 })]);
    expect(gameDetail.mock.calls).toEqual([['g']]);
    await user.click(screen.getAllByRole('button', { name: 'Open North Ridge at Southvale' })[0]!);
    expect(gameDetail.mock.calls).toEqual([['g'], ['b']]);
    view.rerender(<Home {...props} detailRev={1} />);
    await act(async () => undefined);
    expect(gameDetail.mock.calls.slice(2)).toEqual([['b']]);
    await user.keyboard('{Escape}');
    expect(gameDetail.mock.calls.at(-1)).toEqual(['g']);
  });

  it('asks for a soccer game that is on so the banner can show the stadium; its panel stays the board’s list', async () => {
    const list: [string, string, string][] = [['Shots', '9', '11']];
    const { gameDetail, user } = await show(
      [game('g', { sport: 'soccer', teamStats: list })],
      playedDetail(),
    );
    await waitFor(() => expect(gameDetail).toHaveBeenCalled());
    expect(screen.getByRole('article').querySelector('.bb-venue')).toHaveTextContent(
      'Ironwood Field · Ironwood, NA',
    );
    await user.click(screen.getByRole('button', { name: 'Numbers' }));
    expect(screen.getByRole('region', { name: 'Stats' })).toHaveTextContent('9Shots11');
  });
});

describe('the game page on Live', () => {
  beforeEach(() => localStorage.clear());

  it('draws the app’s top bar, and says it is gone when Live goes with it open', async () => {
    const onSheetChange = vi.fn();
    const { user, view } = await show([soon()], pregameDetail(), {
      onSheetChange,
      pageBar: ({ controls }) => <header>The app’s bar{controls}</header>,
    });
    expect(onSheetChange).toHaveBeenLastCalledWith(false);
    await user.click(screen.getAllByRole('button', { name: `Open ${NAME}` })[0]!);
    expect(within(screen.getByRole('dialog', { name: NAME })).getByText('The app’s bar')).toBeInTheDocument();
    expect(onSheetChange).toHaveBeenLastCalledWith(true);
    // Watching, or a tab in that bar, leaves Live with the page still open.
    view.unmount();
    expect(onSheetChange).toHaveBeenLastCalledWith(false);
  });

  it('follows its game on the board: start, score and final', async () => {
    const { user, view, props } = await show([soon()]);
    await user.click(screen.getAllByRole('button', { name: `Open ${NAME}` })[0]!);
    const sheet = screen.getByRole('dialog', { name: NAME });
    expect(sheet).toHaveTextContent('Upcoming');
    view.rerender(<Home {...props} games={[game('g', { awayScore: 3, homeScore: 0 })]} />);
    expect(sheet).toHaveTextContent('Live');
    expect(sheet.querySelector('.mu-score')).toHaveTextContent('3–');
    view.rerender(<Home {...props} games={[game('g', { status: 'final', awayScore: 24, homeScore: 21 })]} />);
    expect(sheet.querySelector('.mu-state')).toHaveTextContent('Final');
    expect(sheet.querySelector('.mu-score')).toHaveTextContent('24–');
  });
});
