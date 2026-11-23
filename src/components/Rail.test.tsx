import { render, screen, within } from '@testing-library/react';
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
      stickiness={10}
      margin={12}
      highlightDiscount={0.55}
      lookahead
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
  it('lists every tile’s feature score with its reason, best first', () => {
    show();
    const list = screen.getByRole('heading', { name: /Director/ }).nextElementSibling as HTMLElement;
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveAccessibleName('CWT–IWS: feature score 113, Live — CWT two-minute drill, featured');
    expect(rows[0]).toHaveClass('on', 'r-late');
    expect(rows[0]).toHaveTextContent('Live — CWT two-minute drill');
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
      'ERU–LKS: feature score 70, Highlight — ERU upset in progress, highlight, coming up, featured',
    );
    expect(within(hl).getByText('Highlight')).toBeInTheDocument();
    expect(within(hl).getByText('Coming up')).toBeInTheDocument();
    const gt = screen.getByRole('listitem', { name: /^LKS–ERU/ });
    expect(within(gt).getByText('Garbage time')).toBeInTheDocument();
  });

  it('says a tile in break is excluded, with no score', () => {
    show();
    const row = screen.getByRole('listitem', { name: /^SAM–HPU/ });
    expect(row).toHaveAccessibleName('SAM–HPU: excluded, break');
    expect(row).toHaveClass('ex');
  });

  it('scales bars to the top score, since scores can pass 100', () => {
    const { container } = show();
    const bars = [...container.querySelectorAll<HTMLElement>('.dl-bar i')].map((b) => b.style.width);
    expect(bars[0]).toBe('100%');
    expect(parseFloat(bars[1]!)).toBeCloseTo((100 * 70) / 112.5, 1);
    expect(bars[2]).toBe('0%');
  });

  it('shows the reason line only for the featured row and rows with a marker', () => {
    const { container } = show();
    const why = [...container.querySelectorAll('.dl-why')].map((e) => e.textContent);
    expect(why).toEqual([
      'Live — CWT two-minute drill',
      'Highlight — ERU upset in progressHighlightComing up',
    ]);
    // Every row still says why in its name and its tooltip.
    expect(screen.getByRole('listitem', { name: /^CWT–IWS/ })).toHaveAttribute(
      'title',
      'Situation 112.5 = 112.5',
    );
  });

  it('states the hysteresis rule instead of a dwell or a red-zone lock', () => {
    show();
    const rules = screen.getByText(/A cut needs \+22 · highlights ×0\.55/);
    expect(rules).toHaveTextContent('looks ahead · breaks never featured');
    expect(rules).toHaveAttribute('title', expect.stringContaining('Stickiness 10 + margin 12'));
    expect(screen.queryByText(/Min dwell|red-zone lock/i)).toBeNull();
  });
});
