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
});
