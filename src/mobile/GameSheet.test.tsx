import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Bridge } from '../bridge';
import { matchup, playedDetail, pregameDetail } from '../test/details';
import { game, snapshot } from '../test/fixtures';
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
  [...sheet.querySelectorAll('.mu-sec h3')].map((el) => el.textContent);

describe('the phone game page', () => {
  it('is the matchup before the start', async () => {
    const { sheet } = await show(soon(), pregameDetail());
    expect(sheet.querySelector('.mu-mid time')).not.toBeNull();
    expect(sheet).toHaveTextContent('9-3');
    expect(sheet).toHaveTextContent('Harbor Bowl · Ironwood Field · Ironwood, NA');
    expect(sections(sheet)).toEqual([
      'Recent results',
      'Season stats',
      'Season leaders',
      'Betting line',
      'Weather',
      'Injuries',
      'Season series',
    ]);
    expect(within(sheet).queryByRole('tablist')).toBeNull();
    expect(sheet.querySelector('.mu-score')).toBeNull();
    expect(sheet).not.toHaveTextContent(/TBD|undefined|null|NaN/);
  });

  it('is the score and the numbers once it is on, then what still applies', async () => {
    const { sheet, user } = await show(game('g'), playedDetail());
    expect(sheet.querySelector('.mu-score')).toHaveTextContent('17');
    expect(within(sheet).getByRole('table')).toHaveTextContent('CWT737017');
    await user.click(within(sheet).getByRole('tab', { name: 'SCORING' }));
    expect(within(sheet).getByRole('tabpanel')).toHaveTextContent('1 8:02Caption 4-yd run0–7');
    expect(sections(sheet)).toEqual([
      'Recent results',
      'Season stats',
      'Pregame line',
      'Weather',
      'Injuries',
      'Season series',
    ]);
  });

  it('keeps the numbers and the results around the game after the final', async () => {
    const { sheet } = await show(game('g', { status: 'final' }), playedDetail({ final: true }));
    expect(sheet.querySelector('.mu-state')).toHaveTextContent('Final');
    expect(within(sheet).getByRole('tab', { name: 'BOX SCORE' })).toBeInTheDocument();
    expect(sections(sheet)).toEqual(['Recent results', 'Season series', 'Pregame line']);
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
