import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyCards, CARDS } from '../lib/cards';

// The locked values of the cards (ez-041, Hybrid CB), as the page works them out from the real sheet.
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'cards.css'), 'utf8');

const PLATES = {
  '--ez-plate-bg': '#12161f',
  '--ez-plate-slash-primary': '#ffb547',
  '--ez-plate-slash-secondary': '#7c93b2',
  '--ez-plate-clip': 'polygon(0 0, 100% 0, calc(100% - 8px) 100%, 0 100%)',
  '--ez-plate-clip-action': 'polygon(6px 0, 100% 0, 100% 100%, 0 100%)',
};
const EDGES = {
  '--ez-card-border': 'rgba(255, 255, 255, 0.23)',
  '--ez-card-border-inner': 'rgba(255, 255, 255, 0.12)',
  '--ez-card-key-primary': '#ffb547',
  '--ez-card-key-secondary': '#7c93b2',
  '--ez-card-shadow': '0 8px 24px rgba(0, 0, 0, 0.54), inset 0 1px 0 rgba(255, 255, 255, 0.15)',
};
const FROSTED = {
  '--ez-card-bg': 'rgba(11, 15, 22, 0.68)',
  '--ez-card-well': 'rgba(17, 22, 31, 0.68)',
  '--ez-card-blur': 'blur(14px) saturate(125%)',
  '--ez-panel-bg': 'rgba(9, 12, 18, 0.68)',
  '--ez-panel-blur': 'blur(18px) saturate(130%)',
  '--ez-card-lift': 'rgba(20, 26, 36, 0.68)',
};
const SOLID = {
  '--ez-card-bg': 'rgba(13, 16, 22, 0.92)',
  '--ez-card-well': 'rgba(17, 22, 31, 0.94)',
  '--ez-card-blur': 'none',
  '--ez-panel-bg': 'rgba(13, 16, 22, 0.94)',
  '--ez-panel-blur': 'none',
  '--ez-card-lift': 'rgba(18, 22, 31, 0.98)',
};
const PANEL_EDGES = {
  '--ez-panel-border': 'rgba(255, 255, 255, 0.2)',
  '--ez-panel-shadow': '0 12px 32px rgba(0, 0, 0, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.12)',
};

const root = document.documentElement;
const names = Object.keys({ ...PLATES, ...EDGES, ...PANEL_EDGES, ...FROSTED });
const read = () => {
  const now = getComputedStyle(root);
  return Object.fromEntries(names.map((n) => [n, now.getPropertyValue(n).trim()]));
};

let sheet: HTMLStyleElement;
beforeEach(() => {
  sheet = document.createElement('style');
  sheet.textContent = css;
  document.head.append(sheet);
  root.dataset.theme = 'floodlight';
  applyCards();
});
afterEach(() => {
  sheet.remove();
  root.classList.remove('reduced-transparency');
  for (const name of ['theme', 'cards', 'batterySaver']) delete root.dataset[name];
});

