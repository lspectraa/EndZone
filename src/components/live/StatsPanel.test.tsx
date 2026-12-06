import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { game } from '../../test/fixtures';
import { StatsPanel } from './StatsPanel';

describe('StatsPanel', () => {
  it('starts collapsed, expands, and says when the feed has no stats', async () => {
    const user = userEvent.setup();
    render(<StatsPanel game={game('g')} spoilerFree={false} />);
    const btn = screen.getByRole('button', { name: /Show stats/ });
    expect(btn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Stats show up here when the feed has them.')).toBeInTheDocument();
    await user.click(btn);
    expect(screen.getByRole('button', { name: /Hide stats/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('dashes the numbers when spoiler-free is on', () => {
    render(
      <StatsPanel
        game={game('g', { teamStats: [['yds', '412', '356']] })}
        spoilerFree
      />,
    );
    const scores = document.querySelectorAll('[data-spoiler="score"]');
    expect(scores).toHaveLength(2);
    for (const el of scores) expect(el).toHaveTextContent('–');
  });

  it('draws made-of-attempted and percent rows without a broken bar', () => {
    const { container } = render(
      <StatsPanel
        game={game('c', {
          sport: 'college_basketball',
          teamStats: [
            ['3-pointers', '6/18', '6/15'],
            ['Possession %', '47.7', '52.3'],
          ],
        })}
        spoilerFree={false}
      />,
    );
    expect(screen.getByText('2 stats · College basketball')).toBeInTheDocument();
    const bars = [...container.querySelectorAll<HTMLElement>('.sx-b i')].map((i) => i.style.width);
    expect(bars).toEqual(['50%', '48%']);
    expect(screen.getByText('6/18')).toBeInTheDocument();
  });
});
