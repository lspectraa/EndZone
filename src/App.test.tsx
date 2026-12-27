import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { App } from './App';
import { DEFAULT_SETTINGS } from './bridge';
import { mockBridge, snapshot } from './test/fixtures';
import type { SourcesState } from './types';

async function setup(snap = snapshot(), settings = DEFAULT_SETTINGS) {
  localStorage.removeItem('endzone.rail');
  localStorage.removeItem('endzone.liveBanner');
  const bridge = mockBridge(snap, settings);
  const user = userEvent.setup();
  render(<App bridge={bridge} />);
  await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
  return { bridge, user };
}

describe('App shell', () => {
  it('keeps a live game that started today on the score ribbon', async () => {
    const s = snapshot();
    const games = s.games.map((g, i) => (i === 0 ? { ...g, startsAt: Date.now() } : g));
    await setup({ ...s, games });
    const ribbon = screen.getByRole('region', { name: 'Live scores' });
    expect(within(ribbon).getAllByText('Q4 2:11').length).toBeGreaterThan(0);
    expect(within(ribbon).getAllByText(/CWT/).length).toBeGreaterThan(0);
  });

  it('renders the common regions with placeholder data', async () => {
    await setup();
    expect(screen.getByText('EndZone')).toBeInTheDocument();
    expect(screen.getByTitle(/showing a fictional demo slate/)).toHaveTextContent('Demo');
    expect(screen.getByRole('region', { name: 'Live scores' })).toBeInTheDocument();
    expect(screen.getByRole('main', { name: 'Multiview grid' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Director and news' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Highlights/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
    // No skip link: the controller and the arrows move focus straight into the page.
    expect(screen.queryByRole('link', { name: 'Skip to games' })).not.toBeInTheDocument();
  });

  it('hides the live scores from the multiview and gives that height to the grid', async () => {
    const { user } = await setup();
    const stage = screen.getByRole('main', { name: 'Multiview grid' });
    expect(screen.getByRole('region', { name: 'Live scores' })).toBeVisible();
    expect(document.querySelector('.app')).not.toHaveClass('ticker-off');
    expect(stage).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Hide live scores' }));
    expect(screen.queryByRole('region', { name: 'Live scores' })).not.toBeInTheDocument();
    expect(document.querySelector('.app')).toHaveClass('ticker-off');
    expect(stage).toBeVisible();
    expect(localStorage.getItem('endzone.liveBanner')).toBe('0');

    const nav = screen.getByRole('navigation', { name: 'Screens' });
    await user.click(within(nav).getByRole('button', { name: 'Live' }));
    expect(screen.getByRole('region', { name: 'Live scores' })).toBeVisible();
    expect(document.querySelector('.app')).not.toHaveClass('ticker-off');
    expect(screen.queryByRole('button', { name: /live scores/i })).toBeNull();

    await user.click(within(nav).getByRole('button', { name: 'Multiview' }));
    expect(screen.queryByRole('region', { name: 'Live scores' })).not.toBeInTheDocument();
    expect(document.querySelector('.app')).toHaveClass('ticker-off');
    await user.click(screen.getByRole('button', { name: 'Show live scores' }));
    expect(screen.getByRole('region', { name: 'Live scores' })).toBeVisible();
    expect(document.querySelector('.app')).not.toHaveClass('ticker-off');
    expect(localStorage.getItem('endzone.liveBanner')).toBe('1');
  });

  it('remembers a hidden live banner the next time the multiview opens', async () => {
    localStorage.setItem('endzone.liveBanner', '0');
    const bridge = mockBridge(snapshot());
    render(<App bridge={bridge} />);
    await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Live scores' })).not.toBeInTheDocument();
    expect(document.querySelector('.app')).toHaveClass('ticker-off');
    expect(screen.getByRole('button', { name: 'Show live scores' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('hides the director panel so the grid uses the full width', async () => {
    const { user } = await setup();
    expect(screen.getByRole('complementary', { name: 'Director and news' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Panel' }));
    expect(screen.queryByRole('complementary', { name: 'Director and news' })).not.toBeInTheDocument();
    expect(document.querySelector('.app')).toHaveClass('rail-off');
    await user.click(screen.getByRole('button', { name: 'Panel' }));
    expect(screen.getByRole('complementary', { name: 'Director and news' })).toBeInTheDocument();
  });

  it('exposes switches with aria-checked and the sources count', async () => {
    await setup();
    const top = screen.getByRole('banner');
    expect(within(top).queryByRole('switch', { name: /Director/ })).not.toBeInTheDocument();
    expect(within(top).queryByRole('switch', { name: /Audio follows/ })).not.toBeInTheDocument();
    const bar = screen.getByRole('region', { name: 'Player controls' });
    expect(within(bar).getByRole('switch', { name: 'Director auto-switch' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(within(bar).queryByRole('switch', { name: /Audio follows/ })).not.toBeInTheDocument();
    expect(within(bar).queryByText(/Follows director/)).not.toBeInTheDocument();
    expect(within(bar).queryByText(/^Audio on/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sources/ })).toHaveTextContent('0');
  });

  it('labels tiles for screen readers and marks pinned with aria-pressed', async () => {
    await setup();
    const t1 = screen.getByRole('button', { name: /^Tile 1:/ });
    expect(t1).toHaveAccessibleName('Tile 1: Coldwater Tech 17, Ironwood State 20, live, featured, audio on');
    expect(t1).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /^Tile 3:/ })).toHaveAccessibleName(
      'Tile 3: Saltmarsh A&M 10, Harbor Point 14, in commercial break, muted',
    );
    expect(screen.getByRole('button', { name: /^Tile 4:/ })).toHaveAccessibleName(/likely going to break/);
  });

  it('keeps the why-we-are-here card off the featured game', async () => {
    await setup();
    const featured = screen.getByRole('button', { name: /^Tile 1:/ });
    expect(within(featured).queryByText("Why we're here")).not.toBeInTheDocument();
    expect(
      within(featured).queryByText('CWT 1st & Goal at the IWS 4 · down 3 · 2:11 left'),
    ).not.toBeInTheDocument();
  });

  it('renders win-probability bars as labelled images with numbers', async () => {
    await setup();
    expect(screen.getAllByRole('img', { name: 'Win probability CWT 65%, IWS 35%' }).length).toBeGreaterThan(
      0,
    );
  });

  it('shows break and likely-break overlays with their overrides', async () => {
    const { bridge, user } = await setup();
    const brk = screen.getByRole('button', { name: /^Tile 3:/ });
    // A lower-third over the live picture, not a dimmed card (compact at this tile size).
    const band = within(brk).getByRole('status', { name: 'Tile 3 commercial break' });
    expect(band).toHaveAttribute('title', expect.stringMatching(/94% sure · scorebug gone 3\/3/));
    expect(within(band).getByText('Commercial break')).toBeInTheDocument();
    expect(within(band).queryByText(/sound back on its own/i)).toBeNull();
    expect(brk).not.toHaveClass('dimmed');
    expect(brk.querySelector('.brk, .shade.on')).toBeNull();
    await user.click(within(band).getByRole('button', { name: 'It’s back' }));
    expect(bridge.command).toHaveBeenCalledWith({ type: 'its_back', tile: 2 });

    const likely = screen.getByRole('button', { name: /^Tile 4:/ });
    expect(within(likely).getByText('Likely break')).toBeInTheDocument();
    await user.click(within(likely).getByRole('button', { name: /Not a break/ }));
    expect(bridge.command).toHaveBeenCalledWith({ type: 'not_a_break', tile: 3 });
  });

  it('opens a summary for a headline instead of leaving the app', async () => {
    const snap = snapshot({
      news: [
        {
          id: 'n',
          source: 'My feed',
          builtin: false,
          headline: 'Quarry Hill wins',
          at: 0,
          image: null,
          sport: null,
          teams: [],
          gameId: null,
          yourTeam: false,
          onTile: null,
          alsoIn: 0,
        },
      ],
    });
    const { bridge, user } = await setup(snap);
    await user.click(screen.getByRole('button', { name: /Quarry Hill wins/ }));
    expect(await screen.findByRole('dialog', { name: 'Story' })).toBeInTheDocument();
    expect(bridge.openNews).not.toHaveBeenCalled();
  });
});

describe('dynamic background (ez-026)', () => {
  const screens = () => screen.getByRole('navigation', { name: 'Screens' });

  it('is behind the Live page only', async () => {
    const { user } = await setup();
    expect(document.querySelector('.bgd')).toBeNull();
    await user.click(within(screens()).getByRole('button', { name: 'Live' }));
    // Before the page, so the page is painted over it.
    expect(document.querySelector('.bgd')?.compareDocumentPosition(screen.getByRole('main'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    await user.click(within(screens()).getByRole('button', { name: 'News' }));
    expect(document.querySelector('.bgd')).toBeNull();
  });

  it('goes as soon as Settings turns it off', async () => {
    const { user } = await setup();
    await user.click(within(screens()).getByRole('button', { name: 'Live' }));
    expect(document.querySelector('.bgd')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await user.click(await screen.findByRole('tab', { name: /Breaks & display/ }));
    await user.click(screen.getByRole('switch', { name: 'Dynamic background' }));
    await waitFor(() => expect(document.querySelector('.bgd')).toBeNull());
  });

  it('stays off for someone who turned it off', async () => {
    const { user } = await setup(snapshot(), { ...DEFAULT_SETTINGS, dynamicBackground: false });
    await user.click(within(screens()).getByRole('button', { name: 'Live' }));
    expect(screen.getByRole('main')).toHaveClass('home');
    expect(document.querySelector('.bgd')).toBeNull();
  });
});

describe('keyboard map', () => {
  it('1–8 focus tiles; Enter and Space pin the focused tile', async () => {
    const { bridge, user } = await setup();
    await user.keyboard('2');
    expect(screen.getByRole('button', { name: /^Tile 2:/ })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(bridge.command).toHaveBeenCalledWith({ type: 'toggle_pin', tile: 1 });
    await user.keyboard(' ');
    expect(bridge.command).toHaveBeenCalledTimes(2);
  });

  it('D toggles the director and A does not split the audio', async () => {
    const { bridge, user } = await setup();
    await user.keyboard('d');
    expect(bridge.command).toHaveBeenCalledWith({ type: 'set_director', on: false });
    await user.keyboard('a');
    expect(bridge.command).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'set_audio_follow' }));
    expect(bridge.command).toHaveBeenCalledTimes(1);
  });

  it('B and N act on the focused tile', async () => {
    const { bridge, user } = await setup();
    await user.keyboard('3');
    await user.keyboard('b');
    expect(bridge.command).toHaveBeenCalledWith({ type: 'its_back', tile: 2 });
    await user.keyboard('4');
    await user.keyboard('n');
    expect(bridge.command).toHaveBeenCalledWith({ type: 'not_a_break', tile: 3 });
  });

  it('B with no focused tile asks the user to focus one', async () => {
    const { bridge, user } = await setup();
    await user.keyboard('b');
    expect(bridge.command).not.toHaveBeenCalled();
    expect(await screen.findByText('Focus a tile first (1–8)')).toBeInTheDocument();
  });

  it('Esc unpins when a tile is pinned', async () => {
    const snap = snapshot({
      pinned: 0,
      tiles: snapshot().tiles.map((t) => (t.index === 0 ? { ...t, pinned: true } : t)),
    });
    const { bridge, user } = await setup(snap);
    expect(screen.getByRole('button', { name: /^Tile 1:/ })).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{Escape}');
    expect(bridge.command).toHaveBeenCalledWith({ type: 'unpin' });
  });

  it('S opens Settings on the Sources section; Esc closes and returns focus', async () => {
    const { user } = await setup();
    const sourcesBtn = screen.getByRole('button', { name: /Sources/ });
    sourcesBtn.focus();
    await user.keyboard('s');
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    expect(within(dialog).getByRole('tab', { name: 'Sources' })).toHaveAttribute('aria-selected', 'true');
    expect(within(dialog).getByRole('tabpanel', { name: 'Sources' })).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('tab', { name: 'Sources' })).toHaveFocus());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(sourcesBtn).toHaveFocus());
  });

  it('the Sources button opens Settings on the Sources section', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: /Sources/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    expect(within(dialog).getByRole('tab', { name: 'Sources' })).toHaveAttribute('aria-selected', 'true');
    expect(await within(dialog).findByRole('textbox', { name: /Paste a link/ })).toBeInTheDocument();
  });

  it('ignores shortcut keys while a Live sheet is open', async () => {
    const { bridge, user } = await setup();
    const nav = screen.getByRole('navigation', { name: 'Screens' });
    await user.click(within(nav).getByRole('button', { name: 'Live' }));
    const games = screen.getByRole('region', { name: 'All games' });
    await user.click(within(games).getByRole('button', { name: 'Open Coldwater Tech at Ironwood State' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    vi.mocked(bridge.saveSettings).mockClear();
    await user.keyboard('m');
    expect(bridge.saveSettings).not.toHaveBeenCalled();
  });

  it('ignores shortcuts while typing in a field', async () => {
    const { bridge, user } = await setup();
    await user.keyboard('s');
    const input = await screen.findByRole('textbox', { name: /Paste a link/ });
    await user.type(input, 'dab');
    expect(bridge.command).not.toHaveBeenCalled();
    expect(input).toHaveValue('dab');
  });

  it('traps focus inside the dialog', async () => {
    const { user } = await setup();
    await user.keyboard('s');
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    for (let i = 0; i < 40; i++) await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });
});

describe('reduced motion', () => {
  it('adds the rm class when the user prefers reduced motion', async () => {
    const mm = vi.fn().mockImplementation((q: string) => ({
      matches: q.includes('reduce'),
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal('matchMedia', mm);
    Object.defineProperty(window, 'matchMedia', { value: mm, configurable: true });
    const { container } = render(<App bridge={mockBridge()} />);
    await act(async () => undefined);
    expect(container.querySelector('.app')).toHaveClass('rm');
    vi.unstubAllGlobals();
    Object.defineProperty(window, 'matchMedia', { value: undefined, configurable: true });
  });
});

describe('Floodlight motion', () => {
  function mockReducedMotion(matches: boolean) {
    const mm = vi.fn(() => ({
      matches,
      media: '(prefers-reduced-motion: reduce)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    Object.defineProperty(window, 'matchMedia', { value: mm, configurable: true });
  }

  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', { value: undefined, configurable: true });
  });

  it('rolls the Home title in once, then shows it settled', async () => {
    mockReducedMotion(false);
    const { user } = await setup();
    const nav = screen.getByRole('navigation', { name: 'Screens' });
    await user.click(within(nav).getByRole('button', { name: 'Live' }));
    expect(screen.getAllByTestId('eh')[0]).toHaveClass('go');
    await user.click(within(nav).getByRole('button', { name: 'Multiview' }));
    await user.click(within(nav).getByRole('button', { name: 'Live' }));
    expect(screen.getAllByTestId('eh')[0]).not.toHaveClass('go');
  });

  it('switches the whole app to reduced motion: no entrance, no wipe', async () => {
    mockReducedMotion(true);
    const { user } = await setup();
    expect(document.querySelector('.app')).toHaveClass('rm');
    expect(document.querySelector('.app')).toHaveAttribute('data-theme', 'floodlight');
    const nav = screen.getByRole('navigation', { name: 'Screens' });
    await user.click(within(nav).getByRole('button', { name: 'Live' }));
    for (const eh of screen.getAllByTestId('eh')) expect(eh).not.toHaveClass('go');
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.queryByTestId('wipe')).toBeNull();
    // Settings opens at once and settled: no rise, no panelIn, no title roll.
    const d = screen.getByRole('dialog', { name: 'Settings' });
    expect(d.querySelectorAll('.rise, .in, .go, .pop')).toHaveLength(0);
  });

  it('opens Settings through the wipe, and Esc wipes back with focus on the gear', async () => {
    mockReducedMotion(false);
    const { user } = await setup();
    const nav = screen.getByRole('navigation', { name: 'Screens' });
    await user.click(within(nav).getByRole('button', { name: 'Live' }));
    const gear = screen.getByRole('button', { name: 'Settings' });
    await user.click(gear);
    expect(screen.getByTestId('wipe')).toBeInTheDocument();
    const d = await screen.findByRole('dialog', { name: 'Settings' });
    // The dialog moves focus in an effect, which can land just after it mounts.
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Data' })).toHaveFocus());
    expect(d.querySelectorAll('.set-menu .rise')).toHaveLength(10);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull());
    await waitFor(() => expect(gear).toHaveFocus());
  });

  it('has exactly three screens in the nav: Live, Multiview and News', async () => {
    await setup();
    const nav = screen.getByRole('navigation', { name: 'Screens' });
    expect(
      within(nav)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Live', 'Multiview', 'News']);
    expect(within(nav).getByRole('button', { name: 'Multiview' })).toHaveAttribute('aria-current', 'page');
  });

  it('shows the Settings gear on Live and on Multiview', async () => {
    const { user } = await setup();
    expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Screens' });
    await user.click(within(nav).getByRole('button', { name: 'Live' }));
    expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
    await user.click(within(nav).getByRole('button', { name: 'Multiview' }));
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
  });
});

describe('App', () => {
  it('No games on says "No sources yet" only when no source is saved', async () => {
    const s = snapshot();
    const empty = { ...s, tiles: [] };
    const bridge = mockBridge(empty);
    const saved = { id: 'src-1', label: 'Example stream' } as unknown as SourcesState['sources'][number];
    vi.mocked(bridge.listSources).mockResolvedValue({ sources: [saved], tiles: [] });
    render(<App bridge={bridge} />);
    await waitFor(() => expect(bridge.listSources).toHaveBeenCalled());
    expect(await screen.findByRole('heading', { name: /No games on right now/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/No sources yet/)).toBeNull());
  });

  it('J opens News', async () => {
    const { user } = await setup();
    await user.keyboard('j');
    const nav = screen.getByRole('navigation', { name: 'Screens' });
    expect(within(nav).getByRole('button', { name: 'News' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('heading', { name: 'News' })).toBeInTheDocument();
  });

  it('J is ignored in inputs and dialogs', async () => {
    const { user } = await setup();
    const nav = () => screen.getByRole('navigation', { name: 'Screens' });
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    await user.keyboard('j');
    expect(within(nav()).getByRole('button', { name: 'News' })).not.toHaveAttribute('aria-current');
    input.remove();
    await user.click(within(nav()).getByRole('button', { name: 'Live' }));
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    await user.keyboard('j');
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(within(nav()).getByRole('button', { name: 'News' })).not.toHaveAttribute('aria-current');
  });
});
