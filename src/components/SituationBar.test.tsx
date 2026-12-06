import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { game } from '../test/fixtures';
import { SituationBar } from './SituationBar';

describe('SituationBar', () => {
  it('draws the football strip, the ball and the red zone', () => {
    const { container } = render(<SituationBar game={game('g')} spoilerFree={false} />);
    expect(screen.getByText('1st & Goal')).toBeInTheDocument();
    expect(screen.getByText(/CWT ball/)).toBeInTheDocument();
    const ball = container.querySelector('.ball');
    expect(ball).toHaveAttribute('data-spot', '96');
    expect(ball).toHaveStyle({ left: '88.64%' });
    expect(container.querySelector('[data-rz="1"]')).toBeTruthy();
  });

  it('goes idle in a break or at halftime, and hides the spot when spoiler-free', () => {
    const { rerender } = render(<SituationBar game={game('g', { breakState: 'break', clockLabel: 'Q4 1:02' })} spoilerFree={false} />);
    expect(screen.getByText('Commercial · Q4 1:02')).toBeInTheDocument();
    rerender(<SituationBar game={game('g', { status: 'halftime' })} spoilerFree={false} />);
    expect(screen.getByText('Halftime · back when play resumes')).toBeInTheDocument();
    rerender(<SituationBar game={game('g')} spoilerFree />);
    expect(screen.getByText(/situation hidden · spoiler-free/)).toBeInTheDocument();
    expect(screen.queryByText(/ball/)).toBeNull();
  });

  it('hides hoops and hockey rows the feed did not send', () => {
    const { rerender } = render(
      <SituationBar game={game('h', { sport: 'basketball', clockLabel: 'Q4 3:12', possession: 'away' })} spoilerFree={false} />,
    );
    expect(screen.getByText('Q4 3:12')).toBeInTheDocument();
    expect(screen.queryByText(/run/)).toBeNull();
    expect(screen.queryByText(/Fouls/)).toBeNull();
    rerender(<SituationBar game={game('k', { sport: 'hockey', clockLabel: '8:41' })} spoilerFree={false} />);
    expect(screen.getByText('8:41')).toBeInTheDocument();
    expect(screen.queryByText(/power play/)).toBeNull();
    expect(screen.queryByText(/Shots/)).toBeNull();
  });
});
