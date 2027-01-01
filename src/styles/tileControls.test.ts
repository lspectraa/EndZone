import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// jsdom loads no stylesheets, so the rules behind a tile's controls (ez-082) are read from the CSS.
const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(join(here, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const css = read('multiview.css');
const pad = read('controller.css');

interface Rule {
  selectors: string[];
  /** The `@media` it is in, or ''. */
  media: string;
  body: string;
}

/** Every rule of a sheet with the `@media` around it. */
function rules(sheet: string): Rule[] {
  const out: Rule[] = [];
  const at: string[] = [];
  let text = '';
  for (const ch of sheet) {
    if (ch === '{') {
      at.push(text.trim());
      text = '';
    } else if (ch === '}') {
      const name = at.pop() ?? '';
      if (!name.startsWith('@')) {
        out.push({ selectors: name.split(/,\s*(?![^(]*\))/), media: at.join(' '), body: text });
      }
      text = '';
    } else if (ch === ';' && at.length === 0) text = '';
    else text += ch;
  }
  return out;
}
const sheet = rules(css);
const prop = (selector: string, name: string) =>
  sheet
    .filter((r) => r.selectors.includes(selector))
    .map((r) => new RegExp(`(?:^|;)\\s*${name}:\\s*([^;]+)`).exec(r.body)?.[1]?.trim())
    .filter(Boolean)
    .at(-1);

describe('when a tile’s controls show', () => {
  const reveals = sheet.filter((r) => /opacity: 1/.test(r.body) && r.selectors.some((s) => /\.tb$/.test(s)));

  it('starts hidden, and hidden means a click goes to the picture', () => {
    expect(prop('.tb', 'opacity')).toBe('0');
    expect(prop('.tb', 'pointer-events')).toBe('none');
    for (const r of reveals) expect(r.body).toMatch(/pointer-events: auto/);
  });

  it('is never because of the pointer or the focus being anywhere on the tile', () => {
    const all = reveals.flatMap((r) => r.selectors);
    expect(all).toEqual([
      '.tact.show .tb',
      '.tact:has(:focus-visible) .tb',
      'html.ez-pad .tact:focus-within .tb',
      '.tact:hover .tb',
    ]);
    expect(css).not.toMatch(/\.tile[^{},]*:(hover|focus-within)[^{},]*\.(tact|tb|hov)/);
  });

  it('follows a pointer only where there is a real one: a finger leaves its hover behind', () => {
    const hover = reveals.filter((r) => r.selectors.includes('.tact:hover .tb'));
    expect(hover.map((r) => r.media)).toEqual(['@media (hover: hover) and (pointer: fine)']);
  });

  it('moves and resizes nothing, so the pointer cannot lose a button it just reached', () => {
    for (const r of sheet) {
      // The plate (::before) is always slanted: that is its shape, not a movement.
      if (!r.selectors.some((s) => /\.tb(?![\w-])[^ ]*$/.test(s) && !s.includes('::'))) continue;
      expect(r.body).not.toMatch(/transform|margin/);
    }
    expect(prop('.tb', 'transition')).toBe('opacity 0.2s');
  });

  it('swaps the pinned mark and the buttons at the same moment', () => {
    const marks = sheet.filter(
      (r) => r.selectors.every((s) => / \.pinmk$/.test(s)) && /opacity: 0/.test(r.body),
    );
    const strip = (list: Rule[]) => list.flatMap((r) => r.selectors.map((s) => s.replace(/ \.\w+$/, '')));
    expect(strip(marks)).toEqual(strip(reveals));
  });
});

describe('where a tile’s controls are', () => {
  it('is the corner of the picture, also below a scorebug bar, and a small tile changes only the size (ez-083)', () => {
    expect(prop('.tact', 'top')).toBe('var(--pic-top, 0px)');
    expect(prop('.tact', 'right')).toBe('0');
    expect(prop('.tile.s-cmp .tact', 'top')).toBeUndefined();
    expect(prop('.tile.s-cmp .tact', 'right')).toBeUndefined();
  });

  it('has the pinned mark in the same corner, so it goes along', () => {
    expect(prop('.pinmk', 'position')).toBe('absolute');
    expect(prop('.pinmk', 'top')).toBe(prop('.tact', 'padding')?.split(' ')[0]);
    expect(prop('.tile.s-cmp .pinmk', 'top')).toBe(prop('.tile.s-cmp .tact', 'padding')?.split(' ')[0]);
  });
});

describe('the outline of a tile’s controls', () => {
  it('is not cut: the button clips nothing, and its slanted plate leans past its box', () => {
    for (const r of [...sheet, ...rules(pad)]) {
      if (r.selectors.some((s) => /\.(tb|tact)(?![\w-])[^ ]*$/.test(s))) {
        expect(r.body).not.toMatch(/overflow|clip-path/);
      }
    }
  });

  /** Every side of a `padding` in px: top, right, bottom, left. */
  const sides = (value = '') => value.split(' ').map((v) => parseFloat(v));
  // controller.css: the ring stands 3px off and is this thick at most.
  const RING = 3 + 4;
  /** How far the slant (12°) takes the top right corner past the box of a button this tall. */
  const lean = (height: number) => Math.tan((12 * Math.PI) / 180) * (height / 2 + RING);

  it.each([
    ['.tact', '.tb'],
    ['.tile.s-cmp .tact', '.tile.s-cmp .tb'],
  ])('has room for the whole focus ring inside the tile (%s)', (area, button) => {
    const [top = 0, right = 0, bottom = 0, left = 0] = sides(prop(area, 'padding'));
    const height = parseFloat(prop(button, 'height') ?? prop('.tb', 'height') ?? '');
    expect(height).toBeGreaterThan(20);
    expect(top).toBeGreaterThanOrEqual(RING);
    expect(bottom).toBeGreaterThanOrEqual(RING);
    expect(right).toBeGreaterThanOrEqual(RING + lean(height) - 0.5);
    expect(left).toBeGreaterThanOrEqual(RING + lean(height) - 0.5);
  });

  it('goes over the buttons beside it', () => {
    const ring = rules(pad).find((r) => r.selectors.some((s) => s.startsWith('.tb:is(')));
    expect(ring?.body).toMatch(/z-index: 1/);
  });
});
