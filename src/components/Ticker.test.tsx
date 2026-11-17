import { render, screen } from '@testing-library/react';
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

  it('leaves football items as they were', () => {
    const { container } = render(<Ticker games={[game('g1')]} featuredGame={null} />);
    expect(container.querySelector('.tk-q')).toHaveTextContent('Q4 2:11');
    expect(container.querySelector('.tk-outs')).toBeNull();
    expect(screen.getAllByText('1st & Goal · IWS 4')[0]).toBeInTheDocument();
  });
});
