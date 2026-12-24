import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { game } from '../test/fixtures';
import { StoryRotator } from './StoryRotator';

describe('StoryRotator', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('has three faces and the dots switch them', async () => {
    const user = userEvent.setup();
    render(<StoryRotator game={game('g')} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Score', 'Situation', 'Key numbers']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    await user.click(tabs[1]!);
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('1st & Goal · IWS 4')).toBeInTheDocument();
  });

  it('does not start a timer when motion is reduced', () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const set = vi.spyOn(window, 'setInterval');
    render(<StoryRotator game={game('g')} />);
    expect(set).not.toHaveBeenCalled();
  });

  it('goes on after a scroll that starts on it (ez-025)', () => {
    vi.useFakeTimers();
    render(<StoryRotator game={game('g')} />);
    const card = screen.getByRole('region', { name: 'The story right now' });
    const face = () =>
      screen.getAllByRole('tab').findIndex((t) => t.getAttribute('aria-selected') === 'true');
    fireEvent.pointerDown(card);
    act(() => vi.advanceTimersByTime(12_000));
    expect(face()).toBe(0);
    // The page takes the touch to scroll: a cancel, never a release.
    fireEvent.pointerCancel(card);
    act(() => vi.advanceTimersByTime(6_000));
    expect(face()).toBe(1);
  });
});
