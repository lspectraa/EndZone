import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BAR_BAND } from '../lib/scorebar';

const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) =>
  readFileSync(join(here, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .trim();
const css = read('scorebar.css');
const multiview = read('multiview.css');
/** The declarations of the rule with just this selector. */
const rule = (sheet: string, selector: string) => {
  const at = `} ${sheet}`.indexOf(`} ${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return sheet.slice(at, sheet.indexOf('}', at));
};
const px = (block: string, name: string) => Number(new RegExp(`[ ;{]${name}: (\\d+)px`).exec(block)?.[1]);

describe('the scorebug’s bar (ez-083)', () => {
  it('fits in the least height it is given on each screen', () => {
    expect(px(rule(css, '.cbar'), 'height')).toBe(44);
    expect(px(rule(css, '.cbar:is(.phone, .dense)'), 'height')).toBe(30);
    expect(BAR_BAND.desktop).toBeGreaterThan(44);
    expect(BAR_BAND.phone).toBeGreaterThan(30);
  });

  it('moves with its tile: the same properties, times and curve', () => {
    const tile = rule(multiview, '.tile');
    const slot = rule(css, '.stage-bars .barslot');
    for (const side of ['left', 'top', 'width', 'height']) {
      expect(tile).toContain(`${side} 0.55s var(--snap)`);
      expect(slot).toContain(`${side} 0.55s var(--snap)`);
    }
    expect(rule(css, '.rm .stage-bars :is(.barslot, .cbar)')).toContain('transition: none');
  });

  it('lets presses through, and is under the controls', () => {
    expect(rule(css, '.stage-bars')).toContain('pointer-events: none');
    expect(rule(css, '.barslot')).toContain('pointer-events: none');
    const layer = (block: string) => Number(/z-index: (\d+)/.exec(block)?.[1]);
    expect(layer(rule(css, '.stage-bars'))).toBeLessThan(layer(rule(multiview, '.dock')));
    expect(layer(rule(css, '.stage-bars'))).toBeLessThan(layer(rule(multiview, '.strip')));
  });

  it('takes its colours from the theme', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});
