import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { BrowserBridge } from '../bridge/browser';
import { NoNativeMedia } from '../bridge/mobileNative';
import { AppUpdateBanner } from '../components/AppUpdateBanner';
import { FeedStatus } from '../components/FeedStatus';
import { HeadlineFiller } from '../components/news/HeadlineFiller';
import { WindowControls } from '../components/WindowControls';
import { MobileApp } from '../mobile/MobileApp';
import type { NewsCard } from '../types';

// Every button has a hover effect (ez-034). jsdom applies no stylesheets, so the real screens are
// rendered in the browser preview and each button is matched against the `:hover` rules in the CSS.

const here = dirname(fileURLToPath(import.meta.url));
const FILES = readdirSync(here).filter((f) => f.endsWith('.css'));
const PHONE = 'mobile.css';
const GATE = '@media (hover: hover) and (pointer: fine)';

interface HoverRule {
  file: string;
  /** The at-rules around it. */
  media: string;
  /** What the pointer is on, without `:hover`: `.kebab`, `.set-menu button`. */
  target: string;
}

/** A selector list split at its own commas, not at those inside `:is(…)`. */
function split(list: string): string[] {
  const out = [''];
  let depth = 0;
  for (const c of list) {
    if (c === '(') depth += 1;
    if (c === ')') depth -= 1;
    if (c === ',' && depth === 0) out.push('');
    else out[out.length - 1] += c;
  }
  return out.map((s) => s.replace(/\s+/g, ' ').trim());
}

/** `.dsw:hover .bigsw::after` → `.dsw`: the part the pointer is on. */
function pointed(selector: string): string {
  const at = selector.indexOf(':hover');
  let end = at + ':hover'.length;
  let depth = 0;
  while (end < selector.length && (depth > 0 || !/[\s>+~]/.test(selector[end]!))) {
    if (selector[end] === '(') depth += 1;
    if (selector[end] === ')') depth -= 1;
    end += 1;
  }
  return (selector.slice(0, at) + selector.slice(at + ':hover'.length, end)).replace(/::[\w-]+/g, '');
}

