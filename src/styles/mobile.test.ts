import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// jsdom applies no stylesheets, so the layout rules behind the phone fixes are read from the CSS.
const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(join(here, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const phone = read('mobile.css');
const theme = read('../theme/mobile.css');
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
    for (const surface of ['.m-sheet', '.m-slab', "[data-ui='mobile'] .m-app .panel"])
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
    // Upright they share the rows under the games, two to a row (ez-033).
    expect(rule(phone, ".m-wall[data-view='p13'] .m-hfill")['grid-column']).toBe('span 3');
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

  it('a game card keeps its buttons on one line at its foot, so every card in a row matches', () => {
    // Watch takes what `…` leaves, and the pair sits at the foot of a card that has a shorter name.
    expect(rule(phone, '.m-tv')).toMatchObject({ display: 'flex', 'flex-direction': 'column' });
    const foot = rule(phone, '.m-tv-f');
    expect(foot).toMatchObject({ display: 'flex', 'margin-top': 'auto' });
    expect(foot['flex-wrap']).toBeUndefined();
    expect(rule(phone, '.m-watch')).toMatchObject({ flex: '1', 'min-width': '0', height: '44px' });
    expect(rule(phone, '.m-more')).toMatchObject({ flex: 'none', height: '44px' });
  });

  it('its league, status and clock stay on one line above the marks', () => {
    expect(rule(phone, '.m-tv .mq-top > *')['white-space']).toBe('nowrap');
    const league = rule(phone, '.m-tv .mq-top > .mq-lg');
    expect(league).toMatchObject({ overflow: 'hidden', 'text-overflow': 'ellipsis' });
    // The league gives way first, then the clock.
    expect(Number(league['flex-shrink'])).toBeGreaterThan(1);
  });

  it('the top bar and the docked bar cover the cards that scroll under them', () => {
    const under = [
      ...['.nthumb .nword', '.nthumb .nglyph', '.nthumb .nsport'].map((x) => rule(news, x)['z-index']),
      rule(floodlight, '.mq-ov')['z-index'],
      // The card's own tap area and its buttons.
      rule(phone, '.m-tv-open::after')['z-index'],
      rule(phone, '.m-tv-f')['z-index'],
    ].map(Number);
    expect(Math.min(...under)).toBeGreaterThan(0);
    for (const bar of ['.m-chrome', '.m-pagedock']) {
      expect(rule(phone, bar).position, bar).toBe('sticky');
      expect(Number(rule(phone, bar)['z-index']), bar).toBeGreaterThan(Math.max(...under));
    }
  });

  it('the first game on the multiview lines up with the page, not the screen edge', () => {
    expect(rule(phone, '.m-hsc')).toMatchObject({
      'scroll-snap-type': 'x mandatory',
      'scroll-padding-inline': 'var(--m-pad)',
    });
  });

  it('sideways, the page and its messages start at the rail, with the cards beside the hero', () => {
    // The rail is past the camera cut-out already.
    expect(rule(phone, `${RAIL} .m-page`)).toMatchObject({
      left: 'calc(var(--m-left) + var(--m-rail-w))',
      'padding-left': '0',
    });
    // The rail covered the start of a message.
    expect(rule(phone, `${RAIL} .m-lane`).left).toBe('calc(var(--m-left) + var(--m-rail-w))');
    expect(rule(phone, `${RAIL} .m-lead:has(> .m-today)`)).toMatchObject({
      display: 'grid',
      'grid-template-columns': '330px minmax(0, 1fr)',
    });
  });
});

