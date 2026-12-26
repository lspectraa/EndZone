import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ufcCard } from '../test/fixtures';

// jsdom applies no stylesheets, so what an MMA card needs from them (ez-038) is read from the CSS.
const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(join(here, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const page = read('matchup.css');
const desk = read('multiview.css');
const phone = read('mobile.css');
const tokens = read('../theme/tokens.css');
const tidy = (s: string) => s.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();

/** Declarations of the innermost rules with exactly this selector and at-rule around them, merged. */
function rule(sheet: string, selector: string, around = ''): Record<string, string> {
  const out: Record<string, string> = {};
  let at = '';
  for (const m of sheet.matchAll(/([^{}]*)\{([^{}]*)\}|([^{}]*)\{|\}/g)) {
    if (m[1] === undefined) at = m[3] === undefined ? '' : tidy(m[3]);
    else if (tidy(m[1]) === selector && at === around)
      for (const decl of (m[2] ?? '').split(';')) {
        const i = decl.indexOf(':');
        if (i > 0) out[decl.slice(0, i).trim()] = tidy(decl.slice(i + 1));
      }
  }
  return out;
}

describe('the page of a card', () => {
  it('has the main card beside the prelims, and one under the other in a narrow window', () => {
    expect(rule(page, '.fc-page')['grid-template-columns']).toBe('minmax(0, 1fr) minmax(0, 1fr)');
    expect(rule(page, '.fc-page', '@media (max-width: 1000px)')['grid-template-columns']).toBe(
      'minmax(0, 1fr)',
    );
  });

  it('stacks the two fighters by the width of the list, not of the window', () => {
    // A column of the desktop page is narrower than a phone on its side.
    expect(rule(page, '.mu-sec.fc').container).toBe('bouts / inline-size');
    const narrow = '@container bouts (max-width: 560px)';
    expect(rule(page, '.fc-bout')['grid-template-columns']).toBe('minmax(0, 1fr) 150px minmax(0, 1fr)');
    expect(rule(page, '.fc-bout', narrow)['grid-template-columns']).toBe('minmax(0, 1fr)');
  });

  it('has stars to touch on the phone, and a ring on them for a controller', () => {
    expect(rule(page, '.m-gsheet .fc .hm-star')).toMatchObject({ width: '44px', height: '44px' });
    expect(tidy(page)).toMatch(/:is\([^)]*\.hm-star[^)]*\):is\(:focus-visible/);
  });
});

describe('the featured card', () => {
  it('never breaks a record at its hyphens', () => {
    expect(rule(page, '.billboard .bb-rec')['white-space']).toBe('nowrap');
  });
});

describe('the bug of a card', () => {
  const hex = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
  /** A Floodlight token as three channels. */
  const token = (name: string) => {
    const block = tokens.slice(tokens.indexOf("[data-theme='floodlight']"));
    const v = tidy(new RegExp(`${name}:([^;]+);`).exec(block)?.[1] ?? '');
    return hex(v.length === 4 ? v.replace(/[0-9a-f]/gi, '$&$&') : v);
  };
  const luminance = (rgb: number[]) => {
    const [r = 0, g = 0, b = 0] = rgb.map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: number[], b: number[]) => {
    const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  /** Every colour the slab behind a name has, from the shares of the card's grey over black. */
  const slab = (sheet: string, selector: string) => {
    const grey = hex(ufcCard('round').away.color);
    const plate = token('--black-plate');
    const shares = [
      ...rule(sheet, selector).background!.matchAll(/var\(--c\) (\d+)%, var\(--black-plate\)/g),
    ];
    expect(shares.length).toBeGreaterThan(0);
    return shares.map((m) => grey.map((v, i) => (v * Number(m[1]) + plate[i]! * (100 - Number(m[1]))) / 100));
  };

  it.each([
    ['desktop', desk, '.bug', '.ab'],
    ['phone', phone, '.m-bug', 'b'],
  ])('%s: both names are readable on its grey, and the one who lost still is', (_, sheet, bug, name) => {
    for (const back of slab(sheet, `${bug}[data-card] .tm`))
      expect(contrast([255, 255, 255], back)).toBeGreaterThan(4.5);
    expect(rule(sheet, `${bug}[data-card] .tm.trail ${name}`).color).toBe('var(--mut)');
    for (const back of slab(sheet, `${bug}[data-card] .tm.trail`))
      expect(contrast(token('--mut'), back)).toBeGreaterThan(4.5);
    // The winner's W is on the paper of the theme.
    expect(rule(sheet, `${bug} .won`)).toMatchObject({
      background: 'var(--paper)',
      color: 'var(--on-paper)',
    });
    expect(contrast(token('--paper'), token('--on-paper'))).toBeGreaterThan(4.5);
  });

  it('keeps the names on the smallest tile, where a team is its logo alone', () => {
    expect(rule(desk, '.tile.s-tiny .bug:not([data-card]) .tm .lg.has + .ab').display).toBe('none');
    expect(rule(desk, '.tile.s-tiny .bug[data-card] .tm .lg').display).toBe('none');
  });
});
