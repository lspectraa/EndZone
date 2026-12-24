import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// jsdom applies no stylesheets, so the layout rules behind the phone fixes are read from the CSS.
const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(join(here, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const phone = read('mobile.css');
const news = read('news.css');
const floodlight = read('floodlight.css');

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

/** What is inside the first `@container` or `@media` block with this head. */
function block(css: string, head: string): string {
  const from = css.indexOf('{', css.indexOf(head));
  let depth = 0;
  for (let i = from; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') depth -= 1;
    if (depth === 0) return css.slice(from + 1, i);
  }
  return '';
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

describe('phone stylesheet: games on the wall (ez-025)', () => {
  it('on a tile narrower than the final plate, the plate is a strip along the bottom', () => {
    const small = block(phone, '@container (max-width: 220px)');
    // Two games side by side on phones 360 to 460 px wide: gutters of 16 px and an 8 px gap.
    for (const width of [360, 390, 412, 430, 460]) expect((width - 2 * 16 - 8) / 2).toBeLessThan(220);
    const plate = rule(small, '.m-tile .m-finplate');
    expect(plate).toMatchObject({ left: '0', right: '0', top: 'auto', transform: 'none' });
    expect(plate.bottom).toBe('var(--m-lift, 0px)');
    // The audio chip sits in the same corner: it goes above the strip.
    expect(rule(small, '.m-tile.is-final:not(.r-main) .m-aud').bottom).toBe(
      'calc(37px + var(--m-lift, 0px))',
    );
  });

  it('sideways, headlines in 1+3 fill the bench column, not the room of the big game', () => {
    expect(rule(phone, ".m-wall[data-view='p13'] .m-hfill")['grid-column']).toBe('1');
    expect(rule(phone, ".m-app[data-landscape='1'] .m-wall[data-view='p13'] .m-hfill")['grid-column']).toBe(
      '2',
    );
    expect(
      rule(phone, ".m-app[data-landscape='1'] .m-wall[data-view='p13'] .m-tile.r-main")['grid-column'],
    ).toBe('1');
  });
});

describe('phone stylesheet: touch areas (ez-025)', () => {
  it.each([
    ['.m-btn.xs', '.m-btn.xs::after'],
    ['.m-final-a .m-btn', '.m-final-a .m-btn::after'],
    ['.m-l3-b', '.m-l3-b::after'],
    ['.m-l3.sm .m-l3-b', '.m-l3.sm .m-l3-b::after'],
    ['.m-likely.sm', '.m-likely.sm::after'],
    ['.m-finplate button', '.m-finplate button::after'],
    ['.m-chip2', 'button.m-chip2::after'],
    ['.m-chgame', '.m-chgame::after'],
    ['.m-chips button', '.m-chips button::after'],
  ])('%s takes presses over at least 44 px', (control, area) => {
    const look = rule(phone, control);
    const [top = 0, , bottom = top] = (rule(phone, area).inset ?? '').split(' ').map(parseFloat);
    expect(parseFloat(look['min-height'] ?? '0') - top - bottom).toBeGreaterThanOrEqual(44);
    // Clipping the control would clip its touch area with it: the shape is drawn behind the label.
    expect(look['clip-path']).toBeUndefined();
  });

  it('the plate around Close now does not clip it either', () => {
    expect(rule(phone, '.m-finplate')['clip-path']).toBeUndefined();
    expect(rule(phone, '.m-finplate::before')['clip-path']).toBe('var(--shard)');
  });
});

describe('phone stylesheet: Live (ez-025)', () => {
  const RAIL = ".m-app[data-rail='1']";

  it('a game card keeps its buttons on one line, so every card in a row is the same height', () => {
    const px = (selector: string, name: string) => parseFloat(rule(phone, selector)[name] ?? '0');
    const card = px('.m-tv', 'width');
    const icons = 3 * px('.m-tv-f .m-star', 'width') + px('.m-tv-f .m-gact', 'width');
    // What is left holds "Details": 48 px of text and its padding.
    expect(card - icons).toBeGreaterThanOrEqual(48 + 2 * 6);
    expect(rule(phone, '.m-tv-f .m-btn').padding).toBe('0 6px');
    expect(rule(phone, '.m-tv-f').gap).toBeUndefined();
  });

  it('its league, status and clock stay on one line above the marks', () => {
    expect(rule(phone, '.m-tv .mq-top > *')['white-space']).toBe('nowrap');
    const league = rule(phone, '.m-tv .mq-top > .mq-lg');
    expect(league).toMatchObject({ overflow: 'hidden', 'text-overflow': 'ellipsis' });
    // The league gives way first, then the clock.
    expect(Number(league['flex-shrink'])).toBeGreaterThan(1);
  });

  it('the filter bar and the trays cover the artwork labels that scroll under them', () => {
    const art = [
      ...['.nthumb .nword', '.nthumb .nglyph', '.nthumb .nsport'].map((s) => rule(news, s)['z-index']),
      rule(floodlight, '.mq-ov')['z-index'],
    ].map(Number);
    expect(Math.min(...art)).toBeGreaterThan(0);
    const tray = Number(rule(phone, '.m-tray')['z-index']);
    expect(tray).toBeGreaterThan(Math.max(...art));
    expect(Number(rule(phone, '.m-fbar')['z-index'])).toBeGreaterThan(tray);
  });

  it('the first game on the multiview lines up with the page, not the screen edge', () => {
    expect(rule(phone, '.m-hsc')).toMatchObject({
      'scroll-snap-type': 'x mandatory',
      'scroll-padding-inline': 'var(--m-pad)',
    });
  });

  it('sideways, the page starts at the rail and the headlines are beside the hero', () => {
    // The rail is past the camera cut-out already.
    expect(rule(phone, `${RAIL} .m-page`)).toMatchObject({
      left: 'calc(var(--m-left) + var(--m-rail-w))',
      'padding-left': '0',
    });
    // A fixed row put them below the hero as soon as a row above it was missing.
    expect(rule(phone, `${RAIL} .m-home`)['grid-auto-flow']).toBe('row dense');
    expect(rule(phone, `${RAIL} .m-home [aria-label='Headlines']`)).toMatchObject({
      'grid-column': '2',
      'grid-row': 'span 3',
    });
  });
});

describe('phone stylesheet: Settings (ez-025)', () => {
  const SET = "[data-ui='mobile'] .m-app .set-screen";
  const SIDEWAYS = "[data-ui='mobile'] .m-app:is([data-rail='1'], [data-landscape='1']) .set-screen";
  const settings = read('settings.css');

  it('no desktop line runs through the text or past the edge, where the page would scroll sideways', () => {
    // Both are there on the desktop: beside the menu, and after a section's title.
    expect(rule(settings, '.set-screen::after').content).toBe("''");
    expect(rule(read('app.css'), '.eh .ln::after').content).toBe("''");
    expect(rule(phone, `${SET}::after`).display).toBe('none');
    expect(rule(phone, `${SET} .ph-head .eh .ln::after`).display).toBe('none');
  });

  it('leaves out the desktop menu’s numbers and the keys', () => {
    for (const part of ['.set-menu button .n', '.ph-head .kick', '.set-keys'])
      expect(rule(phone, `${SET} ${part}`).display, part).toBe('none');
  });

  it('the delay dial has the page’s width, and its text beside it only sideways', () => {
    expect(rule(phone, `${SET} .knobwrap`)['grid-template-columns']).toBe('minmax(0, 1fr)');
    expect(rule(phone, `${SIDEWAYS} .knobwrap`)['grid-template-columns']).toBe('270px minmax(0, 1fr)');
  });

  it('a field’s hint that does not fit ends in dots', () => {
    // "Paste a link, a playlist or an add-on ad" was cut off mid-word on every phone.
    expect(rule(phone, `${SET} .inp:placeholder-shown`)['text-overflow']).toBe('ellipsis');
    expect(rule(phone, `${SET} .inp::placeholder`)).toMatchObject({
      overflow: 'hidden',
      'text-overflow': 'ellipsis',
      'white-space': 'nowrap',
    });
  });

  it('sideways, the way back and the sections share one line', () => {
    expect(rule(phone, `${SIDEWAYS} .set-side`)['flex-direction']).toBe('row');
    // The same height, drawn whole: its shape is not inset like the other buttons'.
    expect(rule(phone, `${SIDEWAYS} .set-side .back`)['min-height']).toBe('44px');
    expect(rule(phone, `${SET} .set-menu button`)['min-height']).toBe('44px');
    expect(rule(phone, `${SET} .set-side .back::before`).inset).toBe('0');
  });

  it.each([
    ['.fbtn', 'min-height'],
    ['.inp', 'height'],
    ['.chips button', 'height'],
    ['.rm-btn', 'min-height'],
    ['.bigsw', 'height'],
    ['.src-sw', 'height'],
    ['.src-ib', 'height'],
  ])('%s takes presses over at least 44 px', (control, size) => {
    const look = rule(phone, `${SET} ${control}`);
    // A border is outside the box a touch area is measured from.
    const border = control === '.src-ib' ? 2 : 0;
    const area = parseFloat(rule(phone, `${SET} ${control}::after`).inset ?? '0');
    expect(parseFloat(look[size] ?? '0') - border - 2 * area).toBeGreaterThanOrEqual(44);
  });

  it('the switches draw their shape behind the button, with room for the focus ring', () => {
    for (const sw of ['.bigsw', '.src-sw']) {
      expect(rule(settings, `.set-screen ${sw}`)['clip-path'], sw).toMatch(/^polygon/);
      // Clipping the button would clip its touch area with it.
      expect(rule(phone, `${SET} ${sw}`)['clip-path'], sw).toBe('none');
      // styles/controller.css draws its ring in the same ::before, with three classes, one element
      // and the ::before: without `button` that would win, and leave a ring with no switch in it.
      expect(rule(phone, `${SET} button${sw}::before`), sw).toMatchObject({
        'clip-path': 'none',
        transform: 'skewX(-15deg)',
      });
    }
    expect(rule(phone, `${SET} button:is(.bigsw, .src-sw):focus-visible::before`).outline).toBe(
      'var(--ring-w) solid var(--focus)',
    );
  });
});
