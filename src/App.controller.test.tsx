import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { mockBridge, snapshot } from './test/fixtures';
import type { DisplayMode } from './types';

const deck: DisplayMode = {
  gameMode: { detected: true, signals: ['XDG_CURRENT_DESKTOP=gamescope'] },
  launchFullscreen: false,
  fullscreen: true,
};

async function setup(display: DisplayMode | null) {
  localStorage.removeItem('endzone.rail');
  const bridge = mockBridge(snapshot());
  if (display) bridge.displayMode = vi.fn(async () => display);
  const user = userEvent.setup();
  render(<App bridge={bridge} />);
  await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
  return { bridge, user };
}

const app = () => document.querySelector('.app')!;
const nav = () => screen.getByRole('navigation', { name: 'Screens' });
const current = () => within(nav()).getByRole('button', { current: 'page' }).textContent;

afterEach(() => {
  document.documentElement.classList.remove('ez-tv', 'ez-pad');
});

describe('App with a controller or in TV mode (ez-002)', () => {
  it('keeps the desktop as it was when Game Mode is not detected', async () => {
    await setup(null);
    expect(app()).not.toHaveClass('tv');
    expect(screen.queryByRole('note', { name: 'Controls' })).toBeNull();
  });

  it('turns TV mode on in Steam Game Mode: larger text, the button legend, the focus-ring class', async () => {
    await setup(deck);
    await waitFor(() => expect(app()).toHaveClass('tv'));
    expect(app()).toHaveClass('zoomed');
    expect(app()).toHaveClass('hints-on');
    expect(document.documentElement).toHaveClass('ez-tv');
    // The Deck's controller is the input until a key or a tap says otherwise: its glyphs show.
    const legend = screen.getByRole('note', { name: 'Controls' });
    expect([...legend.querySelectorAll('kbd')].map((k) => k.textContent)).toContain('A');
    expect(legend).not.toHaveTextContent('Enter');
  });

  it('caps the layouts the menu offers at four tiles in TV mode', async () => {
    const { user } = await setup(deck);
    await waitFor(() => expect(app()).toHaveClass('tv'));
    await user.click(screen.getByRole('button', { name: /Layouts?/ }));
    const menu = await screen.findByRole('dialog', { name: 'Layouts' });
    expect(menu).toHaveTextContent('TV mode · up to 4 tiles');
    expect(within(menu).queryByRole('radio', { name: /Eight/ })).toBeNull();
  });

  it('Esc goes back to the page you came from', async () => {
    const { user } = await setup(null);
    const start = current();
    await user.keyboard('j');
    expect(current()).toBe('News');
    await user.keyboard('{Escape}');
    expect(current()).toBe(start);
  });

  /** jsdom lays nothing out: give two nav buttons a box, one above the other. */
  function layOut() {
    const box = (left: number, top: number) =>
      ({
        left,
        top,
        right: left + 100,
        bottom: top + 40,
        width: 100,
        height: 40,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    const live = within(nav()).getByRole('button', { name: 'Live' });
    const news = within(nav()).getByRole('button', { name: 'News' });
    live.getBoundingClientRect = () => box(0, 0);
    news.getBoundingClientRect = () => box(0, 100);
    return { live, news };
  }
  const volume = () =>
    screen.getByRole('slider', { name: 'Volume, all streams' }).getAttribute('aria-valuenow');

  it('moves focus with the arrows in TV mode instead of changing the volume', async () => {
    const { user } = await setup(deck);
    await waitFor(() => expect(app()).toHaveClass('tv'));
    const { live, news } = layOut();
    const before = volume();
    live.focus();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(news);
    expect(volume()).toBe(before);
  });

  it('keeps ↓ as the volume key on the desktop', async () => {
    const { user } = await setup(null);
    const { live } = layOut();
    const before = Number(volume());
    live.focus();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(live);
    expect(Number(volume())).toBe(before - 5);
  });
});
