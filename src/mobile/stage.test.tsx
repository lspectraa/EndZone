import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Dock, ErrorLane, NavBar } from './stage';

type Props = ComponentProps<typeof Dock>;
function dock(over: Partial<Props> = {}) {
  const p: Props = {
    layout: 'one_plus_three',
    onLayout: vi.fn(),
    directorOn: true,
    onDirector: vi.fn(),
    heard: 'PGM',
    volume: 70,
    muted: false,
    onMute: vi.fn(),
    onControls: vi.fn(),
    onUse: vi.fn(),
    hidden: false,
    ...over,
  };
  render(<Dock {...p} />);
  return { p, user: userEvent.setup() };
}

describe('the quick controls under the thumb (ez-033)', () => {
  it('are four buttons: Layout, Director, Audio and Controls', () => {
    dock();
    expect(screen.getByRole('group', { name: 'Quick controls' })).toBeInTheDocument();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      '1+3Layout',
      'Director On',
      'AudioPGM · 70%',
      'Controls',
    ]);
    // The volume bar is in the Controls sheet.
    expect(screen.queryByRole('slider')).toBeNull();
  });

  // Every choice is one tap from the next, and the last goes back to Auto (ez-040).
  it.each<[Props['layout'], string, Props['layout']]>([
    ['auto', 'Layout: Auto layout. Switch to 1 game only', 'single'],
    ['single', 'Layout: 1 game only. Switch to One plus three', 'one_plus_three'],
    ['one_plus_three', 'Layout: One plus three. Switch to Two by two', 'grid'],
    ['grid', 'Layout: Two by two. Switch to Auto layout', 'auto'],
  ])('Layout on %s says what it is and what a tap gives', async (layout, name, next) => {
    const { p, user } = dock({ layout });
    await user.click(screen.getByRole('button', { name }));
    expect(p.onLayout).toHaveBeenCalledExactlyOnceWith(next);
  });

  it('Director turns off and on', async () => {
    const { p, user } = dock();
    const b = screen.getByRole('button', { name: /^Director/ });
    expect(b).toBePressed();
    await user.click(b);
    expect(p.onDirector).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('Audio says what is heard and how loud, and mutes', async () => {
    const { p, user } = dock({ heard: 'BOS–LAL' });
    await user.click(screen.getByRole('button', { name: 'Audio, BOS–LAL · 70%. Mute all streams' }));
    expect(p.onMute).toHaveBeenCalledOnce();
  });

  it('muted, it says Muted and unmutes', () => {
    dock({ muted: true });
    expect(screen.getByRole('button', { name: 'Audio, Muted. Unmute all streams' })).toHaveTextContent(
      'Muted',
    );
  });

  it('while one game is picked out, the first one brings the others back (ez-040)', async () => {
    const one = vi.fn();
    const { user } = dock({ one });
    expect(screen.queryByRole('button', { name: /^Layout/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show all games' }));
    expect(one).toHaveBeenCalledOnce();
  });

  it('out of sight it takes no press', () => {
    dock({ hidden: true });
    expect(screen.getByRole('group', { hidden: true })).toHaveAttribute('inert');
  });
});

describe('the bottom nav (ez-040)', () => {
  it('has one Multiview and News: there is no Live page beside it', async () => {
    const onTab = vi.fn();
    render(<NavBar tab="multiview" onTab={onTab} playing={3} hidden={false} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((b) => b.querySelector('.m-nav-l')?.textContent)).toEqual(['Multiview', 'News']);
    expect(buttons[0]).toHaveAttribute('aria-current', 'page');
    expect(buttons[0]).toHaveAccessibleName(/^Multiview\s?3\s?playing$/);
    await userEvent.setup().click(buttons[1]!);
    expect(onTab).toHaveBeenCalledExactlyOnceWith('news');
  });
});

describe('the error lane (ez-040)', () => {
  it('is empty without an error, and has the words and an icon with one', () => {
    const { container, rerender } = render(<ErrorLane error={null} over={false} />);
    const lane = container.querySelector('.m-lane')!;
    expect(lane).toBeEmptyDOMElement();
    expect(lane).not.toHaveAttribute('data-on');
    rerender(<ErrorLane error={{ id: 'e1', text: 'Not saved' }} over />);
    expect(lane).toHaveAttribute('data-on');
    expect(lane).toHaveAttribute('data-over');
    expect(screen.getByText('Not saved').closest('.m-toast')).toHaveClass('error');
    // It is read out, and never takes the focus.
    expect(lane).toHaveAttribute('aria-live', 'polite');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
