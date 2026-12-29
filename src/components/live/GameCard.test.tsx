import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { FavoriteTeam } from '../../lib/favorites';
import { kickoffLabel } from '../../lib/format';
import { baseballGame, game } from '../../test/fixtures';
import { ItemMenuHost } from '../ItemMenu';
import { GameCard } from './GameCard';

function card(g = game('g1'), col = 0, now?: number, favorites: FavoriteTeam[] = []) {
  return render(
    <ItemMenuHost>
      <ul>
        <GameCard
          game={g}
          col={col}
          now={now}
          tile={undefined}
          selected={false}
          pending={false}
          favorites={favorites}
          onPlay={vi.fn()}
          onToggleSelect={vi.fn()}
          onGoWatch={vi.fn()}
          onOpen={vi.fn()}
        />
      </ul>
    </ItemMenuHost>,
  );
}

describe('GameCard', () => {
  it('shows a live game on the art and under it, and stays focusable', () => {
    card();
    const el = screen.getByRole('listitem');
    expect(el).toHaveAttribute('tabindex', '0');
    expect(el).toHaveAttribute('data-col', '0');
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(screen.getByText('17')).toBeInTheDocument();
    expect(screen.getByText('20')).toBeInTheDocument();
    expect(screen.queryByText('from your sources')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open Coldwater Tech at Ironwood State' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Watch Coldwater Tech at Ironwood State' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Favorite Coldwater Tech' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Options for Coldwater Tech at Ironwood State' }),
    ).toHaveAttribute('aria-haspopup', 'menu');
    expect(screen.queryByText('87')).toBeNull();
  });

  it('shows a future game as its start time, without score dashes or a kickoff overlay', () => {
    const startsAt = Date.now() + 3_600_000;
    const { container, unmount } = card(
      game('later', { status: 'scheduled', startsAt, awayScore: 0, homeScore: 0 }),
    );
    expect(container.querySelector('.mq-sc')).toBeNull();
    expect(container.querySelector('.mq-kick')).toBeNull();
    expect(screen.queryByText('Kickoff')).toBeNull();
    expect(screen.queryByText('Upcoming')).toBeNull();
    expect(screen.getAllByText(kickoffLabel(startsAt)).length).toBeGreaterThan(0);
    unmount();
    const again = card(
      game('bb', {
        sport: 'basketball',
        status: 'scheduled',
        startsAt,
        awayScore: 0,
        homeScore: 0,
      }),
    );
    expect(again.container.querySelector('.mq-kick')).toBeNull();
    expect(screen.queryByText('Tip / start')).toBeNull();
  });

  it('dims the loser of a final and points at News', () => {
    card(game('fin', { status: 'final', awayScore: 10, homeScore: 24, clockLabel: 'FINAL' }));
    expect(screen.getAllByText('Final')).toHaveLength(1);
    expect(screen.queryByText('FINAL')).toBeNull();
    expect(screen.getByText('10')).toHaveClass('lose');
    expect(screen.getByText('24')).not.toHaveClass('lose');
    expect(screen.getByText('Final · highlights in News')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Watch/ })).toBeNull();
  });

  it('keeps Watch, select and ⋮ in the hover row, apart from the title and stars', () => {
    const { container } = card();
    const hover = container.querySelector<HTMLElement>('.mq-hover')!;
    // floodlight.css does not render this row until the card is hovered or holds focus, which
    // takes these three out of the tab order and the accessibility tree (styles/marquee.test.ts).
    expect(within(hover).getByRole('button', { name: /^Watch / })).toBeInTheDocument();
    expect(within(hover).getByRole('checkbox', { name: /^Select / })).toBeInTheDocument();
    expect(within(hover).getByRole('button', { name: /^Options for / })).toBeInTheDocument();
    expect(hover.querySelector('.mq-open, .hm-star')).toBeNull();
    expect(hover).toHaveAttribute('data-pad-skip');
  });

  it('gives focus back to ⋮ through its card when a keyboard-opened menu closes', () => {
    const { container } = card();
    const li = container.querySelector<HTMLElement>('li[data-focus-card]')!;
    const kebab = screen.getByRole('button', { name: /^Options for / });
    kebab.focus();
    fireEvent.click(kebab, { detail: 0 });
    expect(screen.getByRole('menu')).toContainElement(document.activeElement as HTMLElement);
    // While the menu has focus the card's hover row is hidden, so ⋮ refuses focus once.
    const real = HTMLElement.prototype.focus;
    let refused = false;
    kebab.focus = function (this: HTMLElement, opts?: FocusOptions) {
      if (!refused) {
        refused = true;
        return;
      }
      real.call(this, opts);
    };
    const cardFocus = vi.spyOn(li, 'focus');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(cardFocus).toHaveBeenCalled();
    expect(document.activeElement).toBe(kebab);
  });

  describe('with a corner tag (ez-053)', () => {
    const star = (id: string): FavoriteTeam => ({ id, sport: 'college_football', name: id, abbr: id });
    const parts = (root: HTMLElement) => {
      const words = (sel: string) => [...root.querySelectorAll(`${sel} > *`)].map((e) => e.textContent);
      const time = root.querySelector('.mq-when.mq-live')?.textContent;
      return { top: words('.mq-top'), under: words('.mq-meta'), ...(time ? { time } : null) };
    };

    it('has league and status on top of a regular card, the clock where the start time was, no rim', () => {
      const { container } = card(game('g1', { clockLabel: 'Q4 2:19' }));
      expect(parts(container)).toEqual({ top: ['NCAAF', 'Live'], under: [], time: 'Q4 2:19' });
      expect(screen.getByRole('listitem')).not.toHaveClass('is-fav');
    });

    it('has the gold tag at the right for a championship, the clock between the scores and the league under the art', () => {
      const g = game('g1', { champLabel: 'NATIONAL TITLE', clockLabel: 'Q4 2:19' });
      const { container } = card(g);
      expect(parts(container)).toEqual({
        top: ['Live', 'NATIONAL TITLE'],
        under: ['NCAAF'],
        time: 'Q4 2:19',
      });
      expect(container.querySelector('.mq-top > .gt-champ')).not.toBeNull();
      expect(screen.getByRole('listitem')).not.toHaveClass('is-fav');
    });

    it('has the pill there for a starred team, and the amber rim', () => {
      const one = card(game('g1'), 0, undefined, [star('cwt')]);
      expect(parts(one.container).top).toEqual(['NCAAF', 'Live', 'Your team']);
      expect(screen.getByRole('listitem')).toHaveClass('is-fav');
      one.unmount();
      const two = card(game('g1'), 0, undefined, [star('cwt'), star('iws')]);
      expect(parts(two.container).top).toEqual(['NCAAF', 'Live', '2 favorites']);
      expect(two.container.querySelectorAll('.mk.is-fav')).toHaveLength(2);
    });

    it('gives the corner to the championship when it is both, and the pill goes beside the league', () => {
      const { container } = card(
        game('g1', { champLabel: 'FINAL FOUR', clockLabel: 'Q4 2:19' }),
        0,
        undefined,
        [star('iws')],
      );
      expect(parts(container)).toEqual({
        top: ['Live', 'FINAL FOUR'],
        under: ['NCAAF', 'Your team'],
        time: 'Q4 2:19',
      });
    });

    it('still says a long final and which game of a doubleheader', () => {
      const over = { status: 'final', period: 5, clockLabel: 'FINAL', champLabel: 'SUPER BOWL' } as const;
      const long = card(game('g1', over));
      expect(parts(long.container)).toMatchObject({ under: ['NCAAF'], time: 'Final / OT' });
      long.unmount();
      const two = baseballGame('bb', { clockLabel: 'Bot 8th', champLabel: 'WORLD SERIES' });
      const second = { ...two, baseball: { ...two.baseball!, doubleheaderGame: 2 } };
      expect(parts(card(second).container).time).toBe('Game 2 · Bot 8th');
    });
  });

  it('swaps the start time for the clock when the game starts, and follows each new clock', () => {
    const props = {
      tile: undefined,
      selected: false,
      pending: false,
      favorites: [],
      onPlay: vi.fn(),
      onToggleSelect: vi.fn(),
      onGoWatch: vi.fn(),
      onOpen: vi.fn(),
    };
    const at = (g: ReturnType<typeof game>) => (
      <ItemMenuHost>
        <ul>
          <GameCard game={g} {...props} />
        </ul>
      </ItemMenuHost>
    );
    const startsAt = Date.now() - 1000;
    const { container, rerender } = render(at(game('g1', { status: 'scheduled', startsAt })));
    expect(container.querySelector('time.mq-when')).toHaveTextContent(kickoffLabel(startsAt));
    const live = game('g1', { startsAt, clockLabel: 'Q1 14:52' });
    rerender(at(live));
    expect(container.querySelectorAll('.mq-when')).toHaveLength(1);
    expect(container.querySelector('.mq-when')).toHaveTextContent('Q1 14:52');
    rerender(at({ ...live, clockLabel: 'Q1 14:31' }));
    expect(container.querySelector('.mq-when')).toHaveTextContent('Q1 14:31');
    // The period over the time, so it fits between the scores.
    expect([...container.querySelectorAll('.mq-ln')].map((l) => l.textContent)).toEqual(['Q1', '14:31']);
  });

  it('reads Tonight and the start time from the page clock', () => {
    const now = new Date(2026, 11, 12, 12, 0).getTime();
    const startsAt = new Date(2026, 11, 12, 19, 30).getTime();
    const later = game('soon', { status: 'scheduled', startsAt, awayScore: 0, homeScore: 0 });
    const { unmount, container } = card(later, 0, now);
    expect(within(container).getAllByText('Tonight').length).toBeGreaterThan(0);
    expect(within(container).getAllByText(kickoffLabel(startsAt, now)).length).toBeGreaterThan(0);
    unmount();
    // Two days earlier on the page clock: a weekday, not Tonight, whatever the wall clock says.
    const before = new Date(2026, 11, 10, 12, 0).getTime();
    const again = card(later, 0, before);
    expect(within(again.container).queryByText('Tonight')).toBeNull();
    expect(within(again.container).getAllByText(kickoffLabel(startsAt, before)).length).toBeGreaterThan(0);
  });
});
