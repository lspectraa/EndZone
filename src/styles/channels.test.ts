import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// jsdom applies no stylesheets, so the channel cards' locked sizes and states (ez-030) are read from
// the CSS.
const here = dirname(fileURLToPath(import.meta.url));
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const css = strip(readFileSync(join(here, 'channels.css'), 'utf8'));
const phone = strip(readFileSync(join(here, 'mobile.css'), 'utf8'));
const tokens = strip(readFileSync(join(here, '../theme/tokens.css'), 'utf8'));
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
const GATE = '@media (hover: hover) and (pointer: fine)';

/** Every innermost rule with the at-rule around it. */
function rules(sheet: string) {
  const out: { around: string; selector: string; body: string }[] = [];
  let around = '';
  for (const m of sheet.matchAll(/([^{}]*)\{([^{}]*)\}|([^{}]*)\{|\}/g)) {
    if (m[1] !== undefined) out.push({ around, selector: tidy(m[1]), body: m[2] ?? '' });
    else around = m[3] === undefined ? '' : tidy(m[3]);
  }
  return out;
}
/** Declarations of the rules with exactly this selector list, merged. */
function rule(selector: string, around = '', sheet = css): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rules(sheet)) {
    if (r.selector !== selector || r.around !== around) continue;
    for (const decl of r.body.split(';')) {
      const i = decl.indexOf(':');
      if (i > 0) out[decl.slice(0, i).trim()] = tidy(decl.slice(i + 1));
    }
  }
  return out;
}
const px = (v = '') => parseFloat(v);
function sides(v = ''): [number, number, number, number] {
  const [a = 0, b = a, c = a, d = b] = v.split(' ').map(parseFloat);
  return [a, b, c, d];
}
const FOCUS = "[data-theme='floodlight'] .ch-card:focus-visible, html.ez-pad .ch-card:focus";

describe('channel cards: sizes (ez-030)', () => {
  it('desktop: 300 × 224 cards in two rows that scroll sideways and snap', () => {
    expect(rule('.ch-card')).toMatchObject({ width: '300px', height: '224px', 'border-radius': '3px' });
    expect(rule('.ch-grid')).toMatchObject({
      'grid-template-rows': 'repeat(2, auto)',
      'grid-auto-flow': 'column',
      'grid-auto-columns': '300px',
      gap: '10px',
      'overflow-x': 'auto',
    });
    expect(rule('.ch-grid')['scroll-snap-type']).toMatch(/^x /);
  });

  it('the scroller leaves room for the focus frame and the hover lift on every side', () => {
    const focus = rule(FOCUS);
    const frame = px(focus.outline) + px(focus['outline-offset']);
    expect(focus.outline).toBe('4px solid var(--amber)');
    expect(frame).toBe(7);
    const grid = rule('.ch-grid');
    const pad = sides(grid.padding);
    for (const side of pad) expect(side).toBeGreaterThanOrEqual(10);
    expect(pad[2]).toBeGreaterThanOrEqual(14);
    const lift = Math.abs(px(rule('.ch-card:hover', GATE).transform?.replace('translateY(', '')));
    expect(lift).toBe(4);
    expect(pad[0]).toBeGreaterThan(lift);
    // The side margins give the padding back: the first card lines up with the page.
    expect(sides(grid.margin)[1]).toBe(-pad[1]);
    expect(px(grid['scroll-padding-inline'])).toBe(pad[3]);
  });

  it('no row gives way, so the buttons are never squeezed or cut', () => {
    expect(rule('.ch-card > *')['flex-shrink']).toBe('0');
    expect(rule('.ch-card').overflow).toBeUndefined();
    expect(rule('.ch-acts').padding).toBe('6px 16px 14px');
    // The tallest desktop card: a two-line name, its family line and two games.
    const head = px(rule('.ch-head').height);
    const sign = 6 + 2 * 25 + 4 + 11 * 1.2;
    const bay = 10 + 8 + 1 + 2 * px(rule('.ch-game, .ch-empty').height) + 1;
    const acts = 6 + px(rule('.ch-card .fbtn').height) + 14;
    expect(head + sign + bay + acts).toBeLessThanOrEqual(224);
  });

  it('phone: two columns of at least 158 × 236 at 360 px, never one', () => {
    const list = rule('.m-chlist');
    expect(list.gap).toBe('12px');
    expect(list['grid-template-columns']).toBe('repeat(auto-fill, minmax(min(158px, calc(50% - 6px)), 1fr))');
    expect((360 - 2 * 16 - 12) / 2).toBe(158);
    expect(rule('.ch-card.is-phone')).toMatchObject({ 'min-height': '236px', width: 'auto' });
  });

  it('phone: a long name steps 19 → 16.5 → 14.5 px', () => {
    expect(rule('.is-phone .ch-call b')['font-size']).toBe('19px');
    expect(rule(".is-phone .ch-call b[data-fit='1']")['font-size']).toBe('16.5px');
    expect(rule(".is-phone .ch-call b[data-fit='2']")['font-size']).toBe('14.5px');
    expect(rule('.ch-call b')['-webkit-line-clamp']).toBe('2');
  });

  it('phone: every control takes presses over at least 44 px, without being clipped', () => {
    const grow = (inset?: string) => sides(inset).map((n) => -n) as [number, number, number, number];
    const line = grow(rule('.is-phone .ch-game::after').inset);
    const height = px(rule('.is-phone :is(.ch-game, .ch-empty)')['min-height']);
    expect(height + line[0] + line[2]).toBeGreaterThanOrEqual(44);
    const small = px(rule('.m-btn.xs', '', phone)['min-height']);
    const mv = grow(rule('.ch-card.is-phone .ch-mv::after').inset);
    expect(small + mv[0] + mv[2]).toBeGreaterThanOrEqual(44);
    expect(px(rule('.ch-card.is-phone .ch-mv').width) + mv[1] + mv[3]).toBeGreaterThanOrEqual(44);
    // Multiview's area stops halfway to Watch.
    expect(mv[1]).toBeLessThanOrEqual(px(rule('.ch-acts').gap) / 2);
    const watch = grow(rule('.m-btn.xs::after', '', phone).inset);
    expect(small + watch[0] + watch[2]).toBeGreaterThanOrEqual(44);
    // The pin keeps the phone's 48 px button; only its plate is small.
    expect(rule('.ch-card.is-phone .ch-pin').width).toBeUndefined();
    for (const r of rules(css)) expect(`${r.selector}: ${r.body}`).not.toMatch(/clip-path: (?!none)/);
  });
});