describe('phone stylesheet: the redesign (ez-033)', () => {
  /** A phone token, through any alias. */
  const token = (name: string): string => {
    const v = new RegExp(`${name}:\\s*([^;]+);`).exec(theme)?.[1]?.trim() ?? '';
    const alias = /^var\((--m-[\w-]+)\)$/.exec(v)?.[1];
    return alias ? token(alias) : v;
  };
  const floodlightToken = (name: string) => {
    const tokens = read('../theme/tokens.css');
    const block = tokens.slice(tokens.indexOf("[data-theme='floodlight']"));
    return new RegExp(`${name}:\\s*(#[0-9a-f]{6})`).exec(block)?.[1] ?? '';
  };
  const luminance = (hex: string) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  it('has the locked heights: a 52 px top bar, a 46 px rail and docked bar, 62 px tabs, a 60 px side rail', () => {
    expect(token('--m-tab-h')).toBe('52px');
    expect(rule(phone, '.m-chiprail').height).toBe('46px');
    expect(rule(phone, '.m-mvbar').height).toBe('46px');
    expect(token('--m-nav-h')).toBe('62px');
    expect(token('--m-rail-w')).toBe('60px');
  });

  it.each([
    ['.m-fchip', 44],
    ['.m-watch', 44],
    ['.m-more', 44],
    ['.m-watch.wide', 46],
    ['.m-cta .m-more', 46],
    ['.m-railnav button', 50],
  ])('%s is at least 44 px high', (control, height) => {
    expect(parseFloat(rule(phone, control).height ?? '')).toBe(height);
    // Its slant is drawn behind the label: clipping the button would clip its touch area with it.
    expect(rule(phone, control)['clip-path']).toBeUndefined();
  });

  it('`…` is 36 px wide and hit in 44, the small links in 45', () => {
    const [, right = 0, , left = 0] = (rule(phone, '.m-more::after').inset ?? '').split(' ').map(parseFloat);
    expect(parseFloat(rule(phone, '.m-more').width ?? '') - left - right).toBe(44);
    for (const link of ['.m-shead-a', '.m-linkb']) {
      const [, size = 0, line = 0] =
        /([\d.]+)px\/([\d.]+)/.exec(rule(phone, link).font ?? '')?.map(Number) ?? [];
      const over = parseFloat(rule(phone, `${link}::after`).inset ?? '');
      expect(size * line - 2 * over, link).toBeGreaterThanOrEqual(44);
    }
  });

  it('pages are see-through for the dynamic background, and everything on them is opaque (ez-026)', () => {
    expect(rule(phone, '.m-page').background).toBe('transparent');
    // The multiview plays on under a page. It must not be what shows through, nor the app's own still
    // band: the page has that itself, and with the dynamic background off it looks as it always did.
    expect(rule(phone, ".m-app[data-covered='1'] .m-stage").opacity).toBe('0');
    expect(rule(phone, ".m-app[data-covered='1']::before").display).toBe('none');
    const opaque = /^(#[0-9a-f]{6}|var\(--bg\))$/;
    for (const surface of ['.m-chrome', '.m-pagedock'])
      expect(rule(phone, surface).background, surface).toMatch(opaque);
    const cards = [
      '.m-tv',
      '.m-grow',
      '.m-mini',
      '.m-lnote',
      '.m-nlead',
      '.m-ncard',
      '.m-feedlist .feed-row',
    ];
    const settings = [
      '.m-srccard',
      '.m-setlist',
      '.m-setbody .m-card',
      "[data-ui='mobile'] .m-app .set-screen .box",
    ];
    for (const surface of ['.m-mvbar', '.m-nav', '.m-railnav', ...cards, ...settings]) {
      const name = /^var\((--m-[\w-]+)\)$/.exec(rule(phone, surface).background ?? '')?.[1];
      expect(token(name ?? ''), surface).toMatch(opaque);
    }
    // The hero is a gradient between two of them.
    for (const name of ['--m-bar', '--m-card']) {
      expect(rule(phone, '.m-hero.billboard').background).toContain(`var(${name})`);
      expect(token(name)).toMatch(opaque);
    }
  });

  it('sideways the featured game’s buttons always come into view beside the cards', () => {
    const RAIL = ".m-app[data-rail='1']";
    const hero = rule(phone, `${RAIL} .m-lead:has(> .m-today) > .m-hero`);
    // Held by its lower edge. By its upper one, the buttons of a tall card stayed under the screen.
    expect(hero).toMatchObject({ position: 'sticky', 'align-self': 'end' });
    expect(hero.top).toBeUndefined();
    expect(hero.bottom).toContain('var(--hero-dock) - 4px');
    // The room it fills is what the two bars leave.
    const px = (value = '') => value.split(' ').map((n) => parseFloat(n) || 0);
    const [over = 0, , under = 0] = px(rule(phone, `${RAIL} .m-pagedock`).padding);
    const dock = over + parseFloat(rule(phone, '.m-mvbar').height ?? '') + under;
    expect(rule(phone, `${RAIL} .m-home:has(> .m-pagedock)`)['--hero-dock']).toBe(`${dock}px`);
    const chrome = parseFloat(rule(phone, `${RAIL} .m-chrome`).height ?? '');
    const gap = px(rule(phone, `${RAIL} .m-lead:has(> .m-today)`).padding)[0] ?? 0;
    const room = rule(phone, `${RAIL} .m-home`)['--hero-room'];
    expect(room).toContain('var(--m-top)');
    expect(room).toContain(`- ${chrome + 2 * gap}px)`);
    expect(hero['min-height']).toBe('min(var(--hero-room), 300px)');
  });

  it('the strips behind the phone’s own bars are solid, so nothing that scrolls away shows there', () => {
    const above = rule(phone, '.m-app::after');
    expect(above.background).toBe('var(--bg)');
    expect(above.height).toBe('var(--m-top)');
    // Upright the tabs cover the gesture bar's strip. Sideways a page ends above it.
    const below = rule(phone, ".m-app[data-rail='1'][data-covered='1']::before");
    expect(below).toMatchObject({ display: 'block', background: 'var(--bg)', opacity: '1' });
    expect(below.height).toBe('var(--m-bot)');
    expect(Number(below['z-index'])).toBeGreaterThan(Number(rule(phone, '.m-page')['z-index']));
  });

  it('a page with small text on it has a little more scrim over the drawing than Live', () => {
    expect(rule(phone, '.m-steady .bgd-veil')).toEqual({ 'background-color': 'var(--m-scrim)' });
    expect(token('--m-scrim')).toBe('rgba(7, 8, 10, 0.3)');
  });

  it.each([
    ['quiet words on a card', '--m-mut', '--m-card'],
    ['quiet words on the top bar', '--m-mut', '--m-nav-bg'],
    ['LIVE, and the count on a tab', '--m-live-ink', '--m-live'],
    ['Finding…', '--m-find-ink', '--m-find'],
    ['a game that waits for its start', '--m-mut', '--m-chip'],
  ])('%s reads at 4.5:1 or better', (_, ink, on) => {
    const long = (hex: string) => (/^#[0-9a-f]{3}$/i.test(hex) ? hex.replace(/\w/g, '$&$&') : hex);
    expect(contrast(long(token(ink)), token(on))).toBeGreaterThanOrEqual(4.5);
  });

  it('so do the amber words on a card and on a button that is on', () => {
    for (const on of ['--m-card', '--m-on', '--m-bar'])
      expect(contrast(floodlightToken('--amber'), token(on)), on).toBeGreaterThanOrEqual(4.5);
  });

  it('the words of the button on a game stay on it: under each other in the hero, smaller on a narrow card', () => {
    expect(rule(phone, '.m-cta').container).toBe('m-cta / inline-size');
    const hero = block(phone, '@container m-cta (max-width: 330px)');
    expect(rule(hero, '.m-watch.wide')['flex-direction']).toBe('column');
    // 131 px sideways, with 75 px for the button: "Add feed" ran under the … beside it.
    expect(rule(phone, '.m-tv-f').container).toBe('m-foot / inline-size');
    const card = rule(block(phone, '@container m-foot (max-width: 130px)'), '.m-watch');
    const size = (font = '') => parseFloat(/([\d.]+)px/.exec(font)?.[1] ?? '');
    expect(parseFloat(card['font-size'] ?? '')).toBeLessThan(size(rule(phone, '.m-watch').font));
  });

  it('Finding… turns only where motion is welcome', () => {
    expect(rule(phone, ".m-watch[data-state='finding'] .m-i").animation).toContain('m-spin');
    const still = block(phone, '@media (prefers-reduced-motion: reduce)');
    expect(rule(still, '.m-app *')['animation-duration']).toBe('0s !important');
  });

  it('a game on one line: the status has a line of its own under the scores, never over them', () => {
    expect(rule(phone, '.m-grow-teams')['flex-wrap']).toBe('wrap');
    expect(rule(phone, '.m-grow-st')).toMatchObject({
      flex: '1 0 100%',
      overflow: 'hidden',
      'text-overflow': 'ellipsis',
    });
    // The scores are one column from row to row.
    expect(rule(phone, '.m-grow-tms').flex).toBe('0 1 112px');
  });

  it('a 320 px phone has room for the live count and Settings beside the name', () => {
    const small = block(phone, '@media (max-width: 345px)');
    expect(rule(small, '.m-wm .m-i').display).toBe('none');
    expect(parseFloat(rule(small, '.m-wm')['font-size'] ?? '')).toBeLessThan(23);
  });

  it('a tap anywhere on a card or the hero, but on its buttons, opens the game page', () => {
    expect(rule(phone, '.m-tv-open::after')).toMatchObject({ position: 'absolute', inset: '0' });
    expect(Number(rule(phone, '.m-tv-f')['z-index'])).toBeGreaterThan(
      Number(rule(phone, '.m-tv-open::after')['z-index']),
    );
    // On the hero it covers the words; its buttons are outside them.
    expect(rule(phone, '.m-hero.billboard .bb-match::after')).toMatchObject({
      position: 'absolute',
      inset: '0',
    });
    expect(rule(phone, '.m-hero.billboard .bb-copy').position).toBe('relative');
  });
});

describe('phone stylesheet: Multiview (ez-033)', () => {
  const LAND = ".m-app[data-landscape='1']";
  const FRAMED = ".m-app[data-framed='1']";
  const height = (css: string, control: string, area = `${control}::after`) => {
    const look = rule(css, control);
    const [top = 0, , bottom = top] = (rule(css, area).inset ?? '').split(' ').map(parseFloat);
    return parseFloat(look.height ?? look['min-height'] ?? '') - top - bottom;
  };

  it('its games play on an opaque stage, so the dynamic background never shows behind a stream', () => {
    expect(rule(phone, '.m-stage').background).toBe('var(--bg)');
  });

  it('the four quick controls are 50 px high, 44 sideways, on an opaque bar', () => {
    expect(rule(phone, '.m-dock')).toMatchObject({
      'grid-template-columns': 'repeat(4, minmax(0, 1fr))',
      background: 'var(--bg)',
    });
    expect(rule(phone, '.m-dockb').height).toBe('50px');
    expect(rule(phone, `${LAND} .m-dockb`).height).toBe('44px');
    // The slant is drawn behind the label, so it does not cut the touch area.
    expect(rule(phone, '.m-dockb')['clip-path']).toBeUndefined();
  });

  it('Swap in is 32 px high (28 sideways) and hit in 44', () => {
    expect(rule(phone, '.m-slant').height).toBe('32px');
    expect(height(phone, '.m-slant')).toBe(44);
    expect(height(phone, `${FRAMED} .m-brow .m-slant`)).toBe(44);
  });

  it('1+3 upright: the program, then one row that one, two or three small games fill', () => {
    const wall = ".m-wall[data-view='p13']";
    expect(rule(phone, wall)['grid-template-columns']).toBe('repeat(6, minmax(0, 1fr))');
    expect(rule(phone, `${wall} .m-tile.r-main`)['grid-column']).toBe('1 / -1');
    expect(rule(phone, `${wall} .m-tile.r-bench`)['grid-column']).toBe('span var(--m-span, 2)');
  });

  it('sideways a small game fills its cell: the taller upright shape is upright only', () => {
    const three = ".m-wall[data-view='p13']:has(.r-bench ~ .r-bench ~ .r-bench) .m-tile.r-bench";
    // It outranks the sideways rule, so it must not reach there.
    expect(rule(phone, three)).toEqual({});
    expect(rule(phone, `.m-app:not([data-landscape='1']) ${three}`)['aspect-ratio']).toBeDefined();
    expect(rule(phone, `${LAND} .m-tile:not(.r-hidden):not(.r-pip)`)['aspect-ratio']).toBe('auto');
  });

  it('sideways with its controls up, they lie over no game and not over the bench', () => {
    expect(rule(phone, `${FRAMED} .m-wall`)['margin-bottom']).toBe('var(--m-dock-h)');
    // As specific as the bar that does lie over the games, and later in the file.
    expect(rule(phone, `${FRAMED}[data-landscape='1'][data-dock='1']`)['--over-s']).toBe('0px');
    expect(rule(phone, `${FRAMED} .m-dock`).right).toBe('calc(var(--m-right) + 12px + var(--m-bench-c))');
    expect(rule(phone, `${FRAMED} .m-dock`).left).toBe('calc(var(--m-left) + var(--m-rail-w))');
  });

  it('a bench line breaks between its parts, never inside a score', () => {
    expect(rule(phone, '.m-brow-t small > span')['white-space']).toBe('nowrap');
  });

  it('three games in a row: names and scores fit a third of a phone', () => {
    const third = (width: number) => (width - 2 * 14 - 2 * 6) / 3;
    for (const width of [360, 390, 412, 430]) expect(third(width)).toBeLessThan(140);
    expect(rule(block(phone, '@container (max-width: 140px)'), '.m-tile .m-bug .tm .lg').display).toBe(
      'none',
    );
    expect(third(320)).toBeLessThan(100);
    expect(rule(block(phone, '@container (max-width: 100px)'), '.m-tile .m-bug .num').display).toBe('none');
  });

  it.each(['.m-l3.sm .m-l3-b', '.m-likely.sm', '.m-finplate button', '.m-note .m-btn'])(
    '%s is hit in at least 44 px on the smallest tiles too',
    (control) => {
      const tiny = block(phone, '@container (max-width: 140px)');
      expect(height(tiny, `.m-tile ${control}`)).toBeGreaterThanOrEqual(44);
    },
  );
});

describe('phone stylesheet: the player (ez-033)', () => {
  it('its bar is 64 px, sticks to the top, and its switches are 44 px high', () => {
    expect(rule(phone, '.m-ptab').height).toBe('64px');
    expect(rule(phone, '.m-tg').height).toBe('44px');
    expect(rule(phone, '.m-tg')['clip-path']).toBeUndefined();
    expect(rule(phone, '.m-fitb')).toMatchObject({ width: '44px', height: '44px' });
  });

  it('the program has its red line above and below the picture, upright only', () => {
    const upright = ".m-app:not([data-landscape='1']) .m-wall[data-view='player'] .m-tile.bare.pgm::after";
    expect(rule(phone, upright)['border-width']).toBe('3px 0');
    expect(rule(phone, '.m-tile.bare.pgm::after').border).toBe('0');
  });

  it('a queue row is a 50 px card with its team’s colour on the edge', () => {
    expect(rule(phone, '.m-queue li button')).toMatchObject({
      'min-height': '50px',
      background: 'var(--m-card)',
      'border-left': '3px solid var(--qc, var(--m-line-2))',
    });
    expect(rule(phone, '.m-queue .lgs > * + *')['margin-left']).toBe('-6px');
  });
});

describe('phone stylesheet: Settings (ez-025, ez-033)', () => {
  const SET = "[data-ui='mobile'] .m-app .set-screen";
  const SIDEWAYS = "[data-ui='mobile'] .m-app:is([data-rail='1'], [data-landscape='1']) .set-screen";
  const RAIL = ".m-app[data-rail='1']";
  const settings = read('settings.css');

  it('no desktop line runs through the text or past the edge, where the page would scroll sideways', () => {
    // Both are there on the desktop: beside the menu, and after a section's title.
    expect(rule(settings, '.set-screen::after').content).toBe("''");
    expect(rule(read('app.css'), '.eh .ln::after').content).toBe("''");
    expect(rule(phone, `${SET}::after`).display).toBe('none');
    // The title is the page's own, so the section's (with its line) is there to be heard only.
    expect(rule(phone, `${SET} .ph-head .eh-h`)).toMatchObject({
      position: 'absolute',
      width: '1px',
      overflow: 'hidden',
    });
  });

  it('leaves out the desktop’s section numbers and the keys', () => {
    for (const part of ['.ph-head :is(.art, .big, .kick)', '.set-keys'])
      expect(rule(phone, `${SET} ${part}`).display, part).toBe('none');
  });

  it('a section is part of the phone’s page: no screen of its own over the tabs', () => {
    expect(rule(settings, '.set-screen').position).toBe('fixed');
    expect(rule(phone, SET)).toMatchObject({ position: 'static', background: 'none' });
    // Its cards are the phone's.
    expect(rule(phone, `${SET} .box`)).toMatchObject({
      background: 'var(--m-card)',
      'border-color': 'var(--m-line-2)',
    });
    expect(rule(phone, '.m-setbody .m-card').background).toBe('var(--m-card)');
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

  it('sideways, the way back, the name and the group’s pages share one line', () => {
    // The bar is that line, and the head's parts stand on it themselves.
    expect(rule(phone, `${RAIL} .m-chrome .m-sethead`).display).toBe('contents');
    const order = (part: string) => Number(rule(phone, `${RAIL} ${part}`).order ?? 0);
    expect(order('.m-sethead > .m-ib.bare')).toBe(0);
    expect(order('.m-sethead h1')).toBe(1);
    expect(order('.m-chiprail')).toBe(2);
    expect(order('.m-sethead > .m-ib.sq')).toBe(3);
    expect(rule(phone, `${RAIL} .m-chiprail`).height).toBe('44px');
  });

  it('sideways, the list stands beside the sources, and its rows are still 44 px', () => {
    expect(rule(phone, `${RAIL} .m-setbody[data-page='list']`).display).toBe('grid');
    expect(parseInt(rule(phone, `${RAIL} .m-setlist button`)['min-height']!)).toBeGreaterThanOrEqual(44);
    expect(parseInt(rule(phone, '.m-setlist button')['min-height']!)).toBeGreaterThanOrEqual(44);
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
