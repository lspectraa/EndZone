import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LandscapeRail } from './LandscapeRail';

describe('LandscapeRail', () => {
  it('three items', async () => {
    const user = userEvent.setup();
    const onTab = vi.fn();
    render(<LandscapeRail tab="home" onTab={onTab} badge={2} />);
    const nav = screen.getByRole('navigation', { name: 'Sections' });
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((b) => b.textContent?.replace(/\d+$/, ''))).toEqual(['Live', 'Multiview', 'News']);
    expect(screen.getByRole('button', { name: 'Live' })).toHaveAttribute('aria-current', 'page');
    expect(nav).toHaveTextContent('2');
    await user.click(screen.getByRole('button', { name: 'News' }));
    expect(onTab).toHaveBeenCalledWith('news');
  });

  it('says what the number on Multiview is (ez-025)', () => {
    // It was read out as "Multiview2".
    const { rerender } = render(<LandscapeRail tab="home" onTab={vi.fn()} badge={2} />);
    expect(screen.getByRole('button', { name: 'Multiview, 2 playing' })).toHaveTextContent('Multiview2');
    rerender(<LandscapeRail tab="home" onTab={vi.fn()} badge={0} />);
    expect(screen.getByRole('button', { name: 'Multiview' })).toBeInTheDocument();
  });
});
