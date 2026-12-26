import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// jsdom applies no stylesheets, so the locked numbers behind the background (ez-026) are read from the CSS.
const here = dirname(fileURLToPath(import.meta.url));
const read = (path: string) => readFileSync(join(here, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
const css = read('backdrop.css');
const app = read('app.css');
const tokens = read('../theme/tokens.css');

/** The declarations of the rule with exactly this selector list. */
function rule(sheet: string, selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (tidy(m[1] ?? '') !== selector) continue;
    for (const decl of (m[2] ?? '').split(';')) {
      const i = decl.indexOf(':');
      if (i > 0) out[decl.slice(0, i).trim()] = tidy(decl.slice(i + 1));
    }
  }
  return out;
}
const token = (name: string) => tidy(new RegExp(`${name}:([^;]+);`).exec(tokens)?.[1] ?? '');
const alpha = (rgba: string) => Number(/rgba\([^)]*,\s*([\d.]+)\)$/.exec(rgba)?.[1]);

describe('the dynamic background’s stylesheet', () => {
  it('is fixed behind the page and lets every press through', () => {
    expect(rule(css, '.bgd')).toMatchObject({
      position: 'fixed',
      inset: '0',
      'z-index': '0',
      'pointer-events': 'none',
    });
  });

  it('keeps the side panel in front of it', () => {
    expect(rule(css, '.bgd ~ .rail').position).toBe('relative');
  });

  it('cross-fades with opacity alone, 520 ms, and hides the layer that is off', () => {
    const bgd = rule(css, '.bgd');
    expect(bgd['--bgd-fade']).toBe('520ms');
    expect(bgd['--bgd-ease']).toBe('cubic-bezier(0.4, 0, 0.2, 1)');
    const lower = rule(css, '.bgd-layer');
    expect(lower.visibility).toBe('hidden');
    expect(lower.transition).toBe('visibility 0s linear var(--bgd-fade)');
    const upper = rule(css, '.bgd-layer + .bgd-layer');
    expect(upper.opacity).toBe('0');
    expect(upper.transition).toBe(
      'opacity var(--bgd-fade) var(--bgd-ease), visibility 0s linear var(--bgd-fade)',
    );
    // `inherit`, so a page that is hidden hides its background too.
    expect(rule(css, '.bgd-layer[data-on]')).toMatchObject({ opacity: '1', visibility: 'inherit' });
  });

  it('has nothing that runs by itself and nothing heavy', () => {
    expect(css).not.toMatch(/animation|@keyframes|\bfilter:|backdrop-filter|mix-blend|url\(/);
  });

  it('moves the planes with the page within the locked limits, and half as far on the phone', () => {
    const px = (v: string | undefined) => Number.parseFloat(v ?? '');
    const desk = rule(css, '.bgd');
    expect(desk).toMatchObject({ '--bgd-far-k': '-0.015', '--bgd-rig-k': '-0.04', '--bgd-rig-max': '-24px' });
    // Both planes come to rest at the same place on the page.
    expect(px(desk['--bgd-far-max']) / px(desk['--bgd-far-k'])).toBeCloseTo(600);
    expect(px(desk['--bgd-rig-max']) / px(desk['--bgd-rig-k'])).toBeCloseTo(600);
    const phone = rule(css, '.m-page .bgd, .m-stage .bgd');
    for (const name of ['--bgd-far-k', '--bgd-far-max', '--bgd-rig-k', '--bgd-rig-max']) {
      expect(px(phone[name])).toBeCloseTo(px(desk[name]) / 2, 5);
    }
    for (const plane of ['far', 'rig']) {
      expect(rule(css, `.bgd-${plane}`).transform).toBe(
        `translate3d(0, clamp(var(--bgd-${plane}-max), calc(var(--scroll, 0px) * var(--bgd-${plane}-k)), 0px), 0)`,
      );
    }
    expect(css).not.toMatch(/\.bgd-near[^{]*\{[^}]*transform/);
  });

  it('keeps the scroll position out of the drawings, which would be drawn again on every step', () => {
    expect(rule(css, '.bgd-plane > *')['--scroll']).toBe('0px');
  });

  it('has the locked strength for each slate state', () => {
    expect(rule(css, '.bgd-layer')).toMatchObject({ '--cone': '0.15', '--lit': '0.85', '--field': '0.15' });
    expect(rule(css, ".bgd-layer[data-state='pregame']")).toMatchObject({
      '--cone': '0.1',
      '--field': '0.08',
    });
    expect(rule(css, ".bgd-layer[data-state='quiet']")).toMatchObject({
      '--cone': '0.03',
      '--lit': '0.25',
      '--field': '0.03',
      '--edge-away': 'var(--bgd-edge-quiet)',
      '--edge-home': 'var(--bgd-edge-quiet)',
    });
    for (const sport of ['hockey', 'soccer', 'baseball']) {
      expect(rule(css, `.bgd-layer[data-sport='${sport}']`)['--field']).toBe('0.1875');
    }
    // An arena's beams from the right are half as strong again, whatever the state's strength is.
    expect(rule(css, '.bgd-layer')['--cone-right']).toBe('var(--cone)');
    expect(rule(css, ".bgd-layer[data-sport='hoops']")['--cone-right']).toBe('calc(var(--cone) * 1.5)');
    expect(css.match(/--cone-right:/g)).toHaveLength(2);
    // The light from the top left: 80% before a game, 35% on a quiet night. A rink's is cool.
    expect(alpha(token('--bgd-warm'))).toBe(0.17);
    expect(alpha(token('--bgd-warm-pregame'))).toBeCloseTo(0.17 * 0.8, 5);
    expect(alpha(token('--bgd-warm-quiet'))).toBeCloseTo(0.17 * 0.35, 5);
    expect(token('--bgd-ice-warm')).toBe('rgba(190, 220, 255, 0.13)');
    expect(alpha(token('--bgd-ice-warm-quiet'))).toBeCloseTo(0.13 * 0.35, 5);
    expect(rule(css, ".bgd-layer[data-sport='hockey'][data-state='quiet']")['--warm']).toBe(
      'var(--bgd-ice-warm-quiet)',
    );
    // A quiet or pregame slate of any sport is dimmer than its live one: those rules come later.
    expect(css.indexOf("[data-state='pregame'] {")).toBeGreaterThan(css.indexOf("[data-sport='baseball'] {"));
    expect(css.indexOf("[data-state='quiet'] {")).toBeGreaterThan(css.indexOf("[data-state='pregame'] {"));
  });

  it('falls back to neutral amber at the edges, under the 22% cap', () => {
    expect(rule(css, '.bgd-layer')).toMatchObject({
      '--edge-away': 'var(--bgd-edge-away)',
      '--edge-home': 'var(--bgd-edge-home)',
    });
    for (const edge of ['--bgd-edge-away', '--bgd-edge-home']) expect(alpha(token(edge))).toBe(0.13);
    expect(alpha(token('--bgd-edge-quiet'))).toBe(0.05);
  });

  it('takes every colour from a token', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    for (const [, name] of css.matchAll(/var\((--bgd-[a-z0-9-]+)/g)) {
      expect(token(name ?? '') || rule(css, '.bgd')[name ?? ''], name).toBeTruthy();
    }
  });

  it('stands still under reduced motion, from the system or from the preview switch', () => {
    const media = app.slice(app.indexOf('@media (prefers-reduced-motion: reduce)'));
    // Two classes: the upper layer's own rule has two, and app.css comes after it.
    expect(rule(media, '.bgd .bgd-layer').transition).toBe('none');
    expect(rule(app, '.rm .bgd-layer').transition).toBe('none');
    expect(rule(media, '.bgd-far, .bgd-rig').transform).toBe('none');
    expect(rule(app, '.rm .bgd-far, .rm .bgd-rig').transform).toBe('none');
    const main = read('../main.tsx');
    expect(main.indexOf('./styles/backdrop.css')).toBeGreaterThan(-1);
    expect(main.indexOf('./styles/backdrop.css')).toBeLessThan(main.indexOf('./styles/app.css'));
  });
});
