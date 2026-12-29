import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Bridge } from '../../bridge/types';
import { goBack } from '../../lib/backStack';
import { moveFocus } from '../../lib/input/focusNav';
import { matchup, playedDetail, pregameDetail } from '../../test/details';
import { baseballGame, game } from '../../test/fixtures';
import type { GameDetail, GameView, Sport, TileScore } from '../../types';
import { TopBar } from '../TopBar';
import { GameSheet, type PageBar } from './GameSheet';

const NAME = 'Coldwater Tech at Ironwood State';
const NOW = new Date(2026, 11, 23, 12).getTime();
const soon = (over: Partial<GameView> = {}) =>
  game('g', {
    status: 'scheduled',
    startsAt: new Date(2026, 11, 23, 19, 5).getTime(),
    awayScore: 0,
    homeScore: 0,
    period: 0,
    clockLabel: 'PRE',
    situationLabel: '',
    homeWp: null,
    possession: null,
    broadcasts: ['Harbor Network'],
    ...over,
  });

async function show(
  g: GameView,
  detail: GameDetail | null | Promise<GameDetail | null>,
  over: Partial<Parameters<typeof GameSheet>[0]> = {},
) {
  const bridge = { gameDetail: vi.fn(() => Promise.resolve(detail)) } as unknown as Bridge;
  const props = {
    game: g,
    watching: false,
    pending: false,
    channel: null,
    pinned: false,
    onClose: vi.fn(),
    onPlay: vi.fn(),
    onGoWatch: vi.fn(),
    onPin: null,
    bridge,
    now: NOW,
    ...over,
  };
  const user = userEvent.setup();
  const view = render(<GameSheet {...props} />);
  await act(async () => undefined);
  const sheet = screen.getByRole('dialog', { name: NAME });
  return { props, user, sheet, view, bridge };
}

/** The cards by title, in reading order. */
const titles = (root: ParentNode) => [...root.querySelectorAll('.mu-sec h3')].map((el) => el.textContent);
const sections = (sheet: HTMLElement) => titles(sheet).filter((name) => name !== 'Director');
/** The cards of each column or cell of the rows with this class. */
const cells = (sheet: HTMLElement, row: string) =>
  [...sheet.querySelectorAll(`.gp-desk > ${row}`)].map((el) =>
    [...el.children].map((cell) =>
      cell.matches('.mu-sec') ? [cell.querySelector('h3')?.textContent] : titles(cell),
    ),
  );

