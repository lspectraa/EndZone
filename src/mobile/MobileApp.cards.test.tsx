import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../bridge';
import { NoNativeMedia, parseNativeState, type NativeEvent, type NativeMedia } from '../bridge/mobileNative';
import { bareText, cardsOn, isPanel, isSlab, newsPage, plates } from '../test/cards';
import { clip } from '../test/clips';
import { playedDetail } from '../test/details';
import { mockBridge, snapshot } from '../test/fixtures';
import { stubObserver } from '../test/observer';
import { MobileApp } from './MobileApp';

// The nameplates and slabs on the phone (ez-041): the app's own pages, the real sheet's selectors.

async function open(media: NativeMedia = new NoNativeMedia(), settings = DEFAULT_SETTINGS) {
  const user = userEvent.setup();
  const bridge = mockBridge(snapshot({ clips: [clip('one'), clip('two')] }), settings);
  bridge.gameDetail = vi.fn(async () => playedDetail());
  bridge.getNews = vi.fn(async () => newsPage());
  const view = render(<MobileApp bridge={bridge} media={media} />);
  const tabs = within(await screen.findByRole('navigation', { name: 'Main' }));
  const press = (name: string | RegExp) => user.click(screen.getAllByRole('button', { name })[0]!);
  const tab = (name: RegExp) => user.click(tabs.getByRole('button', { name }));
  return { user, press, tab, view };
}
const page = () => document.querySelector<HTMLElement>('.m-page:not([inert])')!;
const CHROME = '.m-chrome, .m-tabs, .m-sethead';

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

describe('the cards on the phone (ez-041)', () => {
  it('Live: the pinned sections are amber, the rest slate, and no words are on the background', async () => {
    await open();
    expect(plates(page())).toMatchObject({
      'Recommended today': 'secondary',
      'On now': 'secondary',
      'Your teams': 'primary',
      Clips: 'secondary',
      Channels: 'primary',
    });
    expect(bareText(page(), CHROME)).toEqual([]);
    expect(isSlab(screen.getByText(/Favorite a team/))).toBe(true);
    for (const row of ['.m-tv', '.m-hero', '.m-clipcard']) {
      expect(isSlab(page().querySelector(row)!), row).toBe(true);
    }
    const sections = [...page().querySelectorAll('.m-lsec')];
    expect(sections.length).toBeGreaterThan(3);
    for (const section of sections) expect(isPanel(section), section.id).toBe(true);
    for (const card of page().querySelectorAll('.m-lsec .m-tv')) {
      expect(isPanel(card.closest('.m-lsec')!)).toBe(true);
      expect(getComputedStyle(card).backgroundColor || getComputedStyle(card).background).toMatch(
        /rgba?\(\s*20,\s*26,\s*36/,
      );
    }
    const rail = page().querySelector('.m-gcards.m-row');
    expect(rail).not.toBeNull();
    const pad = getComputedStyle(rail!).paddingLeft || getComputedStyle(rail!).paddingInlineStart;
    expect(Number.parseFloat(pad)).toBeGreaterThan(0);
  });

  it('News, Manage feeds and Settings have no words on the background either', async () => {
    const { tab, press } = await open();
    await tab(/News/);
    await screen.findByText('Story one');
    expect(plates(page())).toMatchObject({ Clips: 'secondary' });
    expect(bareText(page(), CHROME)).toEqual([]);
    const stories = page().querySelectorAll('.m-nlead, .m-ncard');
    expect(stories).toHaveLength(3);
    for (const story of stories) expect(isSlab(story)).toBe(true);
    for (const day of page().querySelectorAll('.m-daysec')) expect(isPanel(day)).toBe(true);
    await press('Feeds');
    expect(plates(page())).toEqual({ 'Your feeds': 'secondary', 'Where stories show': 'secondary' });
    expect(bareText(page(), CHROME)).toEqual([]);
    await press('Settings');
    expect(plates(page())).toEqual({ Sources: 'primary', Preferences: 'secondary' });
    expect(bareText(page(), CHROME)).toEqual([]);
    expect(isSlab(page().querySelector('.m-srccard')!)).toBe(true);
    expect(isSlab(page().querySelector('.m-setlist')!)).toBe(true);
    for (const section of page().querySelectorAll('.m-setbody > section'))
      expect(isPanel(section)).toBe(true);
  });

  it('the page itself is never a slab, so the background shows between the cards', async () => {
    const { tab } = await open();
    for (const name of [/Live/, /News/]) {
      await tab(name);
      for (let el: Element | null = page(); el; el = el.parentElement) {
        expect(isSlab(el), el.className).toBe(false);
        expect(isPanel(el), el.className).toBe(false);
      }
    }
  });

  it('puts nothing under the games of the multiview', async () => {
    const { tab } = await open();
    await tab(/Multiview/);
    const wall = document.querySelector('.m-wall')!;
    expect([...wall.querySelectorAll('*')].filter(isSlab)).toEqual([]);
    expect(plates(wall)).toEqual({});
  });

  it('a game’s page: the box score is amber, the rest slate, over the game’s own scene', async () => {
    const { press, view } = await open();
    await press(/^Details for/);
    const sheet = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.m-gsheet')!;
      expect(el.querySelector('.mu-sec')).not.toBeNull();
      return el;
    });
    expect(plates(sheet)).toMatchObject({ 'Box score': 'primary' });
    expect(Object.values(plates(sheet)).filter((tone) => tone === 'primary')).toHaveLength(1);
    expect(sheet.querySelectorAll('.mu-sec .mu-body').length).toBeGreaterThan(0);
    expect(isPanel(sheet.querySelector('.m-gsheet-page')!)).toBe(true);
    for (const body of sheet.querySelectorAll('.mu-body')) expect(isSlab(body)).toBe(true);
    expect(sheet.querySelectorAll('.bgd')).toHaveLength(1);
    // Without the dynamic background it is not there either.
    view.unmount();
    const again = await open(undefined, { ...DEFAULT_SETTINGS, dynamicBackground: false });
    await again.press(/^Details for/);
    await waitFor(() => expect(document.querySelector('.m-gsheet .mu-sec')).not.toBeNull());
    expect(document.querySelector('.bgd')).toBeNull();
  });
});

