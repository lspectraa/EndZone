import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// jsdom applies no stylesheets, so the layout rules behind the phone fixes are read from the CSS.
const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(join(here, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const phone = read('mobile.css');
const news = read('news.css');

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

describe('phone stylesheet: nothing is on (ez-025)', () => {
  it('an empty wall takes no room, so the No games page starts at the top and can scroll', () => {
    // It used to collapse only while a list was followed; every other time the page began below
    // a full-height empty wall, off the screen, on a stage that does not scroll.
    expect(rule(phone, ".m-wall[data-view='single']").height).toBe('100%');
    expect(rule(phone, ".m-wall[data-view='single']:has(+ .nogames)").height).toBe('0');
    expect(rule(phone, ".m-stage:has(.m-wall[data-view='single'] + .nogames)")['overflow-y']).toBe('auto');
  });

  it('sideways, the page keeps clear of the control bar and the camera cut-out', () => {
    expect(rule(news, '.nogames.landscape')['padding-bottom']).toBe('var(--m-dock-h, 0px)');
    const pad = rule(news, '.nogames.landscape .nogames-c').padding ?? '';
    expect(pad).toContain('calc(var(--m-left, 0px) + var(--m-pad, 16px))');
  });
});