describe('channel cards: hover, focus, reduced motion (ez-030, ez-034)', () => {
  it('hover effects only where there is a pointer that hovers', () => {
    const hovers = rules(css).filter((r) => r.selector.includes(':hover'));
    expect(hovers.length).toBeGreaterThan(5);
    for (const r of hovers) {
      if (r.around === GATE) continue;
      // Outside the gate `:hover` may only switch motion off.
      expect(tidy(r.body)).toBe('transform: none !important;');
    }
  });

  it('each of the card’s own buttons answers the pointer', () => {
    const gated = rules(css)
      .filter((r) => r.around === GATE)
      .map((r) => r.selector)
      .join('\n');
    for (const part of ['.ch-card:hover', '.fbtn, .m-btn, .m-ib', '.ch-mv', '.ch-pin', '.ch-game:hover'])
      expect(gated).toContain(part);
    expect(rule('.ch-card:hover', GATE)['border-color']).toBe('var(--amber-line)');
  });

  it('reduced motion drops the lift and the scale and keeps the focus frame', () => {
    const card = '.ch-card:hover, .ch-card button:is(:hover, :active)';
    expect(rule(card, '@media (prefers-reduced-motion: reduce)').transform).toBe('none !important');
    expect(rule('.rm .ch-card:hover, .rm .ch-card button:is(:hover, :active)').transform).toBe(
      'none !important',
    );
    expect(rule(FOCUS).transform).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------
// Contrast
// ---------------------------------------------------------------------------------------------
type Rgb = [number, number, number];
const token = (name: string) => tokens.match(new RegExp(`${name}: ([^;]+);`))?.[1] ?? '';
const hex = (v: string): Rgb => [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)) as Rgb;
const lum = (c: Rgb) => {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
const over = (top: Rgb, alpha: number, under: Rgb) =>
  top.map((v, i) => v * alpha + under[i]! * (1 - alpha)) as Rgb;
function hsl(h: number, s: number, l: number): Rgb {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}

describe('channel cards: contrast', () => {
  it.each([
    ['--chn-live-ink', '--chn-live', 6.5],
    ['--chn-finding-ink', '--chn-finding', 9],
    ['--chn-ink', '--chn-glass', 16],
    ['--chn-family', '--chn-glass', 8.5],
    ['--chn-quiet', '--chn-glass', 7.8],
    ['--chn-now', '--chn-glass', 9],
    ['--chn-next', '--chn-glass', 12],
    ['--chn-idle-ink', '--chn-glass', 12],
  ])('%s on %s is at least %d:1', (fg, bg, min) => {
    expect(contrast(hex(token(fg)), hex(token(bg)))).toBeGreaterThanOrEqual(min);
  });

  it('every hue a name can give keeps the text over it readable, hovered too', () => {
    const throwPx = px(rule('.ch-card')['--ch-throw']);
    const glow = px(rule('.ch-card:hover', GATE)['--ch-glow']);
    const spill = px(rule('.ch-card:hover', GATE)['--ch-spill']);
    /** The light's strength this many px below the card's top, straight under its middle. */
    const at = (y: number) => {
      const t = (y + 0.15 * 224) / throwPx;
      return t < 0.55 ? glow + ((spill - glow) * t) / 0.55 : Math.max(0, (spill * (1 - t)) / 0.45);
    };
    const LINES: [token: string, y: number][] = [
      ['--chn-ink', 46],
      ['--chn-family', 80],
      ['--chn-now', 117],
      ['--chn-ink', 117],
      ['--chn-quiet', 117],
    ];
    for (let hue = 0; hue < 360; hue += 5)
      for (const [name, y] of LINES) {
        const glass = over(hsl(hue, 0.62, 0.4), at(y), hex(token('--chn-glass')));
        const ratio = contrast(hex(token(name)), glass);
        expect(ratio, `${name} at ${y}px, hue ${hue}`).toBeGreaterThanOrEqual(4.5);
      }
  });
});