describe('the cards in battery saver', () => {
  const root = document.documentElement;
  const slab = () => getComputedStyle(root).getPropertyValue('--ez-card-bg').trim();
  const blur = () => getComputedStyle(root).getPropertyValue('--ez-card-blur').trim();

  it('are blurred on the phone, and solid only while it saves battery', async () => {
    let emit: (e: NativeEvent) => void = () => undefined;
    const media: NativeMedia = {
      available: true,
      lastError: null,
      command: vi.fn(async () => parseNativeState({ powerSave: false })),
      subscribe: (f) => {
        emit = f;
        return () => undefined;
      },
    };
    const { view } = await open(media);
    expect(root).not.toHaveAttribute('data-battery-saver');
    expect([slab(), blur()]).toEqual(['rgba(11, 15, 22, 0.68)', 'blur(14px) saturate(125%)']);
    expect(getComputedStyle(root).getPropertyValue('--ez-panel-bg').trim()).toBe('rgba(9, 12, 18, 0.68)');
    expect(getComputedStyle(root).getPropertyValue('--ez-card-lift').trim()).toBe('rgba(20, 26, 36, 0.68)');
    expect(getComputedStyle(root).getPropertyValue('--ez-panel-blur').trim()).toBe(
      'blur(18px) saturate(130%)',
    );
    act(() => emit({ type: 'power_save', on: true }));
    expect(root).toHaveAttribute('data-battery-saver', 'true');
    expect([slab(), blur()]).toEqual(['rgba(13, 16, 22, 0.92)', 'none']);
    expect(getComputedStyle(root).getPropertyValue('--ez-panel-bg').trim()).toBe('rgba(13, 16, 22, 0.94)');
    expect(getComputedStyle(root).getPropertyValue('--ez-panel-blur').trim()).toBe('none');
    // On <html> alone: a second place would set the blurred values again below it.
    expect(document.querySelectorAll('[data-battery-saver], [data-cards]')).toHaveLength(1);
    act(() => emit({ type: 'power_save', on: false }));
    expect(root).not.toHaveAttribute('data-battery-saver');
    act(() => emit({ type: 'power_save', on: true }));
    view.unmount();
    expect(root).not.toHaveAttribute('data-battery-saver');
  });

  it('reach every page with the same values', async () => {
    root.dataset.batterySaver = 'true';
    try {
      await open();
      const card = page().querySelector('.m-tv')!;
      expect(getComputedStyle(card).getPropertyValue('--ez-card-bg').trim()).toBe('rgba(13, 16, 22, 0.92)');
      expect(getComputedStyle(card).getPropertyValue('--ez-card-blur').trim()).toBe('none');
      const panel = page().querySelector('.m-lsec')!;
      expect(getComputedStyle(panel).getPropertyValue('--ez-panel-bg').trim()).toBe('rgba(13, 16, 22, 0.94)');
      expect(getComputedStyle(panel).getPropertyValue('--ez-panel-blur').trim()).toBe('none');
    } finally {
      delete root.dataset.batterySaver;
    }
  });
});
