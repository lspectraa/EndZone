import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { pictureInset } from '../lib/scorebar';
import { PHONE_MARKS } from '../lib/thumb/sizes';
import { HOLD_REMOVE_MS } from '../mobile/lib/rotary';

// jsdom applies no stylesheets, so the layout rules behind the phone fixes are read from the CSS.
const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(join(here, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const phone = read('mobile.css');
/** Live's look (ez-067). It loads after mobile.css. */
const slash = read('slashPhone.css');
/** The tile menu (ez-072). */
const rotary = read('rotary.css');
const LOOK = "html:root[data-theme][data-cards='hybrid-cb']";
const theme = read('../theme/mobile.css');
const news = read('news.css');
/** The multiview the phone shares its final-score screen with (ez-073). */
const desktop = read('multiview.css');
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

describe('empty Multiview uses the No games on panel', () => {
  it('collapses the empty wall so the panel fills the stage', () => {
    expect(rule(phone, ".m-wall[data-view='single']:has(+ .nogames)").height).toBe('0');
    expect(rule(phone, ".m-stage:has(.m-wall[data-view='single'] + .nogames)")['overflow-y']).toBe('auto');
  });

  it('sizes the phone and landscape panels for the stage', () => {
    expect(rule(news, '.nogames.landscape')['padding-bottom']).toBe(
      'calc(var(--m-dock-h, 0px) + var(--m-bot, 0px))',
    );
    const pad = rule(news, '.nogames.landscape .nogames-c').padding ?? '';
    expect(pad).toContain('var(--m-pad');
  });
});

describe('phone stylesheet: sideways playback fills the screen and never scrolls (ez-040)', () => {
  const LAND = ".m-app[data-landscape='1']";

  it('the stage has no room round it and cannot be scrolled, by a finger or by the focus', () => {
    expect(rule(phone, `${LAND} .m-stage`)).toEqual({
      bottom: 'var(--dock-s)',
      padding: '0',
      // `hidden` for a WebView without `clip`; the app puts the scroll position back to 0 there.
      overflow: 'clip',
    });
    // No page under it can move the whole app either.
    expect(rule(phone, '.m-app').overflow).toBe('clip');
    expect(rule(phone, '.m-app').inset).toBe('0');
  });

  it('the rows share the height there is, however many games are on', () => {
    expect(rule(phone, `${LAND} .m-wall`)).toMatchObject({
      height: '100%',
      'min-height': '0',
      'grid-auto-rows': 'minmax(0, 1fr)',
    });
    // The 16:9 shape would push the last row off the screen.
    const tile = rule(phone, `${LAND} .m-tile:not(.r-hidden):not(.r-pip)`);
    expect(tile).toMatchObject({ 'aspect-ratio': 'auto', 'min-height': '0' });
  });

  it('1+3 is the program and one column that the others share', () => {
    const wall = `${LAND} .m-wall:is([data-view='p13'], [data-view='p12'])`;
    expect(rule(phone, `${wall}:has(.r-bench)`)['grid-template-columns']).toBe(
      'minmax(0, 1.65fr) minmax(0, 1fr)',
    );
    expect(rule(phone, `${wall}:has(.r-bench) .m-tile.r-main`)).toEqual({
      'grid-column': '1',
      'grid-row': '1 / span var(--m-rows, 3)',
    });
    expect(rule(phone, `${wall} .m-tile.r-bench`)['grid-column']).toBe('2');
  });

  it('there is no tab bar there: the games start at the screen’s own edge', () => {
    expect(rule(phone, LAND)['--nav-s']).toBe('0px');
    expect(rule(phone, LAND)['--dock-s']).toBe('0px');
    expect(rule(phone, `${LAND}::after`).display).toBe('none');
  });

  it('the games make room for the control bar, so it lies over none of them', () => {
    const dock = rule(phone, `${LAND} .m-dock`);
    expect(dock.height).toBe('calc(var(--m-dock-h) + var(--m-bot))');
    expect(dock['padding-bottom']).toBe('var(--m-bot)');
    expect(dock.bottom).toBe('0');
    expect(rule(phone, `${LAND}[data-dock='1']`)['--dock-s']).toBe(dock.height);
  });

  it('an error sits above the bar, and what a game shows at its lower edge above the error', () => {
    expect(rule(phone, `${LAND} .m-lane:not([data-over])`).bottom).toBe('max(var(--m-bot), var(--dock-s))');
    expect(rule(phone, `${LAND}[data-toast='1'] .m-tile.r-main`)['--m-lift']).toBe('var(--m-lane-h)');
    for (const part of ['.m-l3', '.m-likely', '.m-likely.sm'])
      expect(rule(phone, part).bottom, part).toContain('var(--on-b)');
    // The final-score screen is the desktop's: its lower edge is `--safe`, which is the lift here (ez-073).
    expect(rule(phone, '.m-tile > .ov.fin')['--safe']).toBe('var(--m-lift, 0px)');
    expect(rule(phone, '.m-tile > .keptf')['--safe']).toBe('var(--on-b)');
    for (const part of ['.ov.fin .fi', '.ov.fin.cmp .fi', '.ov.fin.short .fi'])
      expect(rule(desktop, part).inset, part).toContain('var(--safe, 0px)');
    expect(rule(phone, '.m-tile[data-tight] .ov.fin .fi').inset).toContain('var(--safe, 0px)');
    expect(rule(phone, '.m-tile > .keptf').bottom).toContain('var(--safe, 0px)');
  });

  it('the pictures go under the camera, and what is written on them keeps clear of it', () => {
    const at = (tiles: string) => rule(phone, `${LAND} .m-tile:is(${tiles})`);
    expect(at(".r-main, .r-grid[data-pos='0'], .r-grid[data-pos='20']")['--m-in-l']).toBe('var(--m-left)');
    expect(at(".bare, .r-bench, .r-grid[data-pos='10'], .r-grid[data-pos='30']")['--m-in-r']).toBe(
      'var(--m-right)',
    );
  });
});

describe('phone stylesheet: the multiview upright (ez-040)', () => {
  it('its games have no gutter, no frame and 2 px between them', () => {
    // The stage keeps only the phone's own insets, which are 0 at the sides upright.
    expect(rule(phone, '.m-stage').padding).toBe('var(--m-top) var(--m-right) 12px var(--m-left)');
    const wall = rule(phone, '.m-wall');
    expect(wall.gap).toBe('2px');
    for (const side of ['margin', 'padding', 'padding-inline']) expect(wall[side], side).toBeUndefined();
    const tile = rule(phone, '.m-tile');
    for (const side of ['margin', 'border', 'clip-path', 'border-radius'])
      expect(tile[side], side).toBeUndefined();
  });

  it('no tile has the slanted yellow corner', () => {
    for (const part of ['.m-tile::before', '.m-tile.pgm::before', '.m-tile::after'])
      expect(rule(phone, part)['clip-path'], part).toBeUndefined();
    expect(phone).not.toMatch(/\.m-corner|\.m-tick/);
  });

  it('the tab bar keeps its place: the stage ends above it, controls or not', () => {
    expect(rule(phone, '.m-stage').bottom).toBe('calc(var(--nav-s) + var(--dock-s) + var(--lane-s))');
    expect(rule(phone, ".m-app[data-nav='1']")['--nav-s']).toBe('calc(var(--m-nav-h) + var(--m-bot))');
    expect(rule(phone, '.m-dock').bottom).toBe('var(--nav-s)');
    expect(rule(phone, '.m-nav')['grid-template-columns']).toBe('repeat(3, minmax(0, 1fr))');
  });
});

describe('phone stylesheet: the outline is around the picture (ez-083)', () => {
  const WRITTEN = '.m-tile > :is(.m-bug, .m-pinb, .m-l3, .m-likely, .keptf)';
  type Tile = [w: number, h: number];
  /** A length of the sheet in px: in a tile of this size, with the properties of these rules and `set`. */
  function px(value: string, [w, h]: Tile, parts: string[], set: Record<string, string | number>): number {
    const all: Record<string, string | number> = Object.assign({}, ...parts.map((p) => rule(phone, p)), set);
    let sum = value;
    while (sum.includes('var('))
      sum = sum.replace(/var\((--[\w-]+)(?:, ([^()]+))?\)/, (_, name: string, or?: string) => {
        const got = all[name] ?? or;
        if (got == null) throw new Error(`${name} is not set`);
        return `(${got})`;
      });
    const js = sum
      .replace(/([\d.]+)cqw/g, `($1 * ${w / 100})`)
      .replace(/([\d.]+)cqh/g, `($1 * ${h / 100})`)
      .replace(/([\d.]+)px/g, '$1')
      .replace(/calc\(/g, '(')
      .replace(/(min|max)\(/g, 'Math.$1(');
    return Number(new Function(`return ${js}`)());
  }
  /** Sideways on a 915 × 412 phone, with the controls up, and upright. */
  const HALF: Tile = [456.5, 412];
  const HALF_DOCK: Tile = [456.5, 348];
  const QUARTER: Tile = [456.5, 205];
  const SIDE: Tile = [344.5, 136];
  const UPRIGHT: Tile = [412, 231.75];
  const HD = { '--pic-ratio': 16 / 9 };

  it('has the edges of the picture in a tile and a stream of any shape', () => {
    expect(rule(phone, '.m-tile')['container-type']).toBe('size');
    expect(rule(phone, '.m-tile:is(.pgm, .promoted)::after').inset).toBe('var(--pic-y) var(--pic-x)');
    for (const tile of [HALF, HALF_DOCK, QUARTER, SIDE, UPRIGHT])
      for (const shape of [16 / 9, 4 / 3, 2.37, 9 / 16]) {
        const [w, h] = tile;
        const wide = Math.min(w, h * shape);
        const at = (v: string) => px(v, tile, ['.m-tile'], { '--pic-ratio': shape });
        expect(at('var(--pic-x)')).toBeCloseTo((w - wide) / 2, 6);
        expect(at('var(--pic-y)')).toBeCloseTo((h - wide / shape) / 2, 6);
        // The scorebug's bar is on the same edge.
        expect(at('var(--pic-y)')).toBeCloseTo(pictureInset({ w, h }, { w: shape, h: 1 }, 'fit')!, 6);
      }
  });

  it('does not run over a break: that is on the picture, or in the black where all of it fits', () => {
    const band = rule(phone, '.m-l3');
    const at = (side: 'left' | 'bottom', tile: Tile, set = {}) =>
      px(band[side]!, tile, ['.m-tile', WRITTEN, '.m-l3'], { ...HD, ...set });
    expect(at('bottom', HALF)).toBe(0);
    expect(at('bottom', HALF_DOCK)).toBeCloseTo(45.6, 1);
    expect(at('left', QUARTER)).toBeCloseTo(46, 1);
    // An error lies over the lower edge, as high as this.
    expect(at('bottom', QUARTER, { '--m-lift': '44px' })).toBe(44);
    expect(at('bottom', HALF, { '--m-lift': '44px' })).toBeCloseTo(77.6, 1);
    expect(at('bottom', [456.5, 700], { '--m-lift': '44px' })).toBe(44);
    // As wide as the tile where the picture is too narrow for one line.
    expect(at('left', [300, 136])).toBe(0);
  });

  it('does not run over the scorebug in the corner, or the pin', () => {
    const bug = ['.m-tile', WRITTEN, '.m-bug'];
    const left = (tile: Tile, set = {}) => px('var(--in)', tile, bug, { ...HD, ...set });
    expect(left(QUARTER)).toBeCloseTo(46, 1);
    expect(left(SIDE)).toBeCloseTo(51.4, 1);
    // The camera's margin is part of the way, and may be all of it.
    expect(left(QUARTER, { '--m-in-l': '40px' })).toBeCloseTo(6, 1);
    expect(left(QUARTER, { '--m-in-l': '60px' })).toBe(0);
    // No further in than leaves it one line.
    expect(left([205, 115.3], { '--pic-ratio': 4 / 3 })).toBe(0);
    const top = (tile: Tile, more: string[] = []) => px('var(--on-t)', tile, [...bug, ...more], HD);
    expect(top(HALF)).toBe(0);
    expect(top([568.5, 412])).toBe(0);
    expect(top([568.5, 412], ['.m-bug:has(.dd)'])).toBeCloseTo(46.1, 1);
    expect(top([385.7, 254.7])).toBeCloseTo(18.9, 1);
    const pin = rule(phone, '.m-pinb').right!;
    expect(px(pin, QUARTER, ['.m-tile', WRITTEN, '.m-pinb'], HD)).toBeCloseTo(52, 1);
  });
});

describe('phone stylesheet: messages and sheets (ez-025)', () => {
  const z = (selector: string) => Number(rule(phone, selector)['z-index']);

  it('with a sheet open the message lane is on top of it, and presses go through to the sheet', () => {
    const over = rule(phone, ".m-lane[data-over='1']");
    for (const surface of ['.m-sheet', "[data-ui='mobile'] .m-app .panel"])
      expect(Number(over['z-index']), surface).toBeGreaterThan(z(surface));
    for (const surface of ['.m-rot-scrim', '.m-rot', '.m-tile[data-rise]'])
      expect(Number(over['z-index']), surface).toBeGreaterThan(Number(rule(rotary, surface)['z-index']));
    expect(over['pointer-events']).toBe('none');
    expect(over.bottom).toBe('var(--m-bot)');
  });

  it('picture-in-picture shows the game only, whatever is open', () => {
    expect(rule(phone, ".m-app[data-view='pip'] > :not(.m-stage)").display).toBe('none');
  });

  it('hints and the story keep the sheet’s margins', () => {
    expect(rule(phone, '.m-listhint').margin).toBe('12px var(--m-pad)');
    expect(rule(phone, '.m-nsheet .news-summary').padding).toBe('4px var(--m-pad) 8px');
    expect(rule(phone, '.m-nsheet .news-summary .fbtn')['min-height']).toBe('44px');
  });
});

describe('phone stylesheet: the rotary tile menu (ez-072)', () => {
  it('stands in its corner inside the system bars, and its surface goes on under them', () => {
    expect(rule(rotary, '.m-rot-disc').bottom).toBe('var(--m-bot)');
    expect(rule(rotary, ".m-rot[data-corner='right'] .m-rot-disc").right).toBe('var(--m-right)');
    expect(rule(rotary, ".m-rot[data-corner='left'] .m-rot-disc").left).toBe('var(--m-left)');
    expect(rule(rotary, '.m-rot-face').bottom).toBe('calc(var(--m-bot) * -1)');
  });

  it('has the lifted tile over the menu, and one that is too tall under the disc', () => {
    const z = (selector: string) => Number(rule(rotary, selector)['z-index']);
    expect(z('.m-tile[data-rise]')).toBeGreaterThan(z('.m-rot'));
    expect(z(".m-tile[data-rise='under']")).toBeGreaterThan(z('.m-rot-scrim'));
    expect(z(".m-tile[data-rise='under']")).toBeLessThan(z('.m-rot'));
    expect(rule(rotary, '.m-app[data-menu] .m-stage')['z-index']).toBe('auto');
  });

  it('keeps a finger on the disc from scrolling the page', () => {
    for (const part of ['.m-rot-scrim', '.m-rot-face', '.m-rot-b', '.m-rot-rm'])
      expect(rule(rotary, part)['touch-action'], part).toBe('none');
  });

  it('gives every control at least 44 px', () => {
    const px = (selector: string, key: string) => parseFloat(rule(rotary, selector)[key] ?? '0');
    for (const part of ['.m-rot-b', '.m-rot-rm']) {
      expect(px(part, 'width'), part).toBeGreaterThanOrEqual(44);
      expect(px(part, 'height'), part).toBeGreaterThanOrEqual(44);
    }
    expect(rule(rotary, '.m-rot-ask')['grid-template']).toBe('24px 44px / 1fr 1fr');
  });

  it('fills the chip’s ring for as long as the hold takes', () => {
    expect(rule(rotary, '.m-rot-rm[data-hold] .g .p').transition).toContain(
      `stroke-dashoffset ${HOLD_REMOVE_MS}ms linear`,
    );
  });

  it('draws the disc with the two tokens the solid fallback replaces (slash.test.ts)', () => {
    const face = rule(rotary, '.m-rot-face');
    expect(face.background).toBe('var(--sl-menu)');
    expect(face['backdrop-filter']).toBe('var(--sl-card-blur)');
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

describe('phone stylesheet: the desktop’s final-score screen (ez-073)', () => {
  it('has no final-score styles of its own', () => {
    expect(phone).not.toMatch(/\.m-final|\.m-finplate/);
  });

  it('two games side by side have no room for the sides: the score bug over the card has the teams', () => {
    const small = block(phone, '@container ov (max-width: 240px)');
    // Two games side by side on phones 360 to 430 px wide, edge to edge with a 2 px gap.
    for (const width of [360, 390, 412, 430]) expect((width - 2) / 2).toBeLessThan(240);
    expect(rule(small, '.m-tile .ov.fin .fside').display).toBe('none');
    expect(rule(small, '.m-tile .ov.fin .fmid').display).toBeUndefined();
    expect(rule(small, '.m-tile .ov.fin .fi')['grid-template-columns']).toBe('minmax(0, 1fr)');
  });

  it('keeps clear of the camera on both sides alike, so the score stays on the slash', () => {
    expect(rule(phone, '.m-tile .ov.fin .fi')['margin-inline']).toBe(
      'max(var(--m-in-l, 0px), var(--m-in-r, 0px))',
    );
  });

  it('dims the picture as the desktop does', () => {
    expect(rule(phone, '.m-tile.is-final:not(.kept) .m-surface').filter).toBe(
      rule(desktop, '.tile.is-final:not(.kept) video').filter,
    );
    expect(rule(phone, '.m-tile.is-final.kept .m-surface').filter).toBe(
      rule(desktop, '.tile.is-final.kept video').filter,
    );
  });
});

describe('phone stylesheet: touch areas (ez-025)', () => {
  it.each([
    ['.m-btn.xs', '.m-btn.xs::after'],
    ['.m-tile .ov.fin .facts .fbtn', '.m-tile .ov.fin .facts .fbtn::after'],
    ['.m-tile > .keptf button', '.m-tile > .keptf button::after'],
    ['.m-l3-b', '.m-l3-b::after'],
    ['.m-l3.sm .m-l3-b', '.m-l3.sm .m-l3-b::after'],
    ['.m-likely.sm', '.m-likely.sm::after'],
    ['.m-tile[data-tight] .ov.fin .facts .fbtn', '.m-tile[data-tight] .ov.fin .facts .fbtn::after'],
  ])('%s takes presses over at least 44 px', (control, area) => {
    const look = rule(phone, control);
    const [top = 0, , bottom = top] = (rule(phone, area).inset ?? '').split(' ').map(parseFloat);
    expect(parseFloat(look['min-height'] ?? '0') - top - bottom).toBeGreaterThanOrEqual(44);
    // Clipping the control would clip its touch area with it: the shape is drawn behind the label.
    expect(look['clip-path']).toBeUndefined();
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

  it('each score is centred under its own mark, with room for the clock under both (ez-081)', () => {
    const card = `${LOOK} .m-home .m-tv`;
    const score = rule(slash, `${card} .mq-sc`);
    expect(score).toMatchObject({
      top: 'calc(var(--mk-y) + var(--mk-size) / 2 + 1px)',
      transform: 'translateX(-50%)',
    });
    expect(rule(slash, `${card} .mq-sc.l`).left).toBe('var(--mk-away)');
    // The desktop's card holds it by its right edge.
    expect(rule(slash, `${card} .mq-sc.r`)).toMatchObject({ left: 'var(--mk-home)', right: 'auto' });

    // Badges, marks, scores and clock are one under the other, so no width makes them meet. The thicker
    // rim of a starred team takes 2px off the art.
    const px = (value = '') => parseFloat(value.replace('calc(', ''));
    const art = px(rule(slash, `${card} .thumb-art`).height) - 2;
    const badges = px(rule(slash, `${card} .mq-top`).top) + 14;
    const mark = (art * PHONE_MARKS.y) / 100;
    expect(mark - PHONE_MARKS.size / 2).toBeGreaterThan(badges);
    const clock = rule(slash, `${card} .mq-ov > .mq-time`);
    const clockTop = art - px(clock.bottom) - px(clock.height);
    expect(mark + PHONE_MARKS.size / 2 + 1 + px(score['font-size'])).toBeLessThan(clockTop);
  });

  it('the top bar, the filters and the picked games cover the cards that scroll under them', () => {
    const under = [
      ...['.nthumb .nword', '.nthumb .nglyph', '.nthumb .nsport'].map((x) => rule(news, x)['z-index']),
      rule(floodlight, '.mq-ov')['z-index'],
      // The card's own tap area and its buttons.
      rule(phone, '.m-tv-open::after')['z-index'],
      rule(phone, '.m-tv-f')['z-index'],
    ].map(Number);
    expect(Math.min(...under)).toBeGreaterThan(0);
    for (const bar of ['.m-chrome', '.m-pagedock']) {
      // The filters are a second `.m-chrome`, so they stick like the first.
      expect(rule(phone, bar).position, bar).toBe('sticky');
      expect(Number(rule(phone, bar)['z-index']), bar).toBeGreaterThan(Math.max(...under));
    }
  });

  it('sideways, the page and its messages start at the rail, with the cards beside the hero', () => {
    // The rail is past the camera cut-out already.
    for (const page of ['.m-page', '.m-stage'])
      expect(rule(phone, `${RAIL} ${page}`).left, page).toBe('calc(var(--m-left) + var(--m-rail-w))');
    expect(rule(phone, `${RAIL} :is(.m-stage, .m-page)`)['padding-left']).toBe('0');
    // The rail covered the start of a message.
    expect(rule(phone, `${RAIL} .m-lane`).left).toBe('calc(var(--m-left) + var(--m-rail-w))');
    expect(rule(slash, `${LOOK} ${RAIL} .m-lead:has(> .m-herosec)`)).toMatchObject({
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

  it('has the locked heights: a 52 px top bar, a 46 px rail and picking bar, 62 px tabs, a 60 px side rail', () => {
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
    // The stage stays opaque (`var(--bg)` under the wash) so a page never shows through a stream.
    expect(rule(phone, '.m-stage').background).toContain('var(--bg)');
    const cards = ['.m-tv', '.m-grow', '.m-lnote', '.m-nlead', '.m-ncard', '.m-feedlist .feed-row'];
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
    const hero = rule(slash, `${LOOK} ${RAIL} .m-lead:has(> .m-herosec) > .m-herosec`);
    // Held by its lower edge. By its upper one, the buttons of a tall card stayed under the screen.
    expect(hero).toMatchObject({ position: 'sticky', 'align-self': 'end' });
    expect(hero.top).toBeUndefined();
    expect(hero.bottom).toBe('calc(max(0px, var(--hero-room) - 300px) + var(--hero-dock) - 4px)');
    // The room it fills is what the bar at the top leaves.
    const px = (value = '') => value.split(' ').map((n) => parseFloat(n) || 0);
    const chrome = parseFloat(rule(phone, `${RAIL} .m-chrome`).height ?? '');
    const gap = px(rule(slash, `${LOOK} ${RAIL} .m-lead:has(> .m-herosec)`).padding)[0] ?? 0;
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
  const height = (css: string, control: string, area = `${control}::after`) => {
    const look = rule(css, control);
    const [top = 0, , bottom = top] = (rule(css, area).inset ?? '').split(' ').map(parseFloat);
    return parseFloat(look.height ?? look['min-height'] ?? '') - top - bottom;
  };

  it('its games play on an opaque stage, so the dynamic background never shows behind a stream', () => {
    expect(rule(phone, '.m-stage').background).toContain('var(--bg)');
    expect(rule(phone, '.m-stage')['justify-content']).toBe('flex-start');
    expect(rule(phone, '.m-wall')['margin-block']).toBe('auto');
    expect(rule(phone, '.m-wall')['flex-shrink']).toBe('0');
    expect(rule(phone, '.m-stage > *')['flex-shrink']).toBe('0');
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

  it('a slanted button is 32 px high and hit in 44, and so is Keep on a game that was cut away', () => {
    expect(rule(phone, '.m-slant').height).toBe('32px');
    expect(height(phone, '.m-slant')).toBe(44);
    const keep = rule(phone, '.m-stamp button');
    const line = parseFloat(
      /([\d.]+)px/.exec(rule(phone, '.m-tile:not(.r-main) .m-stamp')['font-size'] ?? '')![1]!,
    );
    const over = parseFloat(rule(phone, '.m-stamp button::after').inset ?? '');
    expect(line + 2 * parseFloat(keep.padding ?? '') - 2 * over).toBeGreaterThanOrEqual(42);
    expect(keep['pointer-events']).toBe('auto');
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

  it('three games in a row: names and scores fit a third of a phone', () => {
    const third = (width: number) => (width - 2 * 2) / 3;
    for (const width of [360, 390, 412, 430, 448]) expect(third(width)).toBeLessThan(150);
    expect(rule(block(phone, '@container (max-width: 150px)'), '.m-tile .m-bug .tm .lg').display).toBe(
      'none',
    );
  });

  it('the tap hint is not drawn over a game’s page or menu, which open inside the board', () => {
    const z = (selector: string) => Number(rule(phone, selector)['z-index']);
    // The board is under the hint, and so is everything in it.
    expect(z('.m-stage')).toBeLessThan(z('.m-hintbar'));
    expect(rule(phone, '.m-app:has(.m-stage .m-sheet) .m-hintbar').display).toBe('none');
  });

  it('the smallest tiles: the Keep stamp does not lie on the break label, and It’s back stays', () => {
    const tiny = block(phone, '@container (max-width: 150px)');
    expect(rule(tiny, '.m-tile .m-stamp ~ .m-l3.sm > :not(.m-l3-b)').display).toBe('none');
  });

  it.each(['.m-l3.sm .m-l3-b', '.m-likely.sm', '.m-note .m-btn'])(
    '%s is hit in at least 44 px on the smallest tiles too',
    (control) => {
      const tiny = block(phone, '@container (max-width: 150px)');
      expect(height(tiny, `.m-tile ${control}`)).toBeGreaterThanOrEqual(44);
    },
  );
});

describe('phone stylesheet: the director’s queue (ez-033)', () => {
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
