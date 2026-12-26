import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Bridge } from '../bridge';
import { matchup, playedDetail, pregameDetail } from '../test/details';
import { game, snapshot, tile } from '../test/fixtures';
import type { GameDetail, GameView, Sport } from '../types';
import { PhoneGameSheet } from './GameSheet';

const NAME = 'Coldwater Tech at Ironwood State';
const soon = (over: Partial<GameView> = {}) =>
  game('g', {
    status: 'scheduled',
    startsAt: 1_000_000 + 3600_000,
    awayScore: 0,
    homeScore: 0,
    period: 0,
    clockLabel: '',
    situationLabel: '',
    homeWp: null,
    possession: null,
    broadcasts: ['Harbor Network'],
    ...over,
  });

async function show(
  g: GameView,
  detail: GameDetail | null,
  over: Partial<Parameters<typeof PhoneGameSheet>[0]> = {},
) {
  const bridge = { gameDetail: vi.fn(() => Promise.resolve(detail)) } as unknown as Bridge;
  const props = {
    game: g,
    snap: snapshot({ games: [g], tiles: [], scores: [] }),
    bridge,
    onClose: vi.fn(),
    ...over,
  };
  const view = render(<PhoneGameSheet {...props} />);
  await act(async () => undefined);
  return { props, view, sheet: screen.getByRole('dialog', { name: NAME }), user: userEvent.setup() };
}

const sections = (sheet: HTMLElement) =>
  [...sheet.querySelectorAll('.mu-sec h3')].map((el) => el.textContent).filter((t) => t !== 'Director');

