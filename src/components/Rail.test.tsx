import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { breakdown, snapshot } from '../test/fixtures';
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
  it('lists tiles in director order with their feature scores and reasons', () => {
    const { container } = show();
    const list = screen.getByRole('heading', { name: /Director/ }).parentElement?.querySelector('ol');
    expect(list).toBeTruthy();
    const rows = within(list as HTMLElement).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveAccessibleName(
      'CWT–IWS: feature score 112.5, Live — CWT two-minute drill, featured',
    );
    expect(rows[0]).toHaveClass('on', 'r-late');
    expect(rows[0]).toHaveTextContent('Live — CWT two-minute drill');
    expect(rows[0]).toHaveTextContent('112.5');
    expect(rows[1]).toHaveTextContent('70.0');
    expect(container.querySelector('.dl-bar')).not.toBeNull();
    expect(container.querySelector('.dl-v')).not.toBeNull();
    expect(rows[0]).toHaveAttribute('title', 'Situation 112.5 = 112.5');
  });

  it('marks a highlight, an early switch and garbage time', () => {
    const snap = snapshot();
    const scores = [
      snap.scores[1]!,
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
    const hl = screen.getByRole('listitem', { name: /^ERU–LKS/ });
    expect(hl).toHaveAccessibleName(
      'ERU–LKS: feature score 70.0, Highlight — ERU upset in progress, highlight, coming up, featured',
    );
    expect(within(hl).getByText('Highlight')).toBeInTheDocument();
    expect(within(hl).getByText('Coming up')).toBeInTheDocument();
    const gt = screen.getByRole('listitem', { name: /^LKS–ERU/ });
    expect(within(gt).getByText('Garbage time')).toBeInTheDocument();
    expect(gt).toHaveTextContent('4.0');
  });

  it('says a tile in break is excluded, and still shows its feature score', () => {
    show();
    const row = screen.getByRole('listitem', { name: /^SAM–HPU/ });
    expect(row).toHaveAccessibleName('SAM–HPU: feature score 12.0, excluded, Break');
    expect(row).toHaveClass('ex');
    expect(within(row).getByText('Break')).toBeInTheDocument();
    expect(row).toHaveTextContent('12.0');
  });

  it('shows the reason on every scored row and the formula on hover', () => {
    const { container } = show();
    const why = [...container.querySelectorAll('.dl-why')].map((e) => e.textContent);
    expect(why).toEqual([
      'Live — CWT two-minute drill',
      'Highlight — ERU upset in progressHighlightComing up',
      'Break',
    ]);
    expect(screen.getByRole('listitem', { name: /^CWT–IWS/ })).toHaveAttribute(
      'title',
      'Situation 112.5 = 112.5',
    );
  });

  it('says what a cut needs, from stickiness and the switch margin', () => {
    show({ stickiness: 10, margin: 12, highlightDiscount: 0.55, lookahead: true });
    expect(screen.getByText(/A cut needs \+22/)).toBeInTheDocument();
    expect(screen.getByText(/highlights ×0.55/)).toBeInTheDocument();
    expect(screen.getByText(/looks ahead/)).toBeInTheDocument();
    expect(screen.queryByText(/Min dwell|red-zone lock/i)).toBeNull();
    expect(screen.queryByText('Ranked by what is happening · no score shown')).toBeNull();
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

  it('shows each director score on the panel', () => {
    const { container } = show();
    const values = [...container.querySelectorAll('.dl-v')].map((e) => e.textContent);
    expect(values).toEqual(snapshot().scores.map((r) => r.score.toFixed(1)));
  });
});
