import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { sportIdOf } from '../../components/live/bits';
import { game, snapshot, tile } from '../../test/fixtures';
import type { GameView, TileView } from '../../types';
import { GameMore, PhoneGameCard, PhoneGameRow, WatchButton, type LiveCtx } from './GameCard';

const HOUR = 3_600_000;
// Local noon, so "today" is the same day in every time zone the suite runs in.
const NOW = new Date(2026, 11, 24, 12, 0).getTime();
const g = (over: Partial<GameView> = {}) =>
  game('g1', { startsAt: NOW - HOUR, clockLabel: 'Q3 11:02', ...over });
const later: Partial<GameView> = { status: 'scheduled', startsAt: NOW + 7 * HOUR, clockLabel: '' };

function ctx(tiles: TileView[] = [], over: Partial<LiveCtx> = {}): LiveCtx {
  return {
    snap: snapshot({ now: NOW, games: [g()], tiles }),
    shown: tiles.map((t) => t.index),
    finding: new Set(),
    selected: new Set(),
    favorites: [],
    a: { onOpenTile: vi.fn(), onPlay: vi.fn(), onDetails: vi.fn(), onMore: vi.fn() },
    ...over,
  };
}
const card = (over: Partial<GameView>, c: LiveCtx) => {
  render(
    <ul>
      <PhoneGameCard g={g(over)} c={c} look={0} />
    </ul>,
  );
  return screen.getByRole('listitem');
};
const main = () => document.querySelector<HTMLButtonElement>('.m-watch')!;

