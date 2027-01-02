import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// jsdom applies no stylesheets, so how a final's thumbnail looks (ez-092) is read from the CSS.
const here = dirname(fileURLToPath(import.meta.url));
const tidy = (s = '') => s.replace(/\s+/g, ' ').trim();
const rules = readdirSync(here)
  .filter((name) => name.endsWith('.css'))
  .flatMap((name) => {
    const css = readFileSync(join(here, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
      selector: tidy(m[1]),
      body: tidy(m[2]),
    }));
  });
const about = (part: string) => rules.filter((r) => r.selector.includes(part));

describe('the thumbnail of a finished game (ez-092)', () => {
  it('is grey in the picture behind the marks, and only there', () => {
    const [grey, ...others] = about('.thumb.is-final');
    expect(others).toEqual([]);
    expect(grey!.selector.split(', ')).toEqual(['.thumb.is-final > .tsvg', '.mvt.over .pitch']);
    expect(grey!.body).toMatch(/^filter: grayscale\(1\) brightness\(0\.\d+\);$/);
  });

  it('is not switched off by a skin, which takes the filter off the box', () => {
    const off = rules.filter((r) => /\.thumb-art$/.test(r.selector) && /filter: none/.test(r.body));
    expect(off.length).toBeGreaterThan(0);
    for (const { selector, body } of about('.tsvg'))
      // `.nthumb` is a news story's picture, never a game's.
      if (!/\.is-final|\.nthumb/.test(selector)) expect(body, selector).not.toMatch(/filter/);
  });

  it('leaves a game that was called off, and one to come, as they were', () => {
    const filter = (selector: string) => rules.find((r) => r.selector === selector)?.body;
    expect(filter('.thumb.is-postponed')).toBe('filter: grayscale(0.85) brightness(0.62);');
    expect(filter('.thumb.is-upcoming')).toBe('filter: saturate(0.8) brightness(0.86);');
    expect(rules.some((r) => /^\.thumb\.is-live/.test(r.selector))).toBe(false);
  });

  it('has the pill of an MMA card in dark ink on paper, larger than the other pills', () => {
    const pill = about('.mq-pill.is-over').find((r) => r.selector.includes('.m-htag.is-over'))!;
    expect(pill.body).toContain('background: var(--paper); color: var(--on-paper);');
    for (const { body } of about('.mq-pill.is-over'))
      expect(Number(/font-size: (\d+)px/.exec(body)![1])).toBeGreaterThanOrEqual(10);
  });
});
