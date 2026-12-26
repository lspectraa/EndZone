import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LandscapeRail } from './LandscapeRail';

type Props = Parameters<typeof LandscapeRail>[0];
const rail = (over: Partial<Props> = {}) => (
  <LandscapeRail tab="multiview" onTab={vi.fn()} onSettings={vi.fn()} badge={2} {...over} />
);

describe('LandscapeRail', () => {
  it('the two pages and Settings, each an icon over its name (ez-033, ez-040)', async () => {
    const user = userEvent.setup();
    const onTab = vi.fn();
    const onSettings = vi.fn();
    render(rail({ onTab, onSettings }));
    const nav = screen.getByRole('navigation', { name: 'Sections' });
    const buttons = within(nav).getAllByRole('button');
    expect(buttons.map((b) => b.querySelector('span')?.textContent)).toEqual([
      'Multiview',
      'News',
      'Settings',
    ]);
    // It was words only.
    for (const b of buttons) expect(b.querySelector('svg')).not.toBeNull();
    expect(screen.getByRole('button', { name: /^Multiview/ })).toHaveAttribute('aria-current', 'page');
    expect(nav).toHaveTextContent('2');
    await user.click(screen.getByRole('button', { name: 'News' }));
    expect(onTab).toHaveBeenCalledWith('news');
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onSettings).toHaveBeenCalledOnce();
    expect(onTab).toHaveBeenCalledTimes(1);
  });

  it('says what the number on Multiview is (ez-025)', () => {
    // It was read out as "Multiview2".
    const { rerender } = render(rail());
    expect(screen.getByRole('button', { name: 'Multiview, 2 playing' })).toHaveTextContent('Multiview2');
    rerender(rail({ badge: 0 }));
    expect(screen.getByRole('button', { name: 'Multiview' })).toBeInTheDocument();
  });

  it('has one current page: Settings while it is open', () => {
    render(rail({ settings: true }));
    expect(screen.getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: /^Multiview/ })).not.toHaveAttribute('aria-current');
  });
});
