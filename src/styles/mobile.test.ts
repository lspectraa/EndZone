import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// jsdom applies no stylesheets, so the layout rules behind the phone fixes are read from the CSS.
const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(join(here, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const phone = read('mobile.css');
const news = read('news.css');

const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The selectors of a list; commas inside `:is(…)` do not split it. */
function selectors(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i <= list.length; i += 1) {
    const c = list[i];
    if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    else if (i === list.length || (c === ',' && depth === 0)) {
      out.push(tidy(list.slice(from, i)));
      from = i + 1;
    }
  }
  return out;
}

/** Declarations of every rule that lists `selector`, merged in source order. */
function rule(css: string, selector: string): Record<string, string> {
  const want = tidy(selector);
  const out: Record<string, string> = {};
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors(m[1] ?? '').includes(want)) continue;
    for (const decl of (m[2] ?? '').split(';')) {
      const i = decl.indexOf(':');
      if (i > 0) out[decl.slice(0, i).trim()] = tidy(decl.slice(i + 1));
    }
  }
  return out;
}

describe('phone stylesheet: nothing is on (ez-025)', () => {
  it('an empty wall takes no room, so the No games page starts at the top and can scroll', () => {
    // It used to collapse only while a list was followed; every other time the page began below
    // a full-height empty wall, off the screen, on a stage that does not scroll.
    expect(rule(phone, ".m-wall[data-view='single']").height).toBe('100%');
    expect(rule(phone, ".m-wall[data-view='single']:has(+ .nogames)").height).toBe('0');
    expect(rule(phone, ".m-stage:has(.m-wall[data-view='single'] + .nogames)")['overflow-y']).toBe('auto');
  });

  it('sideways, the page keeps clear of the control bar and the camera cut-out', () => {
    expect(rule(news, '.nogames.landscape')['padding-bottom']).toBe(
      'calc(var(--m-dock-h, 0px) + var(--m-bot, 0px))',
    );
    const pad = rule(news, '.nogames.landscape .nogames-c').padding ?? '';
    expect(pad).toContain('calc(var(--m-left, 0px) + var(--m-pad, 16px))');
  });
});

describe('phone stylesheet: sideways playback (ez-025)', () => {
  const LAND = ".m-app[data-landscape='1']";

  it('what a game shows at its lower edge moves above the control bar', () => {
    for (const part of ['.m-l3', '.m-likely', '.m-likely.sm', '.m-final', '.m-tile:not(.r-main) .m-audb'])
      expect(rule(phone, part).bottom, part).toContain('var(--m-lift, 0px)');
    expect(rule(phone, '.m-finplate').top).toContain('var(--m-lift, 0px)');
    // Only the games along the bottom: the program, the third bench game, the second grid row.
    expect(
      rule(
        phone,
        `${LAND} .m-tile:is(.r-main, .r-bench[data-pos='30'], .r-grid[data-pos='20'], .r-grid[data-pos='30'])`,
      )['--m-lift'],
    ).toBe('var(--over-s)');
    expect(rule(phone, LAND)['--over-s']).toBe('0px');
    expect(rule(phone, `${LAND}[data-dock='1']`)['--over-s']).toBe('var(--m-dock-h)');
  });

  it('messages sit above the control bar, and the bar above the phone’s own', () => {
    expect(rule(phone, `${LAND} .m-lane:not([data-over])`).bottom).toBe('calc(var(--m-bot) + var(--over-s))');
    const dock = rule(phone, `${LAND} .m-dock`);
    expect(dock.height).toBe('calc(var(--m-dock-h) + var(--m-bot))');
    expect(dock['padding-bottom']).toBe('var(--m-bot)');
  });
});

describe('phone stylesheet: messages and sheets (ez-025)', () => {
  const z = (selector: string) => Number(rule(phone, selector)['z-index']);

  it('with a sheet open the message lane is on top of it, and presses go through to the sheet', () => {
    const over = rule(phone, ".m-lane[data-over='1']");
    for (const surface of [
      '.m-setsheet',
      '.m-sheet',
      '.m-slab',
      "[data-ui='mobile'] .m-app .set-screen",
      "[data-ui='mobile'] .m-app .panel",
    ])
      expect(Number(over['z-index']), surface).toBeGreaterThan(z(surface));
    expect(over['pointer-events']).toBe('none');
    expect(over.bottom).toBe('var(--m-bot)');
  });

  it('picture-in-picture shows the game only, whatever is open', () => {
    expect(rule(phone, ".m-app[data-view='pip'] > :not(.m-stage)").display).toBe('none');
  });

  it('hints, the story and the tile menu keep the sheet’s margins, and clear the cut-out sideways', () => {
    expect(rule(phone, '.m-listhint').margin).toBe('12px var(--m-pad)');
    expect(rule(phone, '.m-nsheet .news-summary').padding).toBe('4px var(--m-pad) 8px');
    expect(rule(phone, '.m-nsheet .news-summary .fbtn')['min-height']).toBe('44px');
    expect(rule(phone, '.m-slab-body').padding).toBe(
      '12px calc(var(--m-right) + var(--m-pad)) calc(var(--m-bot) + 16px) calc(var(--m-left) + var(--m-pad))',
    );
  });
});

describe('phone stylesheet: News (ez-025)', () => {
  it('notes and Show more keep the page’s margins', () => {
    for (const note of ['.m-news-stale', '.m-news-empty'])
      expect(rule(phone, note).margin, note).toBe('10px var(--m-pad)');
    expect(rule(phone, '.m-news-more').margin).toBe('14px var(--m-pad) 6px');
  });

  it('nothing of the list shows under the Add feed bar', () => {
    // A sticky bar stops at the page's own bottom padding: it has to reach over it.
    const pad = /^var\(--m-top\) var\(--m-right\) (\d+px) var\(--m-left\)$/.exec(
      rule(phone, '.m-page').padding ?? '',
    )?.[1];
    expect(pad).toBeDefined();
    expect(rule(phone, '.m-feedadd').bottom).toBe(`-${pad}`);
  });
});

describe('phone stylesheet: the volume bar (ez-025)', () => {
  it('can be hit anywhere in 48 px, looks 28 px high, and lets the page scroll', () => {
    const box = rule(phone, '.m-meter');
    expect(box.height).toBe('var(--m-hit)');
    expect(box['touch-action']).toBe('pan-y');
    // The cut corners belong to the bar: on the box they would cut the touch area too.
    expect(box['clip-path']).toBeUndefined();
    expect(rule(phone, '.m-meter-bar')).toMatchObject({ height: '28px', 'clip-path': 'var(--shard)' });
  });
});
