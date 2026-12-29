import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { dayResult, daySummary, game, moment } from '../../test/fixtures';
import { DaySummaryParts } from './DaySummary';
import type { MomentActions } from './MomentList';
import { MomentsDialog } from './MomentsDialog';

const actions = (over: Partial<MomentActions> = {}): MomentActions => ({
  games: [game('g1', { status: 'final' })],
  isOpen: () => false,
  isFinding: () => false,
  show: vi.fn(),
  openPlays: vi.fn(),
  ...over,
});

describe('the end-of-day summary (ez-065)', () => {
  it('has a list for each part, the winner first, and opens a game at its scoring plays', async () => {
    const user = userEvent.setup();
    const on = actions();
    render(<DaySummaryParts summary={daySummary()} actions={on} />);
    const swings = screen.getByRole('region', { name: 'Biggest swings' });
    const row = within(swings).getByRole('listitem');
    expect(row).toHaveTextContent('Ironwood State 20, Coldwater Tech 17');
    expect(row.querySelector('b')).toHaveTextContent('Ironwood State 20');
    expect(row).toHaveTextContent('Down 14 at Q3 2:00 · 6% chance');
    expect(screen.getByRole('region', { name: 'Upsets' })).toHaveTextContent('Beat No. 9');
    expect(screen.queryByRole('region', { name: 'Your teams' })).toBeNull();
    await user.click(
      within(row).getByRole('button', { name: 'Scoring plays: Ironwood State, Coldwater Tech' }),
    );
    expect(on.openPlays).toHaveBeenCalledWith(on.games[0]);
  });

  it('has a fighter’s bout without a score, and no button once the game has left the board', () => {
    const bout = dayResult('gone', {
      sport: 'mma',
      sides: [{ name: 'Rio Alder', favorite: true }, { name: 'Luca Marchetti' }],
      how: 'by decision',
    });
    render(
      <DaySummaryParts
        summary={daySummary({ swings: [], upsets: [], favorites: [bout] })}
        actions={actions()}
      />,
    );
    const row = screen.getByRole('listitem');
    expect(row).toHaveTextContent('Rio Alder, Luca Marchetti');
    expect(row).toHaveTextContent('Rio Alder won by decision');
    expect(within(row).queryByRole('button')).toBeNull();
  });

  it('is above the timeline in the panel, and alone when nothing was logged', () => {
    const show = (moments = [moment(1)]) => (
      <MomentsDialog
        moments={moments}
        summary={daySummary()}
        now={1_000_000}
        actions={actions()}
        onClose={vi.fn()}
      />
    );
    const { rerender } = render(show());
    const summary = screen.getByRole('region', { name: /^Day summary/ });
    expect(summary).toHaveTextContent('12 finals · Today');
    const list = screen.getByRole('heading', { name: 'All moments' });
    expect(summary.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    rerender(show([]));
    expect(screen.getByRole('region', { name: /^Day summary/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'All moments' })).toBeNull();
    expect(screen.queryByText(/Nothing yet/)).toBeNull();
  });
});
