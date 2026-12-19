import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DESK_ART } from '../lib/thumb/sizes';

// jsdom loads no stylesheets, so the marquee rules the TV card relies on are read from the CSS.
const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(join(here, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const desk = read('floodlight.css');
const phone = read('mobile.css');

/** Declarations of every innermost rule whose selector list is exactly `selector`, merged. */
function rule(css: string, selector: string): Record<string, string> {
  const want = selector.replace(/\s+/g, ' ').trim();
  const out: Record<string, string> = {};
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = (m[1] ?? '').replace(/\s+/g, ' ').trim();
    if (sel !== want) continue;
    for (const decl of (m[2] ?? '').split(';')) {
      const i = decl.indexOf(':');
      if (i > 0) out[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
    }
  }
  return out;
}

const px = (v: string | undefined) => (v ?? '').split(/\s+/).map((p) => parseFloat(p));

/** CSS shorthand (1–4 values) to [top, right, bottom, left]. */
function sides(v: string | undefined): [number, number, number, number] {
  const [a = 0, b = a, c = a, d = b] = px(v);
  return [a, b, c, d];
}

describe('marquee card stylesheet', () => {
  it('does not render the hover controls until the card is hovered or holds focus', () => {
    const rest = rule(desk, '.mq-hover');
    // `display: none` takes Watch, select and ⋮ out of the tab order and the accessibility tree.
    // `opacity: 0` did not, and `visibility: hidden` loses to the select word's own `visible`.
    expect(rest.display).toBe('none');
    expect(rest.opacity).toBeUndefined();
    const shown = rule(desk, '.gc.marquee:hover .mq-hover, .gc.marquee:focus-within .mq-hover');
    expect(shown.display).toBe('flex');
  });

  it('pads the row so the focus ring, the lift and the controller scale are never clipped', () => {
    const ring = rule(
      desk,
      "[data-theme='floodlight'] .gc.marquee:focus-visible, html.ez-pad .gc.marquee:focus",
    );
    const halo = (px(ring['outline'])[0] ?? 0) + (px(ring['outline-offset'])[0] ?? 0);
    expect(halo).toBeGreaterThanOrEqual(7);
    const lift = rule(desk, '.gc.marquee:hover, .gc.marquee:focus-within').transform ?? '';
    const liftPx = Math.abs(parseFloat(lift.match(/translateY\((-?[\d.]+)px\)/)?.[1] ?? '0'));
    const scale = parseFloat(
      (rule(desk, 'html.ez-pad .gc.marquee:focus').transform ?? '').match(/scale\(([\d.]+)\)/)?.[1] ?? '1',
    );
    const grow = ((scale - 1) * DESK_ART.w) / 2;
    const row = rule(desk, '.home-row');
    expect(row['overflow-x']).toBe('auto');
    const [top, right, bottom, left] = sides(row.padding);
    expect(top).toBeGreaterThanOrEqual(halo + liftPx);
    expect(left).toBeGreaterThanOrEqual(halo + grow);
    expect(right).toBeGreaterThanOrEqual(halo + grow);
    expect(bottom).toBeGreaterThanOrEqual(halo + grow);
    // Snapping and scrollIntoView keep the same room at the row's ends.
    expect(parseFloat(row['scroll-padding-inline'] ?? '0')).toBe(left);
    // The negative side margins give the padding back: cards still start 4px in, as before.
    const [, mRight, , mLeft] = sides(row.margin);
    expect(left + mLeft).toBe(4);
    expect(right + mRight).toBe(4);
  });

  it('frees a dragged row from snapping', () => {
    expect(rule(desk, '.home-row.is-dragging, .m-row.is-dragging')['scroll-snap-type']).toBe('none');
  });

  it('gives the stars on a TV card a 24px target', () => {
    const star = rule(desk, '.gc.marquee .hm-star');
    expect(parseFloat(star.width ?? '0')).toBeGreaterThanOrEqual(24);
    expect(parseFloat(star.height ?? '0')).toBeGreaterThanOrEqual(24);
  });

  it('gives the art a size container so a team mark can scale with the banner', () => {
    // cqw / cqh on the mark are the banner box, not the window.
    expect(rule(desk, '.thumb-art')['container-type']).toBe('size');
  });

  it('stretches the billboard art over its whole box', () => {
    const frame = rule(desk, '.billboard .bb-art > .mq-frame');
    expect(frame.position).toBe('absolute');
    expect(frame.inset).toBe('0');
    expect(rule(desk, '.billboard .bb-art .thumb-art').height).toBe('100%');
  });

  it('keeps the paper pill dark-on-light on a final card and the picked card off paper ink', () => {
    // `.gc .hm-status.is-final` (muted ink) is older and narrower than this.
    const pill = rule(desk, '.mq-pill.is-final, .gc .mq-pill.hm-status.is-final');
    expect(pill.color).toMatch(/--on-paper\b/);
    expect(pill.background).toMatch(/--paper\b/);
    expect(rule(desk, '.gc.marquee.is-picked .sel').color).toBe('var(--mut)');
    expect(rule(desk, '.gc.marquee.is-final').opacity).toBe('1');
  });

  it('snaps a phone card to the gutter and colours the phone billboard from tokens', () => {
    expect(rule(phone, '.m-gcards.m-row')['scroll-padding-inline']).toBe('var(--m-pad)');
    for (const sel of ['.m-hero.billboard', '.m-hero.billboard .bb-score']) {
      for (const value of Object.values(rule(phone, sel))) expect(value).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    }
  });
});
