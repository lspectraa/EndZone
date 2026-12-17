import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { kickoffLabel } from '../../lib/format';
import { game } from '../../test/fixtures';
import { ItemMenuHost } from '../ItemMenu';
import { GameCard } from './GameCard';

function card(g = game('g1'), col = 0, now?: number) {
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
          favorites={[]}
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
