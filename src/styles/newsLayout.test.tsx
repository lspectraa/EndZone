import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_NEWS_FILTERS } from '../components/news/NewsFilters';
import { NewsPage } from '../components/news/NewsPage';
import { applyCards } from '../lib/cards';
import { NEWS_PAGE_SIZE } from '../lib/useNews';
import { News } from '../mobile/screens/News';
import { cardRules, newsPage } from '../test/cards';
import { mockBridge } from '../test/fixtures';
import type { NewsPage as Page, NewsView } from '../types';

// The room between the blocks of News and its cards, and the line Your feeds shares with the filters
// (ez-079). jsdom lays nothing out, so the real pages are rendered with the real sheets and what each
// block is given is read back.

const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(join(here, name), 'utf8');
const DAY = 86_400_000;
const NOW = new Date(2026, 11, 31, 12).getTime();

/** Loads the sheets in the app's order: the phone's come after the cards'. */
function sheets(...names: string[]): () => void {
  const added = names.map((name) => {
    const style = document.createElement('style');
    style.textContent = read(name);
    document.head.append(style);
    return style;
  });
  document.documentElement.dataset.theme = 'floodlight';
  applyCards();
  return () => {
    for (const style of added) style.remove();
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.cards;
  };
}

/** A style as it computes, with the page's own News spacing put in. */
function styleOf(el: Element, name: string): string {
  const css = getComputedStyle(el);
  return css
    .getPropertyValue(name)
    .replace(/var\((--news-[\w-]+)\)/g, (_, token: string) => css.getPropertyValue(token).trim());
}
/** Nothing of its own above or below it: the page's gap is all the room there is. */
const flush = (el: Element) => {
  for (const side of ['margin-top', 'margin-bottom'])
    expect(styleOf(el, side), `${el.className} ${side}`).toMatch(/^(0(px)?)?$/);
};
const one = (selector: string) => {
  const found = document.querySelector(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
};

/** A full page of stories over two days, one feed failing and the rest saved earlier. */
function stories(): Page {
  const from = newsPage(NOW).items[0]!;
  const items: NewsView[] = Array.from({ length: NEWS_PAGE_SIZE }, (_, i) => ({
    ...from,
    id: `s${i}`,
    headline: `Placeholder story ${i}`,
    at: NOW - (i + 1) * 60_000 - (i % 2) * DAY,
  })).sort((a, b) => b.at - a.at);
  return { ...newsPage(NOW), items, failing: 1, stale: true };
}

let unload = () => {};
afterEach(() => unload());

describe('News on the desktop (ez-079)', () => {
  async function open() {
    unload = sheets('news.css', 'cards.css');
    const bridge = mockBridge();
    vi.mocked(bridge.getNews).mockResolvedValue(stories());
    render(
      <NewsPage
        bridge={bridge}
        now={NOW}
        filters={DEFAULT_NEWS_FILTERS}
        onFilters={vi.fn()}
        feeds={[{ id: 'feed', label: 'Placeholder feed', url: '', enabled: true, builtin: true }]}
        favorites={[]}
        games={[]}
        onOpen={vi.fn()}
        onManage={vi.fn()}
      />,
    );
    await screen.findByText('Show more');
  }

  it('one gap is between all its blocks, and none adds room of its own', async () => {
    await open();
    const main = one('.news-main');
    expect(styleOf(main, 'display')).toBe('flex');
    expect(styleOf(main, 'flex-direction')).toBe('column');
    expect(styleOf(main, 'gap')).toBe('16px');
    expect(styleOf(one('.news-page'), 'gap')).toBe('16px 28px');
    const blocks = [...main.children];
    expect(blocks.map((el) => el.className)).toEqual([
      'nf',
      'news-stale',
      'news-daysec',
      'news-daysec',
      'fbtn sm news-more',
    ]);
    blocks.forEach(flush);
  });

  it('the note of a page with no stories adds none either', () => {
    unload = sheets('news.css', 'cards.css');
    const note = document.createElement('p');
    note.className = 'news-empty';
    document.body.append(note);
    flush(note);
    note.remove();
  });

  it('the cards of a day are apart, by less than the days are', async () => {
    await open();
    for (const list of document.querySelectorAll('.news-daysec .nc-list')) {
      expect(styleOf(list, 'display')).toBe('flex');
      expect(styleOf(list, 'gap')).toBe('12px');
    }
  });

  it('Your feeds and the filters start the same row, under the header', async () => {
    await open();
    const page = one('.news-page');
    const [header, main, feeds] = [one('.news-page-h'), one('.news-main'), one('.nf-aside')];
    expect([...page.children]).toEqual([header, main, feeds]);
    expect(main.firstElementChild).toBe(one('.nf'));
    expect(styleOf(page, 'align-items')).toBe('start');
    expect(styleOf(header, 'grid-column')).toBe('1 / -1');
    expect(styleOf(main, 'grid-area')).toBe('2 / 1');
    expect(styleOf(feeds, 'grid-area')).toBe('2 / 2');
    [main, one('.nf'), feeds].forEach(flush);
  });

  it('they stay in line while the page scrolls: Your feeds stops only at the page’s own top', async () => {
    await open();
    // A sticky block stops inside its scroller's padding. With room there, Your feeds stood still 22 px
    // down while the filters went on past it.
    expect(styleOf(one('.nf-aside'), 'position')).toBe('sticky');
    expect(styleOf(one('.nf-aside'), 'top')).toMatch(/^0(px)?$/);
    expect(styleOf(one('.news-page'), 'padding-top')).toMatch(/^0(px)?$/);
    expect(styleOf(one('.news-page-h'), 'margin-top')).toBe('22px');
  });
});

describe('News on the phone (ez-079)', () => {
  async function open() {
    unload = sheets('news.css', 'cards.css', 'mobile.css');
    const bridge = mockBridge();
    vi.mocked(bridge.getNews).mockResolvedValue(stories());
    render(
      <div className="m-app">
        <News
          bridge={bridge}
          now={NOW}
          games={[]}
          strip="list"
          onOpen={() => undefined}
          onFeeds={() => undefined}
        />
      </div>,
    );
    await screen.findByText('Show more');
  }

  it('every block is one gap under the one before it', async () => {
    await open();
    const blocks = [...one('.m-news').children].slice(1);
    expect(blocks.map((el) => el.className)).toEqual([
      'm-news-attn',
      'm-news-stale',
      'm-daysec',
      'm-lsec',
      'm-daysec',
      'm-daysec',
      'm-btn m-news-more',
      'm-news-foot',
    ]);
    for (const block of blocks) expect(styleOf(block, 'margin-top'), block.className).toBe('16px');
  });

  it('the cards of a section are apart, by less than the sections are', async () => {
    await open();
    const lists = [...document.querySelectorAll('.m-news-list')];
    expect(lists.length).toBeGreaterThan(1);
    for (const list of lists) {
      expect(styleOf(list, 'gap')).toBe('12px');
      // The first section's cards start where the others' do.
      expect(styleOf(list, 'margin-top')).toMatch(/^0(px)?$/);
    }
  });

  it('only on News: the sections it shares with Live and Settings keep the room they had', () => {
    const shared = cardRules.find((r) => r.selector.includes(':is(.m-lsec, .m-games > .m-gsec, .hl-phone'));
    expect(shared?.css.margin).toBe('12px var(--m-pad) 0');
    const spaced = cardRules.filter((r) => /var\(--news-(card-)?gap\)/.test(Object.values(r.css).join(' ')));
    expect(spaced.length).toBeGreaterThan(0);
    for (const rule of spaced) expect(rule.selector).toMatch(/ \.m-news(-list$| >)/);
  });
});
