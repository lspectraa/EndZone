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
      {
        key: 'yards',
        label: 'Total yards',
        away: '300',
        home: '200',
        awayV: 300,
        homeV: 200,
        lowerIsBetter: false,
      },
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
      <GameNumbersTabs detail={detail('basketball', { kind: 'runs', runs: [], leadChanges: 4, ties: 0 })} />,
    );
    expect(screen.getByRole('tab', { name: 'RUNS' })).toBeInTheDocument();
    const goal = { period: '1', clock: '2:00', teamId: 'a', text: 'Arm', strength: '', away: 1, home: 0 };
    rerender(<GameNumbersTabs detail={detail('hockey', { kind: 'goals', goals: [goal] })} />);
    expect(screen.getByRole('tab', { name: 'GOALS' })).toBeInTheDocument();
    // None scored yet: there is nothing for the tab to show, so the first one is back.
    rerender(<GameNumbersTabs detail={detail('hockey', { kind: 'goals', goals: [] })} />);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['BOX SCORE', 'LEADERS']);
    expect(screen.getByRole('tab', { name: 'BOX SCORE' })).toHaveAttribute('aria-selected', 'true');
  });

  it('starts on the scoring from a moment, or on the first tab when there is none (ez-056)', () => {
    const goal = { period: '1', clock: '2:00', teamId: 'a', text: 'Arm', strength: '', away: 1, home: 0 };
    const { unmount } = render(
      <GameNumbersTabs start="scoring" detail={detail('hockey', { kind: 'goals', goals: [goal] })} />,
    );
    expect(screen.getByRole('tab', { name: 'GOALS' })).toHaveAttribute('aria-selected', 'true');
    unmount();
    render(<GameNumbersTabs start="scoring" detail={detail('hockey', { kind: 'goals', goals: [] })} />);
    expect(screen.getByRole('tab', { name: 'BOX SCORE' })).toHaveAttribute('aria-selected', 'true');
  });

  it('has the numbers, not only the names', async () => {
    const user = userEvent.setup();
    render(
      <GameNumbersTabs
        detail={detail('hockey', {
          kind: 'goals',
          goals: [
            { period: '2', clock: '8:41', teamId: 'a', text: 'Alex Arm', strength: 'PP', away: 1, home: 0 },
            { period: 'SO', clock: '0:00', teamId: 'a', text: 'Blair Bell', strength: '', away: 1, home: 0 },
          ],
        })}
      />,
    );
    const panel = () => screen.getByRole('tabpanel');
    expect(panel()).toHaveTextContent('300Total yards200');
    expect(screen.getByRole('table')).toHaveTextContent('Team1TAWY77HME33');
    await user.click(screen.getByRole('tab', { name: 'LEADERS' }));
    expect(panel()).toHaveTextContent('Passing');
    expect(panel()).toHaveTextContent('Alex Arm 200');
    await user.click(screen.getByRole('tab', { name: 'GOALS' }));
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '2 · 8:41Alex Arm PP1–0',
      // A shootout is not in the running score.
      'SO · 0:00Blair Bell',
    ]);
  });

  it('moves between the tabs with the arrow keys, Home and End', async () => {
    const user = userEvent.setup();
    render(
      <GameNumbersTabs detail={detail('basketball', { kind: 'runs', runs: [], leadChanges: 4, ties: 2 })} />,
    );
    const tab = (name: string) => screen.getByRole('tab', { name });
    await user.tab();
    expect(tab('BOX SCORE')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(tab('LEADERS')).toHaveFocus();
    expect(tab('LEADERS')).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{End}');
    expect(tab('RUNS')).toHaveFocus();
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Lead changes 4 · Ties 2');
    await user.keyboard('{ArrowRight}');
    expect(tab('BOX SCORE')).toHaveFocus();
    await user.keyboard('{ArrowLeft}{Home}');
    expect(tab('BOX SCORE')).toHaveFocus();
    // One tab stop for the row, then the cards of its panel.
    await user.tab();
    expect(screen.getByRole('region', { name: 'Box score' })).toHaveFocus();
    expect(screen.getByRole('tabpanel', { name: 'BOX SCORE' })).toContainElement(
      document.activeElement as HTMLElement,
    );
    await user.tab();
    expect(screen.getByRole('region', { name: 'Team stats' })).toHaveFocus();
  });

  it('has no tab for what the summary did not send, and nothing without numbers', () => {
    const only = { ...detail('baseball', { kind: 'none' as const }), leaders: [] };
    const { rerender, container } = render(<GameNumbersTabs detail={only} />);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['BOX SCORE']);
    const [away, home] = only.linescore;
    const bare = {
      ...only,
      periodLabels: [],
      teamStats: [],
      linescore: [
        { ...away, periods: [], total: '' },
        { ...home, periods: [], total: '' },
      ] as GameDetail['linescore'],
    };
    // Leaders and no box score: there is no empty BOX SCORE tab before them.
    rerender(<GameNumbersTabs detail={{ ...bare, leaders: detail('baseball', { kind: 'none' }).leaders }} />);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['LEADERS']);
    expect(screen.getByRole('tab')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Alex Arm 200');
    rerender(<GameNumbersTabs detail={bare} />);
    expect(container).toBeEmptyDOMElement();
  });
});