describe('a game card on the phone (ez-033)', () => {
  it('has its artwork, both names, one button and a menu', async () => {
    const c = ctx([tile(1, 'g1')]);
    const li = card({}, c);
    expect(within(li).getAllByRole('button')).toHaveLength(3);
    expect(li.querySelector('.thumb-art')).not.toBeNull();
    expect(li.querySelector('.m-tv-n')).toHaveTextContent('9Coldwater Tech at Ironwood State');
    await userEvent.click(within(li).getByRole('button', { name: /^Details for CWT–IWS: ?/ }));
    expect(c.a.onDetails).toHaveBeenCalledWith(expect.objectContaining({ id: 'g1' }));
    await userEvent.click(within(li).getByRole('button', { name: 'More for CWT–IWS' }));
    expect(c.a.onMore).toHaveBeenCalledOnce();
  });

  it.each<[string, Partial<GameView>, () => LiveCtx, string, string, 'onOpenTile' | 'onPlay' | 'onDetails']>([
    [
      'a game on screen',
      {},
      () => ctx([tile(1, 'g1')]),
      'WatchOn screen',
      'Watch CWT–IWS, on screen',
      'onOpenTile',
    ],
    [
      'a game with its stream off screen',
      {},
      () => ctx([tile(4, 'g1')], { shown: [0, 1] }),
      'WatchReady',
      'Watch CWT–IWS, stream ready',
      'onOpenTile',
    ],
    [
      'a game with no stream',
      {},
      () => ctx(),
      'WatchAuto-find',
      'Watch CWT–IWS, auto-find a stream',
      'onPlay',
    ],
    [
      'a final',
      { status: 'final' },
      () => ctx([tile(0, 'g1')]),
      'Box scoreGame details',
      'Box score for CWT–IWS',
      'onDetails',
    ],
    [
      'a postponed game',
      { status: 'postponed' },
      () => ctx(),
      'DetailsPostponed',
      'Game details for CWT–IWS, postponed',
      'onDetails',
    ],
  ])('%s: the button says and does the one thing that fits', async (_, over, make, words, name, act) => {
    const c = make();
    card(over, c);
    expect(main()).toHaveTextContent(words);
    expect(main()).toHaveAccessibleName(name);
    await userEvent.click(main());
    for (const key of ['onOpenTile', 'onPlay', 'onDetails'] as const)
      expect(c.a[key]).toHaveBeenCalledTimes(key === act ? 1 : 0);
  });

  it('is busy while its stream is being found', async () => {
    const c = ctx([], { finding: new Set(['g1']) });
    card({}, c);
    expect(main()).toHaveTextContent('Finding…');
    expect(main()).toBeDisabled();
    await userEvent.click(main());
    expect(c.a.onPlay).not.toHaveBeenCalled();
  });

  describe('with a corner tag (ez-053)', () => {
    const star = (id: string) => ({ id, sport: 'college_football', name: id, abbr: id });
    const seen = (li: HTMLElement, sel: string) =>
      [...li.querySelectorAll(`${sel} > *`)].map((e) => {
        const copy = e.cloneNode(true) as HTMLElement;
        for (const hidden of copy.querySelectorAll('.sr-only')) hidden.remove();
        return copy.textContent;
      });
    const face = (li: HTMLElement) => ({
      top: seen(li, '.mq-top'),
      time: li.querySelector('.mq-time')?.textContent,
      under: seen(li, '.mq-meta'),
    });

    it('leaves a regular card its league and status, and the clock under them', () => {
      const li = card({}, ctx());
      expect(face(li)).toEqual({ top: ['NCAAF', 'Live'], time: 'Q3 11:02', under: [] });
      expect(li).not.toHaveClass('is-fav');
    });

    it('has the status and the gold tag, the whole clock under the scores, and the league below', () => {
      const li = card({ champLabel: 'NATIONAL TITLE' }, ctx());
      expect(face(li)).toEqual({ top: ['Live', 'NATIONAL TITLE'], time: 'Q3 11:02', under: ['NCAAF'] });
    });

    it('says FAV and 2 FAVS, with the whole words for a screen reader', () => {
      const li = card({}, ctx([], { favorites: [star('cwt')] }));
      expect(face(li)).toMatchObject({ top: ['NCAAF', 'Live', 'Fav'], under: [] });
      expect(li).toHaveClass('is-fav');
      expect(li.querySelector('.gt-fav .sr-only')).toHaveTextContent('Your team');
      expect(li.querySelector('.gt-fav > span:first-of-type')).toHaveAttribute('aria-hidden', 'true');
    });

    it('puts the pill beside the league when it is a championship too', () => {
      const li = card({ champLabel: 'FINAL FOUR' }, ctx([], { favorites: [star('cwt'), star('iws')] }));
      expect(face(li)).toMatchObject({ top: ['Live', 'FINAL FOUR'], under: ['NCAAF', '2 favs'] });
    });

    it.each([
      ['halftime', 'Half', 'Halftime'],
      ['intermission', 'Int', 'Intermission'],
      ['delayed', 'Delay', 'Delayed'],
    ] as const)('shortens %s, so the longest tag fits beside it', (status, short, full) => {
      const li = card({ status, champLabel: 'CUP FINAL - GM 5' }, ctx());
      expect(face(li).top).toEqual([short, 'CUP FINAL - GM 5']);
      expect(li.querySelector('.mq-pill .sr-only')).toHaveTextContent(full);
    });

    it('says once that a final went long', () => {
      const li = card({ status: 'final', period: 5, champLabel: 'SUPER BOWL' }, ctx());
      // Between the marks since ez-092, so the tag has the corner to itself.
      expect(face(li)).toMatchObject({ top: ['SUPER BOWL'], time: undefined });
      expect(li.querySelector('.mq-when')).toHaveTextContent('Final / OT');
      expect(li.querySelector('.mq-frame')!.textContent!.match(/final/gi)).toHaveLength(1);
    });
  });

  it('before the start it marks Add at game start, and never plays or looks (ez-020, ez-035)', async () => {
    const toggle = vi.fn();
    const off = ctx([], { atStart: () => ({ on: false, toggle }) });
    const { rerender } = render(<WatchButton g={g(later)} c={off} />);
    expect(main()).toHaveTextContent('Add feed7:00 PM');
    expect(main()).not.toBePressed();
    await userEvent.click(main());
    expect(toggle).toHaveBeenCalledOnce();
    rerender(<WatchButton g={g(later)} c={ctx([], { atStart: () => ({ on: true, toggle }) })} />);
    expect(main()).toHaveTextContent('7:00 PMAdds at start');
    expect(main()).toBePressed();
    // Nothing on offer: it only says when.
    rerender(<WatchButton g={g(later)} c={ctx()} />);
    expect(main()).toHaveTextContent('Starts7:00 PM');
    expect(main()).toBeDisabled();
    expect(off.a.onPlay).not.toHaveBeenCalled();
  });

  it('says so when the stream plays only on the desktop', () => {
    const c = ctx([
      tile(0, 'g1', {
        source: {
          label: 'Sign-in service',
          typeLabel: 'Service',
          detail: '',
          kind: { kind: 'provider_window', external_url: 'https://watch.example.org' },
        },
      }),
    ]);
    card({}, c);
    expect(main()).toHaveTextContent('DesktopNot on phone');
    expect(main()).toBeDisabled();
  });

  it('the hero says it on one line, and only Auto-find beside it', () => {
    const { rerender } = render(<WatchButton g={g()} c={ctx([tile(0, 'g1')])} wide />);
    expect(main()).toHaveTextContent(/^Watch$/);
    rerender(<WatchButton g={g()} c={ctx()} wide />);
    expect(main()).toHaveTextContent(/^WatchAuto-find$/);
  });
});

