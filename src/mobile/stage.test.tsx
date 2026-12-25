import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Dock } from './stage';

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

  it.each<[Props['layout'], string, Props['layout']]>([
    ['one_plus_three', 'Layout 1+3. Switch to 2×2', 'grid'],
    ['grid', 'Layout 2×2. Switch to 1+3', 'one_plus_three'],
    ['single', 'Layout 1. Switch to 1+3', 'one_plus_three'],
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
    const { p, user } = dock({ heard: 'T3' });
    await user.click(screen.getByRole('button', { name: 'Audio, T3 · 70%. Mute all streams' }));
    expect(p.onMute).toHaveBeenCalledOnce();
  });

  it('muted, it says Muted and unmutes', () => {
    dock({ muted: true });
    expect(screen.getByRole('button', { name: 'Audio, Muted. Unmute all streams' })).toHaveTextContent(
      'Muted',
    );
  });

  it('in the player sideways the first one goes back', async () => {
    const run = vi.fn();
    const { user } = dock({ back: { to: 'Live', run } });
    expect(screen.queryByRole('button', { name: /^Layout/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Back to Live' }));
    expect(run).toHaveBeenCalledOnce();
  });

  it('out of sight it takes no press', () => {
    dock({ hidden: true });
    expect(screen.getByRole('group', { hidden: true })).toHaveAttribute('inert');
  });
});
