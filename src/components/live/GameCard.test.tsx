import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { game } from '../../test/fixtures';
import { ItemMenuHost } from '../ItemMenu';
import { GameCard } from './GameCard';

function card(g = game('g1'), col = 0) {
  return render(
    <ItemMenuHost>
      <ul>
        <GameCard
          game={g}
          col={col}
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
    expect(screen.getByText('from your sources')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Coldwater Tech at Ironwood State' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Watch Coldwater Tech at Ironwood State' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Favorite Coldwater Tech' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Options for Coldwater Tech at Ironwood State' })).toHaveAttribute(
      'aria-haspopup',
      'menu',
    );
    expect(screen.queryByText('87')).toBeNull();
  });

  it('says kickoff for football and tip for basketball, and never Upcoming', () => {
    const { unmount } = card(
      game('later', { status: 'scheduled', startsAt: Date.now() + 3_600_000, awayScore: 0, homeScore: 0 }),
    );
    expect(screen.getByText('Kickoff')).toBeInTheDocument();
    expect(screen.queryByText('Upcoming')).toBeNull();
    unmount();
    card(
      game('bb', {
        sport: 'basketball',
        status: 'scheduled',
        startsAt: Date.now() + 3_600_000,
        awayScore: 0,
        homeScore: 0,
      }),
    );
    expect(screen.getByText('Tip / start')).toBeInTheDocument();
  });

  it('dims the loser of a final and points at News', () => {
    card(game('fin', { status: 'final', awayScore: 10, homeScore: 24, clockLabel: 'FINAL' }));
    expect(screen.getByText('Final')).toBeInTheDocument();
    expect(screen.getByText('10')).toHaveClass('lose');
    expect(screen.getByText('24')).not.toHaveClass('lose');
    expect(screen.getByText('Final · highlights in News')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Watch/ })).toBeNull();
  });
});