const PLACEHOLDERS = /TBD|N\/A|—|undefined|NaN|null|\[object/;

describe('the game page before the start', () => {
  it('is the matchup: teams, records, start, place, then each part the feed sent', async () => {
    const { sheet } = await show(soon(), pregameDetail());
    expect(sheet).toHaveTextContent('Upcoming');
    expect(sheet).toHaveTextContent('9-34-2 away');
    expect(sheet).toHaveTextContent('8-45-1 home');
    expect(sheet.querySelector('.mu-mid time')).toHaveTextContent(/7:05/);
    expect(sheet).toHaveTextContent('Harbor Bowl · Ironwood Field · Ironwood, NA');
    expect(sheet).toHaveTextContent('Harbor Network');
    // The wide column, then the side one. The weather and the series are rows of the line's card.
    expect(cells(sheet, '.gp-split')).toEqual([
      [
        ['Recent results', 'Season stats', 'Season leaders'],
        ['Betting line', 'Injuries', 'Director'],
      ],
    ]);
    const part = (name: string) => within(sheet).getByRole('region', { name });
    expect(part('Recent results')).toHaveTextContent('Win 31-17 vs SDT');
    expect(part('Recent results')).toHaveTextContent('Tie 21-21 vs PNH');
    expect(part('Season stats')).toHaveTextContent('31.4Points per game27.0');
    expect(part('Season leaders')).toHaveTextContent('Alex Arm QB 2,104 YDS');
    expect(part('Betting line')).toHaveTextContent('Example Sportsbook');
    expect(part('Betting line')).toHaveTextContent('SpreadIWS −6.5');
    expect(part('Betting line')).toHaveTextContent('Total47.5');
    expect(part('Betting line')).toHaveTextContent('To winCWT +198 · IWS −240');
    expect(part('Betting line')).toHaveTextContent('Weather28°F · Light snow');
    expect(part('Betting line')).toHaveTextContent('WindGusts 21 mph');
    expect(part('Betting line')).toHaveTextContent('Rain or snow60%');
    expect(part('Betting line')).toHaveTextContent('Season seriesCWT leads series 1-0');
    expect(part('Injuries')).toHaveTextContent('Pat Placeholder · LT · AnkleQuestionable');
    expect(part('Injuries')).toHaveTextContent('Ironwood StateNone listed');
    // No score and no numbers of its own yet.
    expect(sheet.querySelector('.mu-score')).toBeNull();
    expect(within(sheet).queryByText('The game in numbers')).toBeNull();
    expect(sheet).not.toHaveTextContent(PLACEHOLDERS);
  });

  it('says what the time is for each sport, and the day', async () => {
    for (const [sport, word] of [
      ['basketball', 'Tip-off'],
      ['hockey', 'Puck drop'],
      ['baseball', 'First pitch'],
      ['soccer', 'Kickoff'],
    ] as const) {
      const { sheet, view } = await show(soon({ sport }), null);
      expect(sheet.querySelector('.mu-mid time small')).toHaveTextContent(`${word} · Today`);
      view.unmount();
    }
    const later = await show(soon({ startsAt: new Date(2026, 11, 26, 13).getTime() }), null);
    expect(later.sheet.querySelector('.mu-mid time small')).toHaveTextContent(/^Kickoff · Sat, Dec 26$/);
  });

  it('gives the weather and the series cards of their own when there is no line', async () => {
    const { sheet } = await show(soon(), pregameDetail({ matchup: matchup({ line: null }) }));
    expect(cells(sheet, '.gp-split')[0]?.[1]).toEqual(['Weather', 'Injuries', 'Season series', 'Director']);
    expect(within(sheet).getByRole('region', { name: 'Weather' })).toHaveTextContent(
      '28°FLight snowGusts 21 mph60% chance of rain or snow',
    );
    expect(within(sheet).getByRole('region', { name: 'Season series' })).toHaveTextContent(
      'CWT leads series 1-0',
    );
  });

  it('with only results: they sit beside the director, with no empty card and no "nothing" line', async () => {
    const only = matchup({
      seasonStats: [],
      seasonLeaders: [],
      injuries: null,
      line: null,
      weather: null,
      series: null,
    });
    const { sheet } = await show(soon(), pregameDetail({ matchup: only }));
    expect(cells(sheet, '.gp-split')).toEqual([[['Recent results'], ['Director']]]);
    expect(sheet).not.toHaveTextContent('The feed has no matchup info');
    expect(sheet.querySelector('.gp-even')).toBeNull();
    for (const card of sheet.querySelectorAll('.mu-sec')) {
      expect(card.lastElementChild).not.toHaveClass('mu-top');
      expect(card.lastElementChild).not.toBeEmptyDOMElement();
    }
  });

  it('claims five games only when both teams have five', async () => {
    const five = Array.from({ length: 6 }, (_, i) => ({
      result: 'W',
      score: `2${i}-10`,
      opponent: 'vs SDT',
      at: Date.UTC(2026, 11, 20 - i),
    }));
    const { sheet, view } = await show(soon(), pregameDetail({ matchup: matchup({ form: [five, five] }) }));
    const results = () => within(screen.getByRole('dialog')).getByRole('region', { name: 'Recent results' });
    expect(results()).toHaveTextContent('Last 5 games');
    expect(within(results()).getAllByRole('listitem')).toHaveLength(10);
    view.unmount();
    await show(soon(), pregameDetail());
    expect(results()).toHaveTextContent('Recent form');
    expect(sheet).not.toBeInTheDocument();
  });

  it('draws a bar only where the two values compare', async () => {
    const { sheet } = await show(soon(), pregameDetail());
    const rows = within(within(sheet).getByRole('region', { name: 'Season stats' })).getAllByRole('listitem');
    expect(rows.map((li) => li.querySelector('.mu-bar') != null)).toEqual([true, false]);
  });

  it('leaves out what is missing and says so once when there is nothing', async () => {
    const bare = matchup({
      records: [null, null],
      form: [[], []],
      seasonStats: [],
      seasonLeaders: [],
      injuries: null,
      line: null,
      weather: null,
      series: null,
      note: null,
    });
    const { sheet } = await show(
      soon({ startsAt: null, broadcasts: [] }),
      pregameDetail({ matchup: bare, venue: null }),
    );
    expect(
      within(sheet)
        .getAllByRole('region')
        .map((el) => el.textContent),
    ).toHaveLength(1); // Director
    expect(sheet).toHaveTextContent('The feed has no matchup info for this game yet.');
    expect(sheet.querySelector('time')).toBeNull();
    expect(sheet.querySelector('.mu-rec')).toBeNull();
    expect(sheet.querySelector('.mu-place')).toBeNull();
    expect(sheet).not.toHaveTextContent(PLACEHOLDERS);
  });

  it('shows one part on its own when that is all the board has', async () => {
    const only = matchup({
      records: [null, null],
      form: [[], []],
      seasonStats: [],
      seasonLeaders: [],
      injuries: null,
      weather: null,
      series: null,
      note: null,
      line: { source: null, spread: null, total: 47.5, awayPrice: null, homePrice: null, drawPrice: null },
    });
    const { sheet } = await show(soon(), pregameDetail({ matchup: only }));
    const line = within(sheet).getByRole('region', { name: 'Betting line' });
    expect(
      within(line)
        .getAllByRole('term')
        .map((el) => el.textContent),
    ).toEqual(['Total']);
    expect(cells(sheet, '.gp-split')).toEqual([[['Betting line'], ['Director']]]);
    expect(sheet).not.toHaveTextContent('The feed has no matchup info');
  });

  it('stays quiet while it loads, when the read fails, and with no answer', async () => {
    const { sheet, view } = await show(soon(), new Promise<null>(() => undefined));
    expect(sheet).toHaveTextContent('The feed has no matchup info for this game yet.');
    expect(within(sheet).getByRole('button', { name: 'Close game page' })).toBeEnabled();
    view.unmount();
    const failing = { gameDetail: vi.fn(() => Promise.reject(new Error('offline'))) } as unknown as Bridge;
    const again = await show(soon(), null, { bridge: failing });
    expect(within(again.sheet).queryByRole('alert')).toBeNull();
    expect(again.sheet).not.toHaveTextContent('offline');
  });

  it('starts from what the page behind it already has', async () => {
    const { sheet } = await show(soon(), new Promise<null>(() => undefined), { held: pregameDetail() });
    expect(within(sheet).getByRole('region', { name: 'Recent results' })).toBeInTheDocument();
  });

  it('is the matchup without a time for a postponed game', async () => {
    const { sheet } = await show(soon({ status: 'postponed' }), pregameDetail());
    expect(sheet.querySelector('.mu-mid')).toHaveTextContent('Postponed');
    expect(sheet.querySelector('.mu-mid time')).toBeNull();
    expect(sections(sheet)).toContain('Recent results');
  });
});

describe('the game page once it is on', () => {
  it('leads with the score, the situation and the numbers, then what still applies', async () => {
    const { sheet } = await show(game('g'), playedDetail());
    // The status is in the hero, not over it.
    expect(sheet.querySelector('.gp-hero .mu-pill')).toHaveTextContent('Live');
    expect(sheet.querySelector('.mu-score')).toHaveTextContent('Coldwater Tech 17–, Ironwood State 20');
    // The short field: the page writes the down and the ball, and the drawing's label says them too.
    const field = within(sheet).getByRole('img', { name: /ball/i });
    expect(field).toHaveClass('field-ind', 'bare');
    expect(field.querySelector('.plate-paper, .plate-ink, .plate-poss')).toBeNull();
    expect(sheet.querySelector('.mu-sits')).toHaveAttribute('aria-hidden', 'true');
    expect(within(sheet).getByRole('img', { name: 'Win probability CWT 65%, IWS 35%' })).toBeInTheDocument();
    expect(within(sheet).getByText('The game in numbers')).toBeInTheDocument();
    expect(within(sheet).getByText('Caption 4-yd run')).toBeInTheDocument();
    expect(cells(sheet, '.gp-even')).toEqual([[['Box score & team stats'], ['Leaders', 'Scoring plays']]]);
    expect(cells(sheet, '.gp-after')).toEqual([[['Recent results'], ['Pregame line', 'Director']]]);
    expect(cells(sheet, '.gp-rest')).toEqual([[['Season stats'], ['Injuries']]]);
    // The line is the one from before the start, and says so.
    expect(within(sheet).getByRole('region', { name: 'Pregame line' })).toBeInTheDocument();
    expect(within(sheet).queryByRole('region', { name: 'Betting line' })).toBeNull();
    expect(within(sheet).queryByRole('region', { name: 'Season leaders' })).toBeNull();
  });

  it('keeps the score to itself until the stream catches up', async () => {
    const { sheet } = await show(game('g', { scorePending: true }), playedDetail());
    expect(sheet.querySelector('.mu-score')).not.toHaveTextContent(/\d/);
    expect(within(sheet).queryByText('The game in numbers')).toBeNull();
    expect(within(sheet).queryByRole('img', { name: /Win probability/ })).toBeNull();
    expect(sheet.querySelector('.field-ind')).toBeNull();
    expect(sheet).toHaveTextContent('The score shows here once your stream catches up.');
    expect(sheet.querySelector('.mu-head')).not.toHaveTextContent(/17|20/);
    // The results from before this game give nothing away.
    expect(within(sheet).getByRole('region', { name: 'Recent results' })).toBeInTheDocument();
  });

  it('says the inning, outs and runners for baseball', async () => {
    const g = baseballGame('g', { away: game('g').away, home: game('g').home });
    const { sheet } = await show(g, null);
    expect(sheet).toHaveTextContent('bottom of the 8th, 1 out, 2 balls 1 strike, runners on 2nd and 3rd');
    expect(sheet).toHaveTextContent('Stats show up here when the feed has them.');
  });

  it('shows the scoreboard’s short list when there is no summary', async () => {
    const { sheet } = await show(game('g', { sport: 'soccer', teamStats: [['Shots', '9', '11']] }), null);
    expect(within(sheet).getByRole('region', { name: 'Team stats' })).toHaveTextContent('9Shots11');
    expect(sheet).not.toHaveTextContent('Stats show up here');
  });

  it('puts the first card from below beside numbers that have only one side', async () => {
    const { sheet } = await show(game('g'), playedDetail({ leaders: [], timeline: { kind: 'none' } }));
    expect(cells(sheet, '.gp-even')).toEqual([[['Box score & team stats'], ['Recent results']]]);
    expect(cells(sheet, '.gp-split')).toEqual([[['Pregame line'], ['Director']]]);
    expect(sections(sheet).filter((t) => t === 'Recent results')).toHaveLength(1);
  });

  it('has only what the feed sent for a live game with no summary and no matchup', async () => {
    const { sheet } = await show(game('g'), null);
    expect(titles(sheet)).toEqual(['Director']);
    expect(sheet).toHaveTextContent('Stats show up here when the feed has them.');
  });

  it('names the other sports’ scoring, and whose run it was', async () => {
    const runs = {
      kind: 'runs' as const,
      leadChanges: 6,
      ties: 4,
      runs: [
        {
          teamId: 'iws',
          pointsFor: 11,
          pointsAgainst: 2,
          startPeriod: '2',
          startClock: '7:40',
          endPeriod: '2',
          endClock: '4:12',
          away: 30,
          home: 41,
        },
      ],
    };
    const { sheet, view } = await show(game('g', { sport: 'basketball' }), playedDetail({ timeline: runs }));
    const card = within(sheet).getByRole('region', { name: 'Runs and lead changes' });
    expect(card).toHaveTextContent('Lead changes 6 · Ties 4');
    expect(within(card).getByRole('listitem')).toHaveTextContent('2 · 7:40–4:12IWS11–2');
    view.unmount();
    const empty = await show(
      game('g', { sport: 'hockey' }),
      playedDetail({ timeline: { kind: 'goals', goals: [] } }),
    );
    // No goals yet: no card for them.
    expect(titles(empty.sheet)).not.toContain('Goals');
  });

  it.each([
    [{ kind: 'reason', place: 1 }, 'First'],
    [{ kind: 'none' }, 'Not on the multiview, so the director has not ranked it.'],
  ])('says where the director has it: %o', async (want, words) => {
    const row = { gameId: 'g', tile: 0, total: 70, breakdown: {}, reason: 'close' } as unknown as TileScore;
    const { sheet } = await show(game('g'), playedDetail(), { scores: want.kind === 'reason' ? [row] : [] });
    const card = within(sheet).getByRole('region', { name: 'Director' });
    expect(card).toHaveTextContent(words);
    expect(card).toHaveTextContent('Rotation');
    expect(card).not.toHaveTextContent('70');
  });
});

describe('the game page after the final', () => {
  it('has the final score, the numbers and the results around it, and no injuries or weather', async () => {
    const { sheet } = await show(
      game('g', { status: 'final', clockLabel: 'FINAL', homeWp: null, situationLabel: '' }),
      playedDetail({ final: true }),
    );
    expect(sheet.querySelector('.gp-hero .mu-pill')).toHaveTextContent('Final');
    expect(sheet.querySelector('.mu-score')).toHaveTextContent('17–, Ironwood State 20');
    expect(within(sheet).getByRole('table')).toHaveTextContent('IWS1003720');
    expect(cells(sheet, '.gp-even')).toEqual([[['Box score & team stats'], ['Leaders', 'Scoring plays']]]);
    expect(cells(sheet, '.gp-after')).toEqual([[['Recent results'], ['Pregame line', 'Director']]]);
    // No injuries, weather or season stats: they say nothing new after it.
    expect(sheet.querySelector('.gp-rest')).toBeNull();
    const line = within(sheet).getByRole('region', { name: 'Pregame line' });
    expect(line).toHaveTextContent('Season seriesCWT leads series 1-0');
    expect(line).not.toHaveTextContent('Weather');
    expect(sheet).toHaveTextContent('9-3');
  });
});

describe.each<Sport>([
  'college_football',
  'pro_football',
  'basketball',
  'college_basketball',
  'hockey',
  'soccer',
  'baseball',
])('%s', (sport) => {
  it('has a page before, during and after, whatever the feed leaves out', async () => {
    for (const [g, watch] of [
      [soon({ sport }), /^Starts .*7:05/],
      [game('g', { sport, situationLabel: '' }), 'Watch'],
      [game('g', { sport, status: 'final' }), 'Watch'],
    ] as const) {
      const { sheet, view } = await show(g, null);
      expect(within(sheet).getByRole('button', { name: watch })).toBeInTheDocument();
      expect(sheet).not.toHaveTextContent(PLACEHOLDERS);
      view.unmount();
    }
  });
});

describe('what you can do on the game page', () => {
  it('watches, and goes to the tile once it is on', async () => {
    const { props, user, sheet, view } = await show(game('g'), playedDetail());
    expect(within(sheet).getByRole('button', { name: 'Watch' })).toHaveFocus();
    await user.click(within(sheet).getByRole('button', { name: 'Watch' }));
    expect(props.onPlay).toHaveBeenCalledWith(props.game);
    view.rerender(<GameSheet {...props} pending />);
    expect(screen.getByRole('button', { name: 'Finding a stream' })).toBeDisabled();
    view.rerender(<GameSheet {...props} watching />);
    await user.click(screen.getByRole('button', { name: 'Watching' }));
    expect(props.onGoWatch).toHaveBeenCalled();
  });

  it('opens before the start, with Watch off until then (ez-035)', async () => {
    const atStart = { on: false, toggle: vi.fn() };
    const { props, user, sheet, view } = await show(soon(), pregameDetail(), { atStart });
    // What can be done now has the focus, for a controller and the keyboard.
    expect(within(sheet).getByRole('button', { name: 'Add at game start' })).toHaveFocus();
    const starts = within(sheet).getByRole('button', { name: /^Starts .*7:05/ });
    expect(starts).toBeDisabled();
    await user.click(starts);
    expect(props.onPlay).not.toHaveBeenCalled();
    expect(within(sheet).queryByRole('button', { name: 'Watch' })).toBeNull();
    // The clock reaches the start with the page open; the feed may still say "scheduled".
    view.rerender(<GameSheet {...props} now={props.game.startsAt!} />);
    await user.click(within(sheet).getByRole('button', { name: 'Watch' }));
    expect(props.onPlay).toHaveBeenCalledWith(props.game);
  });

  it('can be watched when the feed gives no start time', async () => {
    const { sheet } = await show(soon({ startsAt: null }), pregameDetail());
    expect(within(sheet).getByRole('button', { name: 'Watch' })).toBeEnabled();
  });

  it('adds at the start, pins the channel and tells why a game was not added', async () => {
    const toggle = vi.fn();
    const onPin = vi.fn();
    const { user, sheet } = await show(soon(), pregameDetail(), {
      atStart: { on: false, toggle },
      atStartNote: 'It could not be added.',
      channel: {
        id: 'h',
        type: 'linear',
        name: 'Harbor Network',
        description: '',
        manifestUrl: 'https://example.invalid/h',
      },
      onPin,
    });
    const add = within(sheet).getByRole('button', { name: 'Add at game start' });
    expect(add).toHaveAccessibleDescription('Opens in a free tile when the game starts.');
    await user.click(add);
    expect(toggle).toHaveBeenCalled();
    const pin = within(sheet).getByRole('button', { name: 'Pin Harbor Network' });
    expect(pin).toHaveAttribute('aria-pressed', 'false');
    await user.click(pin);
    expect(onPin).toHaveBeenCalled();
    expect(sheet).toHaveTextContent('It could not be added.');
    expect(within(sheet).getByRole('region', { name: 'Director' })).toBeInTheDocument();
  });

  it('shows this game’s headline, before the start and in the numbers after', async () => {
    const card = {
      id: 'n',
      source: 'ESPN',
      builtin: true,
      headline: 'Coldwater Tech names its starter',
      at: 1,
      image: null,
      sport: 'college_football' as const,
      teams: [],
      gameId: 'g',
      yourTeam: false,
      onTile: null,
      alsoIn: 0,
    };
    const before = await show(soon(), pregameDetail(), { headlines: [card] });
    expect(within(before.sheet).getAllByText(card.headline)).toHaveLength(1);
    before.view.unmount();
    const after = await show(game('g'), playedDetail(), { headlines: [card] });
    expect(within(after.sheet).getAllByText(card.headline)).toHaveLength(1);
  });

  it('has every button in the hero, with the place, and no add before a start that has passed', async () => {
    const channel = {
      id: 'h',
      type: 'linear' as const,
      name: 'Harbor Network',
      description: '',
      manifestUrl: 'https://example.invalid/h',
    };
    const { sheet } = await show(game('g'), playedDetail(), { channel, onPin: vi.fn(), pinned: true });
    const strip = sheet.querySelector<HTMLElement>('.gp-hero .gp-act')!;
    expect(
      within(strip)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label') ?? b.textContent),
    ).toEqual(['Watch', 'Unpin Harbor Network']);
    expect(strip).toHaveTextContent('Harbor Bowl · Ironwood Field · Ironwood, NA');
    // It is in the hero as well: a screen reader hears it once.
    expect(strip.querySelector('.gp-place')).toHaveAttribute('aria-hidden', 'true');
  });

  it('starts on the way back when nothing can be done yet', async () => {
    const { sheet } = await show(soon(), pregameDetail());
    expect(within(sheet).getByRole('button', { name: 'Back to Live' })).toHaveFocus();
  });

  it('closes with Escape, both buttons and Back', async () => {
    const { props, user, sheet } = await show(soon(), pregameDetail());
    await user.keyboard('{Escape}');
    expect(props.onClose).toHaveBeenCalledTimes(1);
    await user.click(within(sheet).getByRole('button', { name: 'Close game page' }));
    expect(props.onClose).toHaveBeenCalledTimes(2);
    await user.click(within(sheet).getByRole('button', { name: 'Back to Live' }));
    expect(props.onClose).toHaveBeenCalledTimes(3);
    expect(goBack()).toBe(true);
    expect(props.onClose).toHaveBeenCalledTimes(4);
  });

  it('is the whole window: a modal page with no drawer and nothing behind it to click', async () => {
    const { sheet } = await show(soon(), pregameDetail());
    expect(sheet).toHaveAttribute('aria-modal', 'true');
    expect(sheet).toHaveClass('game-page');
    expect(sheet).not.toHaveClass('panel');
    expect(document.querySelector('.scrim')).toBeNull();
  });

  it('keeps the app’s own top bar, with the page’s two buttons in place of Panel, Sources and Settings', async () => {
    const [onWatch, onNews, closeWindow] = [vi.fn(), vi.fn(), vi.fn()];
    const bar: PageBar = (page) => (
      <TopBar
        mode="demo"
        sourceCount={3}
        onSources={vi.fn()}
        onSettings={vi.fn()}
        onWatch={onWatch}
        onNews={onNews}
        screen="home"
        railOpen
        onToggleRail={vi.fn()}
        titlebar="windows"
        onClose={closeWindow}
        {...page}
      />
    );
    const { props, user, sheet } = await show(game('g'), playedDetail(), { bar });
    const top = within(within(sheet).getByRole('banner'));
    for (const name of [/Panel/, /Sources/, /Settings/])
      expect(top.queryByRole('button', { name })).toBeNull();
    await user.click(top.getByRole('button', { name: 'Multiview' }));
    expect(onWatch).toHaveBeenCalled();
    await user.click(top.getByRole('button', { name: 'News' }));
    expect(onNews).toHaveBeenCalled();
    // Live is what is behind the page.
    await user.click(top.getByRole('button', { name: 'Live' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    // The window's own Close and the page's have different names.
    await user.click(top.getByRole('button', { name: 'Close' }));
    expect(closeWindow).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(top.getByRole('button', { name: 'Close game page' })).toBeInTheDocument();
  });
});

describe('walking the page with the arrow keys or a D-pad', () => {
  /** jsdom lays nothing out: the page much as it is drawn, two columns of cards under the buttons. */
  function lay(sheet: HTMLElement) {
    const place = (el: Element, left: number, top: number, w: number, h: number) => {
      el.getBoundingClientRect = () =>
        ({ left, top, right: left + w, bottom: top + h, width: w, height: h, x: left, y: top }) as DOMRect;
    };
    place(within(sheet).getByRole('button', { name: 'Back to Live' }), 1200, 14, 130, 30);
    place(within(sheet).getByRole('button', { name: 'Close game page' }), 1340, 14, 30, 30);
    place(within(sheet).getByRole('button', { name: 'Watch' }), 80, 200, 110, 32);
    sheet.querySelectorAll('.gp-split > .gp-col').forEach((col, c) => {
      [...col.querySelectorAll('.mu-sec')].forEach((el, i) =>
        place(el, 60 + c * 807, 260 + i * 200, c ? 513 : 795, 180),
      );
    });
  }
  const here = () => {
    const el = document.activeElement as HTMLElement;
    return el.getAttribute('aria-label') ?? el.querySelector('h3')?.textContent ?? el.textContent;
  };

  it('goes from Watch through every section, across the columns, and back up to the top bar', async () => {
    // At its start, before the feed says it is on: still the matchup page, and Watch is on.
    const { sheet } = await show(soon({ startsAt: NOW }), pregameDetail());
    lay(sheet);
    expect(here()).toBe('Watch');
    const seen: (string | null | undefined)[] = [];
    for (const dir of ['down', 'down', 'down'] as const) {
      moveFocus(dir, document.activeElement, { pad: true });
      seen.push(here());
    }
    expect(seen).toEqual(['Recent results', 'Season stats', 'Season leaders']);
    moveFocus('right', document.activeElement, { pad: true });
    expect(sheet.querySelectorAll('.gp-split > .gp-col')[1]).toContainElement(
      document.activeElement as HTMLElement,
    );
    for (let i = 0; i < 8; i += 1) moveFocus('up', document.activeElement, { pad: true });
    expect(here()).toMatch(/Back to Live|Close game page/);
    // It never leaves the page for the board behind it.
    expect(sheet).toContainElement(document.activeElement as HTMLElement);
  });

  it('reaches every section with Tab, each with a name', async () => {
    const { sheet } = await show(game('g'), playedDetail());
    const stops = [...sheet.querySelectorAll<HTMLElement>('[tabindex="0"]')];
    expect(stops.length).toBeGreaterThan(5);
    for (const el of stops) expect(el).toHaveAccessibleName();
  });
});

it('asks the shell for this game only', async () => {
  const { bridge } = await show(soon(), pregameDetail());
  await waitFor(() => expect(bridge.gameDetail).toHaveBeenCalledTimes(1));
  expect(bridge.gameDetail).toHaveBeenCalledWith('g');
});

describe('the game page opened from a moment (ez-056)', () => {
  it('starts at the scoring plays once the summary is there, and says Back', async () => {
    let arrive: (d: GameDetail | null) => void = () => undefined;
    const { props, user, sheet } = await show(
      game('g'),
      new Promise<GameDetail | null>((ok) => (arrive = ok)),
      {
        atPlays: true,
        backText: 'Back',
      },
    );
    expect(within(sheet).queryByRole('region', { name: 'Scoring plays' })).toBeNull();
    await act(async () => arrive(playedDetail()));
    const plays = within(sheet).getByRole('region', { name: 'Scoring plays' });
    expect(plays).toHaveFocus();
    // Once. After that the page is the viewer's.
    const back = within(sheet).getByRole('button', { name: 'Back' });
    back.focus();
    await act(async () => undefined);
    expect(back).toHaveFocus();
    await user.click(back);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('starts at the top everywhere else', async () => {
    const { sheet } = await show(game('g'), playedDetail());
    expect(within(sheet).getByRole('region', { name: 'Scoring plays' })).not.toHaveFocus();
    expect(within(sheet).getByRole('button', { name: 'Back to Live' })).toBeInTheDocument();
  });
});
