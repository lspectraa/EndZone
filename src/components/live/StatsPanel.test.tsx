import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { GameDetail } from '../../types';
import { game } from '../../test/fixtures';
import { StatsPanel } from './StatsPanel';

describe('StatsPanel', () => {
  it('starts collapsed, expands, and says when the feed has no stats', async () => {
    const user = userEvent.setup();
    render(<StatsPanel game={game('g')} />);
    const btn = screen.getByRole('button', { name: /Show stats/ });
    expect(btn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Stats show up here when the feed has them.')).toBeInTheDocument();
    await user.click(btn);
    expect(screen.getByRole('button', { name: /Hide stats/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('draws made-of-attempted and percent rows without a broken bar', () => {
    const { container } = render(
      <StatsPanel
        game={game('c', {
          sport: 'college_basketball',
          teamStats: [
            ['3-pointers', '6/18', '6/15'],
            ['Possession %', '47.7', '52.3'],
          ],
        })}
      />,
    );
    expect(screen.getByText("2 stats · NCAA Men's Basketball")).toBeInTheDocument();
    const bars = [...container.querySelectorAll<HTMLElement>('.sx-b i')].map((i) => i.style.width);
    expect(bars).toEqual(['50%', '48%']);
    expect(screen.getByText('6/18')).toBeInTheDocument();
  });

  it('shows The game in numbers', () => {
    const detail: GameDetail = {
      gameId: 'g',
      sport: 'college_football',
      fetchedAt: 1,
      final: false,
      periodLabels: ['1'],
      linescore: [
        { teamId: 'a', abbr: 'AWY', periods: ['7'], total: '7' },
        { teamId: 'h', abbr: 'HME', periods: ['0'], total: '0' },
      ],
      teamStats: [
        {
          key: 'totalYards',
          label: 'Total yards',
          away: '120',
          home: '80',
          awayV: 120,
          homeV: 80,
          lowerIsBetter: false,
        },
      ],
      leaders: [],
      timeline: { kind: 'none' },
      venue: null,
    };
    render(<StatsPanel game={game('g')} detail={detail} />);
    expect(screen.getByRole('heading', { name: 'The game in numbers' })).toBeInTheDocument();
    expect(screen.getByText('Total yards')).toBeInTheDocument();
    expect(screen.queryByText('Stats show up here when the feed has them.')).not.toBeInTheDocument();
  });
});
