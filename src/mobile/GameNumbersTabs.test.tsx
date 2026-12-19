import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { GameDetail } from '../types';
import { GameNumbersTabs } from './GameNumbersTabs';

function detail(sport: GameDetail['sport'], timeline: GameDetail['timeline']): GameDetail {
  return {
    gameId: 'g',
    sport,
    fetchedAt: 1,
    final: true,
    periodLabels: ['1'],
    linescore: [
      { teamId: 'a', abbr: 'AWY', periods: ['7'], total: '7' },
      { teamId: 'h', abbr: 'HME', periods: ['3'], total: '3' },
    ],
    teamStats: [
      { key: 'yards', label: 'Total yards', away: '300', home: '200', awayV: 300, homeV: 200, lowerIsBetter: false },
    ],
    leaders: [
      {
        key: 'pass',
        label: 'Passing',
        away: { name: 'Alex Arm', pos: 'QB', line: '200' },
        home: { name: 'Blair Bell', pos: 'QB', line: '180' },
      },
    ],
    timeline,
    venue: null,
  };
}

describe('GameNumbersTabs', () => {
  it('tabs', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <GameNumbersTabs
        detail={detail('college_football', {
          kind: 'scoringPlays',
          plays: [
            { period: '1', clock: '8:00', teamId: 'a', kind: 'TD', text: 'Arm scores', away: 7, home: 0 },
          ],
        })}
      />,
    );
    expect(screen.getByRole('tab', { name: 'BOX SCORE' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/Total yards/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'LEADERS' }));
    expect(screen.getByText(/Alex Arm/)).toBeInTheDocument();
    expect(screen.queryByText(/Total yards/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'SCORING' }));
    expect(screen.getByText('Arm scores')).toBeInTheDocument();

    rerender(
      <GameNumbersTabs
        detail={detail('basketball', { kind: 'runs', runs: [], leadChanges: 4, ties: 0 })}
      />,
    );
    expect(screen.getByRole('tab', { name: 'RUNS' })).toBeInTheDocument();
    rerender(
      <GameNumbersTabs
        detail={detail('hockey', { kind: 'goals', goals: [] })}
      />,
    );
    expect(screen.getByRole('tab', { name: 'GOALS' })).toBeInTheDocument();
  });
});