function hoverRules(file: string): HoverRule[] {
  const css = readFileSync(join(here, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const out: HoverRule[] = [];
  const around: string[] = [];
  let from = 0;
  for (let i = 0; i < css.length; i += 1) {
    if (css[i] === '}') {
      around.pop();
      from = i + 1;
    } else if (css[i] === ';') {
      from = i + 1;
    } else if (css[i] === '{') {
      const head = css.slice(from, i).trim();
      if (!head.startsWith('@'))
        for (const s of split(head))
          if (s.includes(':hover')) out.push({ file, media: around.join(' '), target: pointed(s) });
      around.push(head);
      from = i + 1;
    }
  }
  return out;
}

const RULES = FILES.flatMap(hoverRules);

/** Buttons on the page that can be pressed and that no hover rule points at. */
function still(): string[] {
  const out = [...document.querySelectorAll('button')]
    .filter((b) => !b.disabled && !RULES.some((r) => b.matches(r.target)))
    .map((b) => {
      const up = b.parentElement?.className;
      return `${b.className || '(no class)'} in ${up || b.parentElement?.tagName}: ${b.getAttribute('aria-label') ?? b.textContent}`;
    });
  return [...new Set(out)];
}
const count = () => document.querySelectorAll('button').length;

async function settle(ms = 0) {
  await act(async () => {
    await new Promise<void>((ok) => {
      setTimeout(ok, ms);
    });
  });
}
async function press(name: string | RegExp) {
  fireEvent.click(screen.getAllByRole('button', { name })[0]!);
  await settle();
}

const root = document.documentElement;
// The demo's recording is almost 1 MB. `preview` waits a fixed time, so the first screens could be
// checked before their games were there.
beforeAll(async () => {
  await import('../demo/timeline.json');
});
beforeEach(() => localStorage.clear());
afterEach(() => {
  history.replaceState(null, '', '/');
  delete root.dataset.theme;
  delete root.dataset.ui;
});

/** The browser preview, frozen on one frame of the demo timeline. */
async function preview(phone: boolean, query: string) {
  history.replaceState(null, '', `/?frame=47&freeze=1${phone ? '&mobile=1' : ''}&${query}`);
  root.dataset.theme = 'floodlight';
  if (phone) root.dataset.ui = 'mobile';
  const bridge = new BrowserBridge(2000);
  render(phone ? <MobileApp bridge={bridge} media={new NoNativeMedia()} /> : <App bridge={bridge} />);
  await settle(60);
}

const LIVE = 'screen=live&slate=multi&channels=demo&favs=demo&sources=demo';
const HOME = 'tab=home&slate=multi&channels=demo&favs=demo';

/** Name, preview query, and what to press first. */
type Screen = [string, string, (() => Promise<void>)?];

describe('every button on the desktop has a hover effect (ez-034)', () => {
  it.each<Screen>([
    ['Live', LIVE],
    ['Live in rows', LIVE, () => press('Rows')],
    ['a game page', LIVE, () => press(/^Open /)],
    ['a playoff game’s page', `${LIVE}&playoff=demo`, () => press(/^Open Quarry Hill/)],
    ['the playoff bracket', `${LIVE}&playoff=demo`, () => press(/^CFP bracket/)],
    [
      'a league’s playoffs',
      `${LIVE}&playoffs=partial`,
      async () => {
        await press('Playoff brackets');
        await press("NCAA Men's BB");
      },
    ],
    ['an upcoming top game', 'screen=live&channels=demo&favs=demo&upnext=1'],
    ['a clip', LIVE, () => press(/^Play clip/)],
    ['a selection', LIVE, async () => void fireEvent.click(screen.getAllByRole('checkbox')[0]!)],
    ['Multiview', 't3=likely&t2=final&t4=half'],
    ['Multiview, layouts', '', () => press(/^Layout/)],
    ['Multiview, lists', '', () => press(/^Recommended list/)],
    ['Multiview, a provider window', 'provider=2'],
    ['Multiview, no games', 'nogames=1'],
    ['News', 'screen=news&favs=demo'],
    ['Manage feeds', 'screen=feeds&feeds=failing'],
  ])('%s', async (_, query, open) => {
    await preview(false, query);
    await open?.();
    expect(count()).toBeGreaterThan(5);
    expect(still()).toEqual([]);
  });

  it('Settings, every section', async () => {
    await preview(false, LIVE);
    await press('Settings');
    const tabs = () => document.querySelectorAll<HTMLElement>('.set-menu [role="tab"]');
    await waitFor(() => expect(tabs().length).toBeGreaterThan(5));
    for (const tab of tabs()) {
      fireEvent.click(tab);
      await settle();
      expect(still()).toEqual([]);
    }
  });

  it('first-run setup, every step', async () => {
    await preview(false, 'setup=1');
    const next = () => [...document.querySelectorAll<HTMLElement>('.su-foot button')].at(-1);
    let steps = 0;
    for (; next() && steps < 12; steps += 1) {
      expect(still()).toEqual([]);
      fireEvent.click(next()!);
      await settle();
    }
    expect(steps).toBeGreaterThan(3);
  });
});

describe('every button on the phone has a hover effect for a mouse (ez-034)', () => {
  it.each<Screen>([
    ['the games and the board', HOME],
    ['the filters of the board', HOME, () => press('Filters')],
    ['a game’s menu', HOME, () => press(/^More for/)],
    ['All games', HOME, () => press('All games')],
    [
      'All games in rows, one league',
      HOME,
      async () => {
        await press('All games');
        await press('Filters');
        await press('Rows');
        await press('NFL');
        await press('Done');
      },
    ],
    ['a game page', HOME, () => press(/^Details for/)],
    ['the playoff bracket', `${HOME}&playoff=demo`, () => press('Open playoff bracket')],
    ['a league’s playoffs', `${HOME}&playoffs=partial`, () => press('Playoff brackets')],
    ['Multiview', 'tab=multiview&layout=1p3&t3=likely&t4=likely'],
    ['Multiview, a final', 'tab=multiview&layout=1p3&main=2&t2=final&t4=final'],
    ['Multiview, a kept final', 'tab=multiview&layout=1p3&main=2&kept=2'],
    ['Multiview, one game only', 'tab=multiview&layout=1'],
    ['Multiview, no games', 'tab=multiview&nogames=1'],
    ['Controls', 'tab=multiview&layout=1p3&sheet=controls'],
    ['a tile’s menu', 'tab=multiview&layout=1p3&sheet=slab'],
    ['Swap', 'tab=multiview&layout=1p3&sheet=swap&slate=multi'],
    ['Picture', 'tab=multiview&layout=1p3&sheet=picture'],
    ['News', 'tab=news&favs=demo&feeds=failing'],
    ['Manage feeds', 'tab=feeds&feeds=failing'],
    ['Settings', 'settings=1'],
    ['Settings, multiview', 'settings=1&page=director'],
    ['Settings, phone', 'settings=1&page=phone'],
    ['Settings, sources', 'settings=1&page=sources&sources=demo'],
    ['Settings, news and clips', 'settings=1&page=news'],
    ['Settings, data', 'settings=1&page=data'],
    ['Settings, stream delay', 'settings=1&page=delay'],
  ])('%s', async (_, query, open) => {
    await preview(true, query);
    await open?.();
    // Empty Multiview is the empty card and the three tabs.
    expect(count()).toBeGreaterThan(query.includes('nogames=1') ? 3 : 5);
    expect(still()).toEqual([]);
  });
});

it('what the preview cannot show: messages, the update banner, headline tiles, window controls', () => {
  root.dataset.theme = 'floodlight';
  const card = (n: number): NewsCard => ({
    id: `n${n}`,
    source: 'Placeholder Wire',
    builtin: true,
    headline: `Story ${n}`,
    at: 0,
    image: null,
    sport: 'college_football',
    teams: [],
    gameId: null,
    yourTeam: false,
    onTile: null,
    alsoIn: 0,
  });
  const items = Array.from({ length: 12 }, (_, i) => card(i));
  render(
    <>
      <FeedStatus
        status={{
          kind: 'offline',
          severity: 'warning',
          title: 'Offline',
          message: 'No connection.',
          retryInMs: 25_000,
          dataAgeMs: null,
          actions: ['retry_now', 'open_settings'],
        }}
        onRetry={vi.fn()}
        onSettings={vi.fn()}
      />
      <AppUpdateBanner
        update={{ version: '0.1.1', currentVersion: '0.1.0', notes: null, date: null }}
        onDismiss={vi.fn()}
      />
      <WindowControls maximized={false} onMinimize={vi.fn()} onToggleMaximize={vi.fn()} onClose={vi.fn()} />
      {/* Reduced motion adds the Next set button. */}
      <HeadlineFiller
        rect={{ x: 0, y: 0, w: 320, h: 380 }}
        cards={items}
        offset={0}
        total={items.length}
        now={1}
        reducedMotion
        onOpen={vi.fn()}
      />
    </>,
  );
  expect(screen.getAllByRole('button', { name: /Next set/ })).toHaveLength(1);
  expect(still()).toEqual([]);
});

describe('touch screens (ez-034)', () => {
  it('the new rules apply only where the pointer can hover, so a tap leaves nothing lit', () => {
    const added = RULES.filter((r) => r.file === 'hover.css');
    expect(added.length).toBeGreaterThan(40);
    expect(added.every((r) => r.media === GATE)).toBe(true);
    // The phone's other one puts back what a shared desktop rule moves (ez-025).
    const loose = RULES.filter((r) => r.file === PHONE && r.media !== GATE).map((r) => r.target);
    expect(loose).toEqual(["[data-ui='mobile'] .m-app .set-screen .pc"]);
  });
});
