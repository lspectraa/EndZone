import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { goBack } from '../../lib/backStack';
import { game, moment, ufcCard } from '../../test/fixtures';
import { MomentList, type MomentActions } from './MomentList';
import { MomentsDialog } from './MomentsDialog';

const actions = (over: Partial<MomentActions> = {}): MomentActions => ({
  games: [game('g1')],
  isOpen: () => false,
  isFinding: () => false,
  show: vi.fn(),
  openPlays: vi.fn(),
  ...over,
});

describe('MomentList', () => {
  it('has the time, what happened, the game, its clock and the score of each', () => {
    const at = new Date(2026, 8, 26, 20, 41).getTime();
    render(<MomentList moments={[moment(1, { at, tier: 1 })]} actions={actions()} />);
    const row = screen.getByRole('listitem');
    expect(row).toHaveTextContent(/8:41\sPM/);
    expect(row).toHaveTextContent('Go-ahead touchdown');
    expect(row).toHaveTextContent('CWT–IWS · Q4 2:30 · 17–20');
    expect(row).toHaveAttribute('data-tier', '1');
    expect(row.querySelector('time')).toHaveAttribute('datetime', new Date(at).toISOString());
  });

  it('shows the game, or opens it at its scoring plays', async () => {
    const user = userEvent.setup();
    const on = actions();
    render(<MomentList moments={[moment(1)]} actions={on} />);
    await user.click(screen.getByRole('button', { name: 'Show this game: CWT–IWS' }));
    expect(on.show).toHaveBeenCalledWith(on.games[0]);
    await user.click(screen.getByRole('button', { name: 'Scoring plays: CWT–IWS' }));
    expect(on.openPlays).toHaveBeenCalledWith(on.games[0]);
  });

  it('waits while the stream is looked for', () => {
    render(<MomentList moments={[moment(1)]} actions={actions({ isFinding: (id) => id === 'g1' })} />);
    expect(screen.getByRole('button', { name: 'Finding a stream: CWT–IWS' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Scoring plays: CWT–IWS' })).toBeEnabled();
  });

  it('has only what can be done: a final has its plays, a game off the board has nothing', () => {
    const moments = [moment(1, { gameId: 'done' }), moment(2, { gameId: 'gone', matchup: 'ERU–LKS' })];
    render(
      <MomentList moments={moments} actions={actions({ games: [game('done', { status: 'final' })] })} />,
    );
    const [gone, done] = screen.getAllByRole('listitem');
    expect(within(gone!).queryByRole('button')).toBeNull();
    expect(
      within(done!)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Scoring plays']);
  });

  it('opens the whole card for a bout', () => {
    const card = ufcCard('round');
    const bout = moment(1, {
      gameId: card.id,
      sport: 'mma',
      matchup: 'Radcliffe vs. Castilho',
      label: 'Knockdown',
      team: undefined,
      score: undefined,
    });
    render(<MomentList moments={[bout]} actions={actions({ games: [card] })} />);
    expect(screen.getByRole('button', { name: 'Full card: Radcliffe vs. Castilho' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Scoring plays/ })).toBeNull();
  });

  it('is only to read without actions', () => {
    render(<MomentList moments={[moment(1), moment(2), moment(3)]} limit={2} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('MomentsDialog', () => {
  it('is a panel with all of them, and Back closes it', () => {
    const onClose = vi.fn();
    const moments = Array.from({ length: 12 }, (_, i) => moment(i + 1));
    render(<MomentsDialog moments={moments} now={moments[0]!.at} actions={actions()} onClose={onClose} />);
    const panel = screen.getByRole('dialog', { name: 'Moments' });
    expect(within(panel).getAllByRole('listitem')).toHaveLength(12);
    expect(panel).toHaveTextContent(/12 moments · /);
    expect(within(panel).getByRole('button', { name: 'Close' })).toHaveFocus();
    goBack();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('says what will be there before the first one', () => {
    render(<MomentsDialog moments={[]} now={0} actions={actions()} onClose={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Moments' })).toHaveTextContent('Nothing yet.');
    expect(screen.queryByRole('list')).toBeNull();
  });
});
