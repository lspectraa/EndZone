import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { GameDetail } from '../../types';
import { game } from '../../test/fixtures';
import { StatsPanel } from './StatsPanel';

describe('StatsPanel', () => {
  it('shows the numbers with no show or hide control', () => {
    render(<StatsPanel game={game('g')} />);
    expect(screen.queryByRole('button', { name: /stats/i })).toBeNull();
    expect(screen.getByText('Stats show up here when the feed has them.')).toBeInTheDocument();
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