describe('the artwork on a phone card (ez-033)', () => {
  const top = (li: HTMLElement) => [...li.querySelectorAll('.mq-top > *')].map((el) => el.textContent);

  it('has the league and LIVE on top, and the quarter and clock under the scores', () => {
    const li = card({ sport: 'college_football' }, ctx());
    expect(top(li)).toEqual(['NCAAF', 'Live']);
    expect(li.querySelector('.mq-time')).toHaveTextContent('Q3 11:02');
    expect([...li.querySelectorAll('.mq-sc')].map((el) => el.textContent)).toEqual(['17', '20']);
  });

  it.each([
    ['a three-digit score', { sport: 'basketball', awayScore: 128, homeScore: 131 }, ['128', '131']],
    ['a final', { status: 'final', awayScore: 31, homeScore: 7 }, ['31', '7']],
    ['a score the picture has not reached', { scorePending: true }, ['–', '–']],
  ] as const)('has %s under the team it belongs to, away first (ez-081)', (_, over, scores) => {
    const li = card(over, ctx());
    const [away, home] = [...li.querySelectorAll('.mq-sc')];
    expect([away, home].map((el) => el?.textContent)).toEqual(scores);
    expect(away).toHaveClass('l');
    expect(home).toHaveClass('r');
    // The stylesheet centres each score on its own mark's place.
    const frame = li.querySelector<HTMLElement>('.mq-frame')!.style;
    const mark = (abbr: string) => li.querySelector<HTMLElement>(`[data-team="${abbr}"]`)!.style;
    expect(mark('CWT').left).toBe(frame.getPropertyValue('--mk-away'));
    expect(mark('IWS').left).toBe(frame.getPropertyValue('--mk-home'));
    expect(mark('CWT').top).toBe(frame.getPropertyValue('--mk-y'));
    expect(mark('CWT').height).toBe(frame.getPropertyValue('--mk-size'));
  });

  it('keeps the NFL quarter and clock on the card too', () => {
    const li = card({ sport: 'pro_football', clockLabel: 'Q2 1:17' }, ctx());
    expect(top(li)).toEqual(['NFL', 'Live']);
    expect(li.querySelector('.mq-time')).toHaveTextContent('Q2 1:17');
  });

  it('says a final once, overtime included', () => {
    const li = card({ status: 'final', clockLabel: 'Final / OT', period: 5 }, ctx());
    expect(top(li)).toEqual(['NCAAF']);
    expect(li.querySelector('.mq-when')).toHaveTextContent(/^Final \/ OT$/);
    expect(li.querySelector('.mq-frame')!.textContent!.match(/final/gi)).toHaveLength(1);
    expect(li.querySelector('.mq-clk, .mq-time')).toBeNull();
  });

  it('has the day and the start of a game to come, and no score', () => {
    const li = card(later, ctx());
    expect(li.querySelector('.mq-when')).toHaveTextContent('7:00 PM');
    expect(li.querySelector('.mq-sc')).toBeNull();
  });
});

