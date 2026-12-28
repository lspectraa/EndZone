import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyCards } from '../lib/cards';
import type { NewsPage } from '../types';

const here = dirname(fileURLToPath(import.meta.url));
const raw = readFileSync(join(here, '../styles/cards.css'), 'utf8');
/** styles/cards.css without its comments. */
export const cardsCss = raw.replace(/\/\*[\s\S]*?\*\//g, '');
const themeCss = readFileSync(join(here, '../theme/cards.css'), 'utf8');

export interface CardRule {
  selector: string;
  css: Record<string, string>;
}
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Every rule of the sheet, in order. The ones in the hover query are left out. */
export const cardRules: CardRule[] = [
  ...(cardsCss.split('@media')[0] ?? '').matchAll(/([^{}]+)\{([^{}]*)\}/g),
].map((m) => ({
  selector: tidy(m[1] ?? ''),
  css: Object.fromEntries(
    (m[2] ?? '')
      .split(';')
      .map((d) => [d.slice(0, d.indexOf(':')).trim(), tidy(d.slice(d.indexOf(':') + 1))])
      .filter(([name]) => name),
  ) as Record<string, string>,
}));
const that = (name: string, value: string) => {
  const found = cardRules.filter((r) => r.css[name] === value);
  if (found.length === 0) throw new Error(`no rule has ${name}: ${value}`);
  return found;
};
export const PLATE_RULE = that('clip-path', 'var(--ez-plate-clip)')[0]!;
export const ACTION_RULES = that('clip-path', 'var(--ez-plate-clip-action)');
export const SLAB_RULES = that('backdrop-filter', 'var(--ez-card-blur)');
export const PANEL_RULES = that('backdrop-filter', 'var(--ez-panel-blur)');

const hits = (el: Element, rules: CardRule[]) =>
  rules.some((r) => el.matches(r.selector.replaceAll('::before', '')));
/** The element is a slanted nameplate, a plate at the right of a header, a frosted slab, or a section panel. */
export const isPlate = (el: Element) => hits(el, [PLATE_RULE]);
export const isAction = (el: Element) => hits(el, ACTION_RULES);
export const isSlab = (el: Element) => hits(el, SLAB_RULES);
export const isPanel = (el: Element) => hits(el, PANEL_RULES);
/** The nearest one around some text, or null when it would stand on the background itself. */
export function floorOf(el: Element | null): Element | null {
  for (let at = el; at; at = at.parentElement)
    if (isPlate(at) || isAction(at) || isSlab(at) || isPanel(at)) return at;
  return null;
}
/** Text of the page that no plate, slab, control or chrome is under: "class: words". */
export function bareText(root: Element, chrome = ''): string[] {
  const skip = `[inert], [hidden], .sr-only, .bgd, svg, button, [role="tab"], select, input${chrome && `, ${chrome}`}`;
  const out: string[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement!;
    const words = n.textContent?.trim();
    if (words && !el.closest(skip) && !floorOf(el)) out.push(`${el.className || el.tagName}: ${words}`);
  }
  return out;
}
/** A section's tone, from the colour of its slash. */
export const toneOf = (el: Element): string => {
  const slash = getComputedStyle(el).getPropertyValue('--ez-slash').trim();
  return { '#ffb547': 'primary', '#7c93b2': 'secondary' }[slash] ?? slash;
};
/** Every nameplate under `root` that is a heading, and its tone. */
export const plates = (root: ParentNode, headings = 'h2, h3, h4'): Record<string, string> =>
  Object.fromEntries(
    [...root.querySelectorAll(headings)]
      .filter((h) => !h.closest('[inert], .sr-only') && floorOf(h) && !isSlab(floorOf(h)!))
      .map((h) => [h.firstChild?.textContent?.trim() ?? '', toneOf(h)]),
  );

/** Three fictional stories, so the News page has its cards. */
export const newsPage = (now = Date.now()): NewsPage => ({
  items: ['one', 'two', 'three'].map((id, i) => ({
    id,
    feedId: 'feed',
    source: 'Placeholder feed',
    builtin: true,
    headline: `Story ${id}`,
    teaser: null,
    author: null,
    categories: [],
    via: null,
    at: now - (i + 1) * 60_000,
    atFromFeed: true,
    firstSeen: now,
    url: 'https://news.example.org/story',
    image: null,
    sport: 'college_football',
    teams: [],
    gameId: null,
    alsoIn: [],
    yourTeam: false,
    onTile: null,
  })),
  rev: 1,
  counts: { stories: 3, feedsOn: 1, forYourTeams: 0 },
  updatedAt: now,
  failing: 0,
  stale: false,
});

const lookCss = readFileSync(join(here, '../styles/cards.css'), 'utf8');

/** Turns the cards on for a test, with their tokens in the page. Returns what takes them off again. */
export function cardsOn(): () => void {
  const root = document.documentElement;
  const tokens = document.createElement('style');
  tokens.textContent = themeCss;
  const look = document.createElement('style');
  look.textContent = lookCss;
  document.head.append(tokens, look);
  root.dataset.theme = 'floodlight';
  applyCards();
  return () => {
    tokens.remove();
    look.remove();
    delete root.dataset.theme;
    delete root.dataset.cards;
  };
}
