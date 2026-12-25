import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { game } from '../test/fixtures';
import type { LinearChannel } from '../types';
import { Home } from './Home';

const noop = () => undefined;

const channels: LinearChannel[] = [
  { id: 'a', type: 'linear', name: 'Alpha Net', description: '', manifestUrl: 'https://example.invalid/a' },
  { id: 'b', type: 'linear', name: 'Beta Net', description: '', manifestUrl: 'https://example.invalid/b' },
];

/** The game card in All games (the hero and Recommended today show the same game). */
const card = () =>
  within(screen.getByRole('region', { name: 'All games' }))
    .getByRole('button', { name: 'Open Coldwater Tech at Ironwood State' })
    .closest('li')!;
const menu = () => screen.queryByRole('menu');
const items = () =>
  within(menu()!)
    .getAllByRole('menuitem')
    .map((b) => b.textContent);

describe('card menus on the Live page (right-click, the ContextMenu key, hold A)', () => {
  beforeEach(() => {
    localStorage.removeItem('endzone.live.collapsed');
    localStorage.removeItem('endzone.live.view');
    localStorage.removeItem('endzone.channels.pinned');
  });

  it('opens a game card’s menu on a right-click, with watch, select, both stars and details', async () => {
    const onToggleTeam = vi.fn();
    const user = userEvent.setup();
    render(<Home games={[game('g1')]} onPlay={noop} onWatch={noop} onToggleTeam={onToggleTeam} />);
    fireEvent.contextMenu(within(card()).getByText('Coldwater Tech'));
    expect(menu()).toHaveAccessibleName('Coldwater Tech at Ironwood State');
    expect(items()).toEqual([
      'Watch',
      'Select for the multiview',
      'Favorite Coldwater Tech',
      'Favorite Ironwood State',
      'Details',
    ]);
    await user.click(within(menu()!).getByRole('menuitem', { name: 'Favorite Ironwood State' }));
    expect(onToggleTeam).toHaveBeenCalledWith({
      id: 'iws',
      name: 'Ironwood State',
      abbr: 'IWS',
      sport: 'college_football',
    });
    expect(menu()).toBeNull();
  });

  it('opens from the ContextMenu key with the first item focused; Esc closes it and focus goes back', () => {
    render(<Home games={[game('g1')]} onPlay={noop} onWatch={noop} onToggleTeam={noop} />);
    const watch = within(card()).getByRole('button', { name: 'Watch Coldwater Tech at Ironwood State' });
    watch.focus();
    fireEvent.keyDown(watch, { key: 'ContextMenu' });
    expect(document.activeElement).toBe(within(menu()!).getByRole('menuitem', { name: 'Watch' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(watch);
  });

  it('selects a game for the multiview from the hero’s menu', async () => {
    const user = userEvent.setup();
    render(<Home games={[game('g1')]} onPlay={noop} onWatch={noop} />);
    const hero = screen.getByRole('article', { name: /Coldwater Tech at Ironwood State/ });
    fireEvent.contextMenu(hero);
    await user.click(within(menu()!).getByRole('menuitem', { name: 'Select for the multiview' }));
    expect(screen.getByRole('region', { name: 'Selected games' })).toHaveTextContent('1 selected');
    fireEvent.contextMenu(hero);
    expect(items()).toContain('Unselect');
  });

  it('pins a channel from its card’s menu', async () => {
    const user = userEvent.setup();
    render(<Home games={[game('g')]} channels={channels} onPlay={noop} onWatch={noop} />);
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Watch Beta Net' }));
    expect(menu()).toHaveAccessibleName('Beta Net');
    expect(items()).toEqual(['Watch', 'Pin']);
    await user.click(within(menu()!).getByRole('menuitem', { name: 'Pin' }));
    expect(screen.getByRole('button', { name: 'Unpin Beta Net' })).toHaveAttribute('aria-pressed', 'true');
    const grid = screen.getByRole('list', { name: /Channels, two rows/ });
    expect(within(grid).getAllByRole('listitem')[0]).toHaveTextContent('Beta Net');
  });

  it('has Add to Multiview, and Remove from Multiview once the channel is on a tile (ez-030)', async () => {
    const user = userEvent.setup();
    const onToggleChannel = vi.fn();
    const home = (onTile: string | null, pendingId: string | null = null) => (
      <Home
        games={[game('g')]}
        channels={channels}
        pendingId={pendingId}
        onPlay={noop}
        onWatch={noop}
        channelInGrid={(ch) => ch.id === onTile}
        onToggleChannel={onToggleChannel}
      />
    );
    const open = () => fireEvent.contextMenu(screen.getByRole('listitem', { name: 'Beta Net' }));
    const { rerender } = render(home(null));
    open();
    expect(items()).toEqual(['Watch', 'Add to Multiview', 'Pin']);
    await user.click(within(menu()!).getByRole('menuitem', { name: 'Add to Multiview' }));
    expect(onToggleChannel).toHaveBeenLastCalledWith(channels[1]);
    rerender(home('b'));
    open();
    expect(items()).toEqual(['Watch', 'Remove from Multiview', 'Pin']);
    await user.click(within(menu()!).getByRole('menuitem', { name: 'Remove from Multiview' }));
    expect(onToggleChannel).toHaveBeenCalledTimes(2);
    // Another channel is being looked up: nothing that needs a lookup, but a tile can still go.
    rerender(home('b', 'ch:https://example.invalid/a:a'));
    open();
    expect(items()).toEqual(['Remove from Multiview', 'Pin']);
    fireEvent.keyDown(window, { key: 'Escape' });
    rerender(home(null, 'ch:https://example.invalid/a:a'));
    open();
    expect(items()).toEqual(['Pin']);
  });

  it('marks the pins and stars a controller skips (the menu has them); select boxes stay stops', () => {
    render(
      <Home games={[game('g1')]} channels={channels} onPlay={noop} onWatch={noop} onToggleTeam={noop} />,
    );
    expect(screen.getByRole('button', { name: 'Pin Beta Net' })).toHaveAttribute('data-pad-skip');
    for (const star of screen.getAllByRole('button', { name: /^Favorite / })) {
      expect(star).toHaveAttribute('data-pad-skip');
    }
    // The main actions and the multiview's select boxes stay stops.
    const boxes = screen.getAllByRole('checkbox', { name: /^Select / });
    expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) expect(box).not.toHaveAttribute('data-pad-skip');
    for (const watch of screen.getAllByRole('button', { name: /^Watch / })) {
      expect(watch).not.toHaveAttribute('data-pad-skip');
    }
  });

  it('does not open a menu on a card that has none', () => {
    render(<Home games={[game('g1')]} onPlay={noop} onWatch={noop} />);
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    screen.getByRole('main', { name: 'Scoreboard' }).dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(menu()).toBeNull();
  });
});
