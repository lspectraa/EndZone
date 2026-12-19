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
});
