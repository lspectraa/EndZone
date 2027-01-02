import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { playoffSnapshot } from '../../test/playoff';
import type { BracketMatchup, DataStatus, GameView, UiSnapshot } from '../../types';
import { BracketNotes, BracketTree, NoBracket, type BracketActions } from './BracketBoard';

// Fictional placeholder data only.
const DOWN: DataStatus = {
  kind: 'offline',
  severity: 'warning',
  title: 'Offline',
  message: 'Scores are from 3 minutes ago.',
  retryInMs: null,
  dataAgeMs: 180_000,
  actions: [],
};

function show(snap: UiSnapshot = playoffSnapshot(), over: Partial<BracketActions> = {}, from?: string) {
  const actions: BracketActions = {
    games: snap.games,
    isOpen: () => false,
    isFinding: () => false,
    show: vi.fn<(g: GameView) => void>(),
    open: vi.fn<(g: GameView) => void>(),
    ...over,
  };
  render(<BracketTree bracket={snap.brackets![0]!} now={snap.now} actions={actions} from={from} />);
  return { actions, user: userEvent.setup() };
}

const round = (name: string) => screen.getByRole('region', { name });
const cards = (name: string) => within(round(name)).getAllByRole('listitem');

/** "3 Bristlecone 30", top and bottom. */
const sides = (card: HTMLElement) =>
  [...card.querySelectorAll('.bk-slot')].map((s) =>
    ['.bk-seed', '.bk-name', '.bk-score']
      .map((part) => s.querySelector(part)?.textContent)
      .filter(Boolean)
      .join(' '),
  );

/** The demo snapshot with the live quarterfinal changed. */
function live(over: Partial<BracketMatchup>): UiSnapshot {
  const snap = playoffSnapshot();
  const b = snap.brackets[0]!;
  const rounds = b.rounds.map((r) => ({
    ...r,
    matchups: r.matchups.map((m) => (m.gameId === 'g6' ? { ...m, ...over } : m)),
  }));
  return { ...snap, brackets: [{ ...b, rounds }] };
}

describe('the bracket (ez-090)', () => {
  it('has a column for each round, with seeds, scores, statuses and who goes on', () => {
    show();
    const names = ['First Round', 'Quarterfinals', 'Semifinals', 'National Championship'];
    expect(names.map((n) => cards(n).length)).toEqual([4, 4, 2, 1]);
    expect(round('Quarterfinals')).toHaveAttribute('data-current');
    expect(cards('First Round')[3]).toHaveTextContent('Final/OT');
    expect(sides(cards('First Round')[3]!)).toEqual(['7 Stonebridge Tech 38', '10 Foxglove 35']);
    const won = cards('First Round')[3]!.querySelectorAll('[data-won], [data-lost]');
    expect([...won].map((s) => s.hasAttribute('data-won'))).toEqual([true, false]);
    expect(cards('Quarterfinals')[1]).toHaveTextContent('Q3 4:56Lantern Bowl');
    expect(sides(cards('Quarterfinals')[1]!)).toEqual(['1 Juniper Flats 14', '8 Quarry Hill 23']);
    // Winners are in the next round before it has a score.
    expect(sides(cards('Semifinals')[1]!)).toEqual(['3 Bristlecone', '2 Larkspur State']);
    expect(sides(cards('Semifinals')[0]!)).toEqual(['Winner of NGT–CPM', 'Winner of JFS–QHU']);
  });

  it('opens the page of a live, a later and a finished game', async () => {
    const { actions, user } = show();
    await user.click(
      screen.getByRole('button', { name: /^Quarterfinals: Juniper Flats 14, Quarry Hill 23/ }),
    );
    await user.click(screen.getByRole('button', { name: /^Quarterfinals: Northgate, Copper Mesa, / }));
    await user.click(screen.getByRole('button', { name: /^First Round: Copper Mesa 31, Union Falls 17/ }));
    expect(vi.mocked(actions.open).mock.calls.map(([g]) => g.id)).toEqual([
      'g6',
      'playoff-r2-1',
      'playoff-r1-1',
    ]);
    expect(actions.show).not.toHaveBeenCalled();
  });

  it('has Watch on a game that is on, and on no other', async () => {
    const { actions, user } = show();
    const watch = screen.getAllByRole('button', { name: /^Watch/ });
    expect(watch).toHaveLength(1);
    await user.click(watch[0]!);
    expect(vi.mocked(actions.show).mock.calls.map(([g]) => g.id)).toEqual(['g6']);
    expect(actions.open).not.toHaveBeenCalled();
  });

  it('says that a game is on a tile, and that its stream is being looked up', () => {
    show(undefined, { isOpen: (id) => id === 'g6' });
    expect(screen.getByRole('button', { name: 'Watching: Juniper Flats, Quarry Hill' })).toBeEnabled();
  });

  it('cannot be pressed twice while it looks for a stream', () => {
    show(undefined, { isFinding: (id) => id === 'g6' });
    expect(
      screen.getByRole('button', { name: 'Finding a stream: Juniper Flats, Quarry Hill' }),
    ).toBeDisabled();
  });

  it('keeps a score back that the stream has not reached', () => {
    const slots = live({}).brackets![0]!.rounds[1]!.matchups[1]!.slots;
    const hidden = slots.map((s) => ({ ...s, score: undefined })) as BracketMatchup['slots'];
    show(live({ scorePending: true, slots: hidden }));
    expect(cards('Quarterfinals')[1]!.querySelector('.bk-score')).toBeNull();
    expect(cards('Quarterfinals')[1]).toHaveTextContent('Live');
  });

  it('has no page for a game that is not scheduled, or not on the board', () => {
    show(playoffSnapshot('early'));
    expect(within(round('First Round')).queryAllByRole('button')).toEqual([]);
    expect(cards('First Round')[0]).toHaveTextContent('Not scheduled yetTBDTBD');
    // The semifinals have a date and a place, but no teams.
    expect(within(round('Semifinals')).getAllByRole('button')).toHaveLength(2);
  });

  it('shows a game that has just left the board without a button', () => {
    const snap = playoffSnapshot();
    show({ ...snap, games: snap.games.filter((g) => g.id !== 'playoff-r1-1') });
    expect(within(round('First Round')).getAllByRole('button')).toHaveLength(3);
    expect(sides(cards('First Round')[0]!)).toEqual(['5 Copper Mesa 31', '12 Union Falls 17']);
  });

  it('marks the game whose page it was opened from', () => {
    show(undefined, {}, 'g6');
    expect(document.querySelectorAll('[data-from]')).toHaveLength(1);
    expect(cards('Quarterfinals')[1]!.querySelector('[data-from]')).not.toBeNull();
  });
});

describe('with no bracket, or trouble with the scores', () => {
  it('says why there is none', () => {
    render(<NoBracket />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'No playoff bracket right now.The bracket comes from the scoreboard.',
    );
  });

  it('says what the scoreboard’s trouble is instead', () => {
    render(<NoBracket status={DOWN} />);
    expect(screen.getByRole('status')).toHaveTextContent('Offline. Scores are from 3 minutes ago.');
  });

  it('puts the trouble above a bracket it still has, and nothing when all is well', () => {
    const { container, rerender } = render(<BracketNotes note={null} status={null} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<BracketNotes note="The teams are not set yet." status={DOWN} />);
    expect(screen.getByRole('status')).toHaveTextContent('Offline. Scores are from 3 minutes ago.');
    expect(screen.getByRole('status')).toHaveTextContent('The teams are not set yet.');
  });
});
