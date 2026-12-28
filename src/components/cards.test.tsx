import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { DEFAULT_SETTINGS } from '../bridge';
import { bareText, cardsOn, isPanel, isPlate, isSlab, newsPage, plates, toneOf } from '../test/cards';
import { playedDetail } from '../test/details';
import { mockBridge, snapshot } from '../test/fixtures';
import { stubObserver } from '../test/observer';
import type { LinearChannel } from '../types';

const ADDON = 'https://addon.example.org/manifest.json';
const HARBOR: LinearChannel = {
  id: 'hn',
  type: 'tv',
  name: 'Harbor Network',
  description: '',
  manifestUrl: ADDON,
};

// The nameplates and slabs on the desktop (ez-041): the app's own pages, the real sheet's selectors.

async function open(screenName: 'Live' | 'News' | 'Multiview', settings = DEFAULT_SETTINGS) {
  const user = userEvent.setup();
  const bridge = mockBridge(snapshot(), settings);
  bridge.gameDetail = vi.fn(async () => playedDetail());
  bridge.getNews = vi.fn(async () => newsPage());
  if (screenName === 'Live') {
    vi.mocked(bridge.getSettings).mockResolvedValue({
      ...settings,
      savedAddons: [{ name: 'Example', url: ADDON }],
    });
    vi.mocked(bridge.listLinearChannels).mockResolvedValue([HARBOR]);
  }
  const view = render(<App bridge={bridge} />);
  await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
  const nav = within(screen.getByRole('navigation', { name: 'Screens' }));
  await user.click(nav.getByRole('button', { name: new RegExp(`^${screenName}`) }));
  if (screenName === 'Live') await screen.findByRole('button', { name: 'Watch Harbor Network' });
  return { user, view };
}

let off: () => void;
beforeEach(() => {
  localStorage.clear();
  stubObserver();
  off = cardsOn();
});
afterEach(() => {
  cleanup();
  off();
  vi.unstubAllGlobals();
});

describe('the cards on the desktop (ez-041)', () => {
  it('Live: the pinned sections are amber, the rest slate, and no words are on the background', async () => {
    await open('Live');
    const main = screen.getByRole('main');
    expect(plates(main)).toMatchObject({
      Channels: 'primary',
      'Your teams': 'primary',
      Headlines: 'secondary',
    });
    expect(bareText(main)).toEqual([]);
    expect(isSlab(main.querySelector('.hero-card')!)).toBe(true);
    for (const card of main.querySelectorAll('.gc.marquee, .hl-row')) expect(isSlab(card)).toBe(true);
    const sections = [...main.querySelectorAll('.live-sec')];
    expect(sections.length).toBeGreaterThan(3);
    for (const section of sections) {
      expect(isPanel(section), section.id).toBe(true);
      for (const rail of section.querySelectorAll('.home-row, .ch-grid, .hl-list, .glist'))
        expect(rail.closest('.live-sec')).toBe(section);
    }
    for (const card of main.querySelectorAll('.gc.marquee')) {
      expect(isPanel(card.closest('.live-sec')!)).toBe(true);
      expect(getComputedStyle(card).backgroundColor || getComputedStyle(card).background).toMatch(
        /rgba?\(\s*20,\s*26,\s*36/,
      );
    }
    const rail = main.querySelector('.live-sec .home-row');
    expect(rail).not.toBeNull();
    const pad = getComputedStyle(rail!).paddingLeft || getComputedStyle(rail!).paddingInlineStart;
    expect(Number.parseFloat(pad)).toBeGreaterThanOrEqual(14);
    const channels = main.querySelectorAll('.ch-card');
    expect(channels.length).toBeGreaterThan(0);
    for (const card of channels) {
      expect(getComputedStyle(card).getPropertyValue('--chn-glass').trim()).toMatch(
        /rgba?\(\s*20,\s*26,\s*36/,
      );
    }
    for (let el: Element | null = main; el; el = el.parentElement) {
      expect(isSlab(el)).toBe(false);
      expect(isPanel(el)).toBe(false);
    }
  });

  it('the side panel: On the grid is amber and the Director slate, each a group on one slab', async () => {
    await open('Multiview');
    const rail = screen.getByRole('complementary', { name: 'Director and news' });
    const plate = (name: string) => within(rail).getByText(name, { selector: 'h2 > b' });
    expect(isPlate(plate('On the grid'))).toBe(true);
    expect(toneOf(plate('On the grid'))).toBe('primary');
    expect(isPlate(plate('Director'))).toBe(true);
    expect(toneOf(plate('Director'))).toBe('secondary');
    expect(isPanel(rail)).toBe(false);
    expect(isPanel(rail.querySelector('.rail-streams')!)).toBe(false);
    expect(isPanel(rail.querySelector('[aria-labelledby="dir-h"]')!)).toBe(false);
    expect(isSlab(rail.querySelector('.rail-streams ol')!)).toBe(true);
    expect(isSlab(rail.querySelector('.dl-list')!)).toBe(true);
    // The rows are divided, not cards of their own.
    for (const row of rail.querySelectorAll('.rtile, .dl')) expect(isSlab(row)).toBe(false);
    expect(bareText(rail)).toEqual([]);
  });

  it('News: every story is its own slab', async () => {
    await open('News');
    await screen.findByText('Story one');
    const stories = document.querySelectorAll('.nc');
    expect(stories).toHaveLength(3);
    for (const story of stories) expect(isSlab(story)).toBe(true);
    const days = document.querySelectorAll('.news-daysec');
    expect(days.length).toBeGreaterThan(0);
    for (const day of days) expect(isPanel(day)).toBe(true);
    expect(bareText(document.querySelector('.news-page')!)).toEqual([]);
  });

  it('a game’s page: the box score is amber, the rest slate, over the game’s own scene', async () => {
    const { user, view } = await open('Live');
    await user.click(screen.getAllByRole('button', { name: /^Open .* at / })[0]!);
    const sheet = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.game-page')!;
      expect(el.querySelector('.mu-sec')).not.toBeNull();
      return el;
    });
    const tones = Object.entries(plates(sheet));
    expect(tones.filter(([, tone]) => tone === 'primary').map(([name]) => name)).toEqual([
      expect.stringMatching(/^Box score/),
    ]);
    expect(tones.length).toBeGreaterThan(2);
    for (const section of sheet.querySelectorAll('.mu-sec:not(.mu-story)'))
      expect(isPanel(section)).toBe(true);
    for (const body of sheet.querySelectorAll('.mu-body')) expect(isSlab(body)).toBe(true);
    expect(bareText(sheet.querySelector('.gp-desk')!)).toEqual([]);
    expect(sheet.querySelectorAll('.bgd')).toHaveLength(1);
    // Without the dynamic background it is not there either.
    view.unmount();
    const again = await open('Live', { ...DEFAULT_SETTINGS, dynamicBackground: false });
    await again.user.click(screen.getAllByRole('button', { name: /^Open .* at / })[0]!);
    await waitFor(() => expect(document.querySelector('.game-page .mu-sec')).not.toBeNull());
    expect(document.querySelector('.bgd')).toBeNull();
  });
});