describe('the same game on one line (Rows)', () => {
  it('has both teams, the score, the status and the same button', () => {
    const c = ctx([tile(0, 'g1')]);
    render(
      <ul>
        <PhoneGameRow g={g({ redZone: true })} c={c} />
      </ul>,
    );
    const li = screen.getByRole('listitem');
    expect([...li.querySelectorAll('.tm')].map((el) => el.textContent)).toEqual([
      expect.stringMatching(/CWT17$/),
      expect.stringMatching(/IWS20$/),
    ]);
    expect(li).toHaveTextContent('Red zone');
    expect(li.querySelector('.m-grow-st')).toHaveTextContent('Q3 11:02');
    expect(li).not.toHaveTextContent('1st & Goal');
    expect(within(li).getByRole('button', { name: 'Watch CWT–IWS, on screen' })).toBeEnabled();
    expect(within(li).getAllByRole('button')).toHaveLength(3);
  });
});

describe('the … menu of a game (ez-033)', () => {
  const menu = (over: Partial<GameView>, c: LiveCtx, extra: Partial<Parameters<typeof GameMore>[0]> = {}) => {
    const run = {
      onSwitch: vi.fn(),
      onAdd: vi.fn(),
      onRemove: vi.fn(),
      onFind: vi.fn(),
      onSelect: vi.fn(),
      onToggleTeam: vi.fn(),
      onClose: vi.fn(),
    };
    const one = g(over);
    render(
      <GameMore g={one} c={{ ...c, snap: { ...c.snap, games: [one] } }} full={false} {...run} {...extra} />,
    );
    return run;
  };
  const items = () => [...document.querySelectorAll<HTMLElement>('.m-moreitem')].map((el) => el.dataset.item);
  const item = (name: RegExp) => screen.getByRole('button', { name });

  it('on screen: another stream, off the multiview, both stars, the game page', async () => {
    const run = menu({}, ctx([tile(2, 'g1')]));
    expect(items()).toEqual(['switch', 'remove', 'star-cwt', 'star-iws', 'details']);
    await userEvent.click(item(/^Switch stream/));
    expect(run.onSwitch).toHaveBeenCalledWith(2);
    await userEvent.click(item(/^Remove from Multiview/));
    expect(run.onRemove).toHaveBeenCalledWith(2);
    expect(run.onClose).toHaveBeenCalledTimes(2);
  });

  it('with a stream off screen: put it on, or pick it', async () => {
    const run = menu({}, ctx([tile(4, 'g1')], { shown: [0, 1] }));
    expect(items()).toEqual(['switch', 'add', 'select', 'star-cwt', 'star-iws', 'details']);
    await userEvent.click(item(/^Add to Multiview/));
    expect(run.onAdd).toHaveBeenCalledWith(4);
    expect(run.onFind).not.toHaveBeenCalled();
  });

  it('with no stream yet: there is nothing to switch, and Add finds one', async () => {
    const run = menu({}, ctx());
    expect(item(/^Switch stream/)).toBeDisabled();
    await userEvent.click(item(/^Add to Multiview/));
    expect(run.onFind).toHaveBeenCalledWith(expect.objectContaining({ id: 'g1' }));
  });

  it('holds only stars and the game page for a final, and for a game still to come', () => {
    menu({ status: 'final' }, ctx([tile(0, 'g1')], { shown: [] }));
    expect(items()).toEqual(['star-cwt', 'star-iws', 'details']);
  });

  it('offers no stream before the scheduled start (ez-035)', () => {
    menu(later, ctx());
    expect(items()).toEqual(['star-cwt', 'star-iws', 'details']);
  });

  it('stays open for the stars', async () => {
    const run = menu(
      {},
      ctx([tile(0, 'g1')], {
        favorites: [{ id: 'iws', name: 'Ironwood State', abbr: 'IWS', sport: sportIdOf(g()) }],
      }),
    );
    expect(item(/^Favorite Ironwood State/)).toBePressed();
    await userEvent.click(item(/^Favorite Coldwater Tech/));
    expect(run.onToggleTeam).toHaveBeenCalledWith(expect.objectContaining({ id: 'cwt' }));
    expect(run.onClose).not.toHaveBeenCalled();
  });

  it('takes a final’s tile off screen, though it no longer offers Watch', async () => {
    const run = menu({ status: 'final' }, ctx([tile(0, 'g1')]));
    await userEvent.click(item(/^Remove from Multiview/));
    expect(run.onRemove).toHaveBeenCalledWith(0);
  });
});
