import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// What a node added to the page costs (ez-039). A browser that sees `x:has(y) z` has to look at the
// z's again whenever a node that may be a `y` comes or goes. With `*` on either side that is any node
// for one, and every node on the page for the other.
const here = dirname(fileURLToPath(import.meta.url));
const sheets = [here, join(here, '../theme')].flatMap((dir) =>
  readdirSync(dir)
    .filter((name) => name.endsWith('.css'))
    .map((name) => [name, readFileSync(join(dir, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')] as const),
);

/** The text inside `:has(…)`, and what follows it without what is in brackets there. */
function hasRules(css: string): { inside: string; after: string }[] {
  return [...css.matchAll(/([^{}]+)\{/g)].flatMap(([, list = '']) =>
    [...list.matchAll(/:has\(((?:[^()]|\([^()]*\))*)\)((?:[^(),]|\((?:[^()]|\([^()]*\))*\))*)/g)].map(
      ([, inside = '', after = '']) => ({
        inside: inside.trim(),
        after: after.replace(/\((?:[^()]|\([^()]*\))*\)/g, '').trim(),
      }),
    ),
  );
}

describe('rules with :has()', () => {
  it.each(sheets)('%s: none ends in every element, and none waits for any element', (_name, css) => {
    for (const { inside, after } of hasRules(css)) {
      expect(after).not.toMatch(/(^|[\s>+~])\*$/);
      expect(inside).not.toMatch(/^[>+~]?\s*(\*|:nth-|:first-child|:last-child|:only-child|:not\()/);
    }
  });

  it('the third card of a sideways row shows', () => {
    const phone = sheets.find(([name, css]) => name === 'mobile.css' && css.includes('.m-gcards'))?.[1] ?? '';
    const [, list = ''] = /([^{}]*:nth-last-child\(n \+ 3\)[^{}]*)\{\s*width: 152px;/.exec(phone) ?? [];
    const row = (cards: number) => {
      const ul = document.createElement('ul');
      ul.className = 'm-gcards m-row';
      ul.innerHTML = '<li></li>'.repeat(cards);
      document.body.replaceChildren(ul);
      return document.querySelectorAll(list).length;
    };
    expect([0, 1, 2, 3, 4, 9].map(row)).toEqual([0, 0, 0, 3, 4, 9]);
  });
});