describe('the card tokens (ez-041)', () => {
  it('are the locked values once the cards are on', () => {
    expect(root).toHaveAttribute('data-cards', CARDS);
    expect(read()).toEqual({ ...PLATES, ...EDGES, ...PANEL_EDGES, ...FROSTED });
    const alpha = (value: string) => Number((value.match(/[\d.]+/g) ?? []).at(-1));
    expect(alpha(FROSTED['--ez-panel-bg'])).toBe(alpha(FROSTED['--ez-card-bg']));
    expect(alpha(FROSTED['--ez-card-lift'])).toBe(alpha(FROSTED['--ez-panel-bg']));
  });

  it('are not there without the attribute', () => {
    delete root.dataset.cards;
    expect(new Set(Object.values(read()))).toEqual(new Set(['']));
  });

  it('have the locked amber and gold of a starred team and a championship (ez-053)', () => {
    const now = getComputedStyle(root);
    const locked = {
      '--ez-fav': '#ffb547',
      '--ez-fav-shadow': '0 0 18px rgba(255, 181, 71, 0.28), 0 10px 24px rgba(0, 0, 0, 0.52)',
      '--ez-fav-mark': '0 0 14px rgba(255, 181, 71, 0.45), 0 4px 14px rgba(0, 0, 0, 0.55)',
      '--ez-champ-bg': 'linear-gradient(135deg, #f7df99 0%, #c99136 55%, #f5d37d 100%)',
      '--ez-champ-ink': '#12100b',
      '--ez-champ-clip': 'polygon(6px 0, 100% 0, 100% 100%, 0 100%)',
    };
    for (const [name, value] of Object.entries(locked))
      expect(now.getPropertyValue(name).trim(), name).toBe(value);
  });

  it('are 92% solid with no blur in battery saver, and the plates and edges stay', () => {
    root.dataset.batterySaver = 'true';
    expect(read()).toEqual({ ...PLATES, ...EDGES, ...PANEL_EDGES, ...SOLID });
    delete root.dataset.batterySaver;
    expect(read()).toMatchObject(FROSTED);
  });

  it('are the same with reduced transparency switched on', () => {
    root.classList.add('reduced-transparency');
    expect(read()).toEqual({ ...PLATES, ...EDGES, ...PANEL_EDGES, ...SOLID });
  });

  it('are the same when the system asks for reduced transparency', () => {
    // jsdom answers no media query, so this one is read from the sheet: it comes after the default.
    const rules = [...sheet.sheet!.cssRules];
    const at = rules.findIndex(
      (r) => r instanceof CSSMediaRule && r.media.mediaText === '(prefers-reduced-transparency: reduce)',
    );
    const inner = (rules[at] as CSSMediaRule).cssRules[0] as CSSStyleRule;
    const base = rules.findIndex((r) => r instanceof CSSStyleRule && r.selectorText === inner.selectorText);
    expect(base).toBeGreaterThanOrEqual(0);
    expect(at).toBeGreaterThan(base);
    for (const [name, value] of Object.entries(SOLID)) {
      expect(inner.style.getPropertyValue(name).trim(), name).toBe(value);
    }
  });
});

// The SPEC's worst case: the background at its brightest, a gold band under a chalk line.
describe('the contrast on them', () => {
  type Rgb = [number, number, number];
  const BRIGHTEST: Rgb = [111, 95, 71];
  const parse = (value: string): { rgb: Rgb; a: number } => {
    const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
    if (hex) return { rgb: hex.slice(1).map((n) => Number.parseInt(n, 16)) as Rgb, a: 1 };
    const [r = 0, g = 0, b = 0, a = 1] = (value.match(/[\d.]+/g) ?? []).map(Number);
    return { rgb: [r, g, b], a };
  };
  const over = (value: string): Rgb => {
    const { rgb, a } = parse(value);
    return rgb.map((c, i) => c * a + BRIGHTEST[i]! * (1 - a)) as Rgb;
  };
  const lum = (rgb: Rgb) => {
    const [r, g, b] = rgb.map((c) => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (ink: string, under: Rgb) => {
    const [hi, lo] = [lum(parse(ink).rgb), lum(under)].sort((a, b) => b - a) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  };
  const tokens = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'tokens.css'), 'utf8');
  const ink = (name: string) => {
    const last = [...tokens.matchAll(new RegExp(`${name}:\\s*(#[0-9a-f]{6});`, 'gi'))].at(-1);
    return last?.[1] ?? '';
  };

  it('is AA or better for every ink, on a slab, on the fallback and on a plate', () => {
    for (const saver of [false, true]) {
      if (saver) root.dataset.batterySaver = 'true';
      const now = read();
      for (const surface of ['--ez-card-bg', '--ez-plate-bg', '--ez-panel-bg', '--ez-card-lift']) {
        for (const name of ['--ink', '--ink-2', '--mut', '--amber']) {
          expect(ink(name), name).not.toBe('');
          expect(
            contrast(ink(name), over(now[surface]!)),
            `${name} on ${surface}${saver ? ', battery saver' : ''}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
    // The gold tag, at the darkest and the lightest of its gradient.
    for (const gold of ['#c99136', '#f7df99'])
      expect(contrast('#12100b', parse(gold).rgb)).toBeGreaterThan(4.5);
    // Without a card the quiet ink fails, which is why there are cards.
    expect(contrast(ink('--mut'), BRIGHTEST)).toBeLessThan(4.5);
  });
});