describe('the phone game page', () => {
  it('is the matchup before the start', async () => {
    const { sheet } = await show(soon(), pregameDetail());
    expect(sheet.querySelector('.mu-mid time')).not.toBeNull();
    expect(sheet).toHaveTextContent('9-3');
    expect(sheet).toHaveTextContent('Harbor Bowl · Ironwood Field · Ironwood, NA');
    // The results and the line lead. The weather and the series are rows of the line's card.
    expect(sections(sheet)).toEqual([
      'Recent results',
      'Betting line',
      'Season stats',
      'Season leaders',
      'Injuries',
    ]);
    const line = within(sheet).getByRole('region', { name: 'Betting line' });
    expect(line).toHaveTextContent('Weather28°F · Light snow');
    expect(line).toHaveTextContent('Season seriesCWT leads series 1-0');
    expect(sheet.querySelector('.m-sheet-head .mu-kick')).toHaveTextContent('UpcomingNCAA Football');
    // No tabs and no jump pills until the game has numbers.
    expect(within(sheet).queryByRole('tablist')).toBeNull();
    expect(sheet.querySelector('.mu-score')).toBeNull();
    expect(sheet).not.toHaveTextContent(/TBD|undefined|null|NaN/);
  });

  it('is the score and the numbers once it is on, then what still applies', async () => {
    const { sheet, user } = await show(game('g'), playedDetail());
    expect(sheet.querySelector('.mu-score')).toHaveTextContent('17');
    expect(sheet.querySelector('.m-sheet-head .mu-kick')).toHaveTextContent(/^LiveNCAA Football · Q4 2:11/);
    expect(sheet.querySelector('.mu-state')).toHaveTextContent('Q4 2:11');
    expect(
      within(sheet)
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(['BOX SCORE', 'LEADERS', 'SCORING']);
    expect(within(sheet).getByRole('table')).toHaveTextContent('CWT737017');
    await user.click(within(sheet).getByRole('tab', { name: 'LEADERS' }));
    expect(within(sheet).getByRole('tabpanel')).toHaveTextContent('RushingSam Spiral 88 YDS');
    await user.click(within(sheet).getByRole('tab', { name: 'SCORING' }));
    expect(within(sheet).getByRole('tabpanel')).toHaveTextContent('1 · 8:02Caption 4-yd run0–7');
    expect(sections(sheet)).toEqual([
      'Scoring plays',
      'Recent results',
      'Pregame line',
      'Season stats',
      'Injuries',
    ]);
  });

  it('keeps the numbers and the results around the game after the final', async () => {
    const { sheet } = await show(game('g', { status: 'final' }), playedDetail({ final: true }));
    expect(sheet.querySelector('.mu-state')).toHaveTextContent('Final');
    expect(within(sheet).getByRole('tab', { name: 'BOX SCORE' })).toBeInTheDocument();
    expect(sections(sheet)).toEqual(['Box score', 'Team stats', 'Recent results', 'Pregame line']);
  });

  it('hides the numbers while the score waits for the picture', async () => {
    const { sheet } = await show(game('g', { scorePending: true }), playedDetail());
    expect(within(sheet).queryByRole('tablist')).toBeNull();
    expect(sheet.querySelector('.mu-score')).not.toHaveTextContent(/\d/);
    expect(sheet).toHaveTextContent('The score shows here once your stream catches up.');
  });

  it.each<Sport>([
    'college_football',
    'pro_football',
    'basketball',
    'college_basketball',
    'hockey',
    'soccer',
    'baseball',
  ])('%s: leaves out what the feed did not send', async (sport) => {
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
    const before = await show(soon({ sport }), pregameDetail({ sport, matchup: bare, venue: null }));
    expect(sections(before.sheet)).toEqual([]);
    expect(before.sheet).toHaveTextContent('The feed has no matchup info for this game yet.');
    before.view.unmount();
    const on = await show(game('g', { sport, situationLabel: '' }), null);
    expect(on.sheet).toHaveTextContent('Stats show up here when the feed has them.');
    expect(on.sheet).not.toHaveTextContent(/TBD|undefined|null|NaN/);
  });

  it('says what the picture is doing in the header when it is not the game', async () => {
    const g = game('g');
    const t = tile(0, 'g');
    const brk = { ...t.brk, state: 'break' as const, halftime: false, countdown: 'Back in ~0:48' };
    const { sheet } = await show(g, null, {
      snap: snapshot({ games: [g], tiles: [{ ...t, brk }], scores: [] }),
    });
    expect(sheet.querySelector('.m-sheet-head .mu-kick')).toHaveTextContent('Commercial');
    expect(sheet).toHaveTextContent('Stream ready');
  });

  it('is only results and the director when that is all there is', async () => {
    const only = matchup({
      seasonStats: [],
      seasonLeaders: [],
      injuries: null,
      line: null,
      weather: null,
      series: null,
    });
    const { sheet } = await show(soon(), pregameDetail({ matchup: only }));
    expect(sections(sheet)).toEqual(['Recent results']);
    expect(sheet).not.toHaveTextContent('The feed has no matchup info');
    expect(within(sheet).getByRole('region', { name: 'Director' })).toBeInTheDocument();
  });

  it('keeps its actions: find a stream, add at the start, stars, close', async () => {
    const [onFind, toggle, onToggleTeam] = [vi.fn(), vi.fn(), vi.fn()];
    const { sheet, user, props } = await show(soon(), pregameDetail(), {
      action: (
        <button type="button" onClick={onFind}>
          Find
        </button>
      ),
      atStart: { on: false, toggle },
      atStartNote: 'It could not be added.',
      onToggleTeam,
    });
    const inside = within(sheet);
    await user.click(inside.getByRole('button', { name: 'Find' }));
    expect(onFind).toHaveBeenCalled();
    await user.click(inside.getByRole('button', { name: 'Add at game start' }));
    expect(toggle).toHaveBeenCalled();
    await user.click(inside.getByRole('button', { name: 'Favorite Ironwood State' }));
    expect(onToggleTeam).toHaveBeenCalledWith(expect.objectContaining({ abbr: 'IWS' }));
    expect(sheet).toHaveTextContent('Harbor Network');
    expect(sheet).toHaveTextContent('It could not be added.');
    expect(inside.getByRole('region', { name: 'Director' })).toBeInTheDocument();
    await user.click(inside.getByRole('button', { name: /^Close/ }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    await user.keyboard('{Escape}');
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });
});
