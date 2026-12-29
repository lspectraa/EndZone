import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { breakdown, moment, snapshot } from '../test/fixtures';
import { Rail } from './Rail';

// Fictional placeholder data only.
function show(over: Partial<Parameters<typeof Rail>[0]> = {}) {
  const snap = snapshot();
  return render(
    <Rail
      now={snap.now}
      scores={snap.scores}
      featured={0}
      news={[]}
      tiles={snap.tiles}
      games={snap.games}
      onShow={() => {}}
      onRemove={() => {}}
      onOpen={() => {}}
      {...over}
    />,
  );
}

describe('Rail director list', () => {
  it('lists tiles in director order with their reasons and scores', () => {
    const { container } = show();
    const list = screen.getByRole('heading', { name: /Director/ }).parentElement?.querySelector('ol');
    expect(list).toBeTruthy();
    const rows = within(list as HTMLElement).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveAccessibleName(
      '1. NCAA Football · CWT–IWS: Two-minute drill, Q4 2:11, score 112.5, featured',
    );
    expect(rows[0]).toHaveClass('on', 'r-late');
    expect(rows[1]).toHaveTextContent('Upset alert, Q3 8:15');
    expect(container.querySelectorAll('.dl-bar')).toHaveLength(3);
    expect(container.querySelectorAll('.dl-v').item(0)).toHaveTextContent('112.5');
    expect(container.querySelectorAll('.dl-v').item(1)).toHaveTextContent('70.0');
    expect(container.querySelectorAll('.dl-v').item(2)).toHaveTextContent('12.0');
    expect(rows[0]).not.toHaveAttribute('title');
    expect(screen.getByText('next up, in order')).toBeInTheDocument();
  });

  it('marks a highlight, an early switch and garbage time, in words', () => {
    const snap = snapshot();
    const scores = [
      { ...snap.scores[1]!, content: 'highlight_or_replay' as const, anticipation: true },
      {
        ...snap.scores[0]!,
        tile: 3,
        matchup: 'LKS–ERU',
        score: 4,
        garbage: true,
        reason: 'best_available' as const,
        reasonText: 'Live — LKS–ERU',
        breakdown: breakdown(4, { liveness: 0.1 }),
      },
    ];
    show({ scores, featured: 1 });
    const hl = screen.getByRole('listitem', { name: /ERU–LKS/ });
    expect(hl).toHaveAccessibleName(
      '1. NCAA Football · ERU–LKS: Upset alert, Q3 8:15 · highlight · coming up, score 70.0, featured',
    );
    const gt = screen.getByRole('listitem', { name: /Best available/ });
    expect(gt).toHaveTextContent('garbage time');
    expect(gt).toHaveTextContent('4.0');
  });

  it('says a tile in break is in a break, and still shows its score', () => {
    show();
    const row = screen.getByRole('listitem', { name: /SAM–HPU/ });
    expect(row).toHaveAccessibleName('3. NCAA Football · SAM–HPU: In a break, score 12.0');
    expect(row).toHaveClass('ex');
    expect(row).toHaveTextContent('12.0');
  });

  it('says how the order works without the cut numbers', () => {
    show({ lookahead: true });
    expect(screen.getByText(/Ranked by what is happening now/)).toBeInTheDocument();
    expect(screen.getByText(/looks ahead/)).toBeInTheDocument();
    expect(screen.queryByText(/A cut needs/)).toBeNull();
    expect(screen.queryByText(/×0.55/)).toBeNull();
  });

  it("calls soccer's only intermission the pause before extra time", () => {
    const snap = snapshot();
    const games = snap.games.map((g, i) =>
      i === 0 ? { ...g, sport: 'soccer' as const, status: 'intermission' as const } : g,
    );
    show({ games });
    const row = screen.getAllByRole('listitem')[0]!;
    expect(row).toHaveTextContent('Before extra time');
  });

  it('opens news by id', async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    show({
      onOpen,
      news: [
        {
          id: 'n1',
          source: 'placeholder',
          builtin: false,
          headline: 'Ember Ridge’s walk-on QB has three total TDs',
          at: 640_000,
          image: null,
          sport: null,
          teams: [],
          gameId: null,
          yourTeam: false,
          onTile: null,
          alsoIn: 0,
        },
      ],
    });
    await user.click(screen.getByRole('button', { name: /Ember Ridge/ }));
    expect(onOpen).toHaveBeenCalledWith('n1');
  });
});

describe('Rail with a followed list (ez-031)', () => {
  const list = (
    <section className="rail-list">
      <button type="button">Switch list</button>
    </section>
  );
  const streams = () => screen.getByRole('heading', { name: /On the grid/ }).parentElement!;

  it('puts it first in the panel', () => {
    const { container } = show({ list });
    expect(container.querySelector('.rail')!.firstElementChild).toHaveClass('rail-list');
  });

  it('Up goes to it from the first stream only', async () => {
    const user = userEvent.setup();
    show({ list });
    const rows = within(streams()).getAllByRole('listitem');
    const second = within(rows[1]!).getByRole('button', { name: /^Remove/ });
    second.focus();
    await user.keyboard('{ArrowUp}');
    expect(second).toHaveFocus();
    within(rows[0]!)
      .getByRole('button', { name: /^Remove/ })
      .focus();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('button', { name: 'Switch list' })).toHaveFocus();
  });

  it('leaves Up alone with no list', async () => {
    const user = userEvent.setup();
    show();
    const first = within(streams()).getAllByRole('button')[0]!;
    first.focus();
    await user.keyboard('{ArrowUp}');
    expect(first).toHaveFocus();
  });
});

describe('Rail moments (ez-056)', () => {
  const momentActions = {
    games: snapshot().games,
    isOpen: () => true,
    isFinding: () => false,
    show: vi.fn(),
    openPlays: vi.fn(),
  };

  it('has the newest three after the director, and opens the rest', async () => {
    const onMoments = vi.fn();
    const moments = [1, 2, 3, 4].map((id) => moment(id, { label: `Play ${id}` }));
    show({ moments, momentActions, onMoments });
    const part = screen.getByRole('region', { name: /^Moments/ });
    expect(part).toHaveTextContent('newest first');
    expect(
      within(part)
        .getAllByRole('listitem')
        .map((li) => li.querySelector('b')?.textContent),
    ).toEqual(['Play 4', 'Play 3', 'Play 2']);
    const director = screen.getByRole('heading', { name: /Director/ });
    expect(director.compareDocumentPosition(part) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const user = userEvent.setup();
    await user.click(within(part).getAllByRole('button', { name: /^Show this game/ })[0]!);
    expect(momentActions.show).toHaveBeenCalledWith(momentActions.games[0]);
    await user.click(within(part).getByRole('button', { name: 'All moments' }));
    expect(onMoments).toHaveBeenCalledTimes(1);
  });

  it('names the day summary on its button once the day is over (ez-065)', () => {
    show({ moments: [moment(1)], momentActions, daySummary: true });
    expect(screen.getByRole('button', { name: 'Day summary and all moments' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'All moments' })).toBeNull();
  });

  it('says what it is for before there is one', () => {
    show({ momentActions });
    const part = screen.getByRole('region', { name: /^Moments/ });
    expect(part).toHaveTextContent('none yet');
    expect(within(part).queryByRole('button')).toBeNull();
  });
});
