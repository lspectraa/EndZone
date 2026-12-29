import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { baseballGame, game } from '../test/fixtures';
import { Ticker } from './Ticker';

describe('Ticker', () => {
  it('shows the inning and outs for baseball, in words for screen readers', () => {
    const { container } = render(<Ticker games={[baseballGame('b1')]} featuredGame={null} />);
    expect(container.querySelector('.tk-q')).toHaveTextContent('▼8');
    expect(container.querySelectorAll('.tk-outs i.on')).toHaveLength(1);
    expect(screen.getByText('Bot 8th')).toHaveClass('sr-only');
    expect(screen.getByText('1 out')).toHaveClass('sr-only');
  });

  it('labels a weather delay and a postponed game', () => {
    render(
      <Ticker
        games={[
          baseballGame('b1', { status: 'delayed', breakState: 'delay', clockLabel: 'DELAY' }),
          baseballGame('b2', { status: 'postponed', breakState: 'final', clockLabel: 'PPD' }),
        ]}
        featuredGame={null}
      />,
    );
    expect(screen.getAllByText('Delay')[0]).toHaveClass('tk-b');
    expect(screen.getAllByText('Postponed')[0]).toHaveClass('tk-b');
    expect(screen.queryByText('Final')).toBeNull();
  });

  it('takes no focus, whether the row fits or runs (nothing in it can be picked)', () => {
    const scrollWidth = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get');
    const clientWidth = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    try {
      for (const width of [600, 2000]) {
        scrollWidth.mockReturnValue(width);
        const { container, unmount } = render(
          <Ticker games={[game('g1'), game('g2')]} featuredGame={null} />,
        );
        const ticker = screen.getByRole('region', { name: 'Live scores' });
        expect(ticker).not.toHaveAttribute('tabindex');
        expect(container.querySelector('[tabindex], button, a[href]')).toBeNull();
        ticker.focus();
        expect(document.activeElement).not.toBe(ticker);
        unmount();
      }
      // Reduced motion: an overflowing row scrolls, so a keyboard can focus it (a controller can't).
      render(<Ticker games={[game('g1'), game('g2')]} featuredGame={null} reducedMotion />);
      const box = screen.getByRole('region', { name: 'Live scores' });
      expect(box).toHaveAttribute('tabindex', '0');
      expect(box).toHaveAttribute('data-pad-skip');
    } finally {
      scrollWidth.mockRestore();
      clientWidth.mockRestore();
    }
  });

  it('leaves football items as they were', () => {
    const { container } = render(<Ticker games={[game('g1')]} featuredGame={null} />);
    expect(container.querySelector('.tk-q')).toHaveTextContent('Q4 2:11');
    expect(container.querySelector('.tk-outs')).toBeNull();
    expect(screen.getAllByText('1st & Goal · IWS 4')[0]).toBeInTheDocument();
  });

  it('draws each team logo on the score ribbon when the feed gave one', () => {
    const logo =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const g = game('g1');
    const { container } = render(
      <Ticker
        games={[{ ...g, away: { ...g.away, logo }, home: { ...g.home, logo } }]}
        featuredGame={null}
      />,
    );
    const marks = container.querySelectorAll('.tk-run:not([aria-hidden]) .tk-t img');
    expect(marks).toHaveLength(2);
    expect(marks[0]).toHaveAttribute('src', logo);
  });
});
