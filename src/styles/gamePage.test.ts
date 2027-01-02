import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// jsdom applies no stylesheets, so the game page's locked sizes, colours and focus ring (ez-032) are
// read from the CSS.
const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(join(here, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const css = read('matchup.css');
const tokens = read('../theme/tokens.css');
const tidy = (s: string) => s.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();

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
function rule(selector: string, around = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rules(css)) {
    if (r.selector !== selector || r.around !== around) continue;
    for (const decl of r.body.split(';')) {
      const i = decl.indexOf(':');
      if (i > 0) out[decl.slice(0, i).trim()] = tidy(decl.slice(i + 1));
    }
  }
  return out;
}
/** A Floodlight token's value, through any alias. */
function token(name: string): string {
  const block = tokens.slice(tokens.indexOf("[data-theme='floodlight']"));
  const v = tidy(new RegExp(`${name}:([^;]+);`).exec(block)?.[1] ?? '');
  const alias = /^var\((--[\w-]+)\)$/.exec(v)?.[1];
  return alias ? token(alias) : v;
}
const luminance = (hex: string) => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('the phone’s page over the whole app, from Catch me up or the bracket (ez-090)', () => {
  it('keeps its scene behind the header there too, not only on Live', () => {
    // Anything that asks for Live's own page (`.m-page`) leaves these two with a covered title.
    expect(rule('.game-page .bgd, .m-sheet.m-gsheet .bgd')).toEqual({
      position: 'absolute',
      'z-index': '-1',
    });
    expect(rule('.m-gsheet .m-sheet-body').isolation).toBe('isolate');
  });

  it('keeps the bracket’s chips where they are when it is held sideways (ez-091)', () => {
    // Live's own chips go after the page's name there, which put these under the whole bracket.
    const chips = rules(read('bracket.css')).find(
      (r) => r.selector === ".m-app[data-rail='1'] .m-bk .m-chiprail",
    );
    expect(chips?.body).toMatch(/order: 0;/);
  });

  it('has the room of the nav it covers', () => {
    expect(rule('.m-app > .m-gsheet .m-sheet-body')['padding-bottom']).toBe('var(--m-bot)');
    expect(rule(".m-app[data-rail='1'] > .m-gsheet .m-sheet-body")['padding-left']).toBe('var(--m-left)');
  });
});

describe('the desktop page: the frame (ez-032)', () => {
  it('fills the window, with 1320px of desk in the middle', () => {
    expect(rule('.game-page')).toMatchObject({ position: 'fixed', inset: '0', display: 'flex' });
    expect(rule('.gp-desk')).toMatchObject({
      'max-width': 'calc(1320px + 56px)',
      margin: '0 auto',
      padding: '12px 28px 14px',
      gap: '10px',
    });
    // The old drawer is gone.
    expect(css).not.toContain('live-sheet');
  });

  it('has the locked columns, 12px apart', () => {
    expect(rule('.gp-even, .gp-after, .gp-pair, .gp-split, .gp-rest')).toMatchObject({
      display: 'grid',
      gap: '12px',
    });
    expect(rule('.gp-even')['grid-template-columns']).toBe('1fr 1fr');
    expect(rule('.gp-after')['grid-template-columns']).toBe('1fr 1.1fr');
    expect(rule('.gp-pair')['grid-template-columns']).toBe('1.08fr 0.92fr');
    expect(rule('.gp-split')).toMatchObject({
      'grid-template-columns': '1.55fr 1fr',
      'align-items': 'start',
    });
  });

  it('keeps the line and the director on one line each at full width, and lets them wrap below it', () => {
    const lines = '.gp-pair .mu-top :is(h3, p), .gp-pair .mu-facts dd, .gp-pair .dscore-n';
    expect(rule(lines)['white-space']).toBe('nowrap');
    const small = '@media (max-width: 1375px)';
    expect(rule('.gp-pair .mu-facts dd, .gp-pair .dscore-n', small)['white-space']).toBe('normal');
    // No column can be pushed wider than its share there.
    for (const row of ['.gp-even', '.gp-after', '.gp-pair', '.gp-split'])
      expect(rule(row, small)['grid-template-columns']).toMatch(
        /^minmax\(0, [\d.]+fr\) minmax\(0, [\d.]+fr\)$/,
      );
  });

  it('draws the cards in the locked colours', () => {
    expect(rule('.mu-sec')).toMatchObject({
      background: 'var(--gp-panel)',
      border: '1px solid var(--gp-line)',
      'border-radius': '4px',
    });
    expect(token('--gp-panel')).toBe('#0e1015');
    expect(token('--gp-line')).toBe('rgba(255, 255, 255, 0.11)');
  });
});

describe('the focus ring (ez-032)', () => {
  const ringed = rules(css).filter((r) => r.body.includes('var(--gp-ring)'));

  it('is a 3px dark gap, a 4px amber ring and a glow', () => {
    expect(token('--gp-ring')).toBe(
      '0 0 0 3px #07080a, 0 0 0 7px #ffb547, 0 0 22px rgba(255, 181, 71, 0.38)',
    );
  });

  it('is on every control of both pages, for the keyboard and a controller', () => {
    const all = ringed.map((r) => r.selector).join('\n');
    for (const control of [
      '.gp-back',
      '.gp-x',
      '.gp-pin',
      '.mu-sec',
      '.m-gchip',
      "[role='tab']",
      '.gp-act .fbtn',
      '.m-sheet-head .m-ib',
      '.m-gsheet-do .m-watch',
    ])
      expect(all).toContain(control);
    for (const r of ringed) {
      expect(r.selector).toContain(':focus-visible');
      expect(r.selector).toContain('html.ez-pad :focus');
      expect(r.body).toContain('outline: none');
    }
  });

  it('follows the slant of the skewed buttons, and sits over its neighbours', () => {
    const skewed = ringed.find((r) => r.selector.includes('.fbtn'));
    expect(skewed?.selector).toMatch(/::before/);
    const plain = ringed.find((r) => r.selector.includes('.mu-sec'));
    expect(plain?.body).toMatch(/position: relative;\s*z-index: 4/);
  });

  it('has room beside the phone’s title: the ring stays inside the button’s own touch area', () => {
    const area = parseFloat(/--m-hit:\s*(\d+)px/.exec(read('../theme/mobile.css'))?.[1] ?? '');
    const inset = parseFloat(rule('.m-gsheet .m-sheet-head .m-ib::before').inset ?? '');
    expect(area - 2 * inset).toBe(30);
    expect(inset).toBeGreaterThanOrEqual(7);
  });
});

describe('contrast (ez-032)', () => {
  it.each([
    ['ink on a card', '--gp-ink', '--gp-panel'],
    ['quiet ink on a card', '--gp-mut', '--gp-panel'],
    ['amber on a card', '--amber', '--gp-panel'],
    ['Watch and the chosen tab', '--amber-ink', '--amber'],
    ['the live pill', '--gp-live-ink', '--gp-live'],
    ['the final pill', '--gp-ink', '--gp-final'],
    ['a loss', '--gp-loss-ink', '--gp-final'],
    ['a draw', '--amber', '--gp-draw'],
    ['"raises it"', '--gp-up-ink', '--gp-panel'],
    ['an injury that is out', '--gp-out-ink', '--gp-panel'],
    ['a doubtful one', '--gp-doubt-ink', '--gp-panel'],
    ['the toast', '--gp-toast-ink', '--gp-toast'],
    ['the toast’s button', '--gp-toast-act', '--gp-toast'],
  ])('%s is at least 4.5:1', (_, ink, on) => {
    expect(contrast(token(ink), token(on))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the phone page (ez-032)', () => {
  it('has three equal tabs, each big enough to touch', () => {
    expect(rule(".m-gtabs [role='tablist']")).toMatchObject({
      display: 'grid',
      'grid-auto-flow': 'column',
      'grid-auto-columns': 'minmax(0, 1fr)',
    });
    for (const sel of [".m-gtabs [role='tab']", '.m-gchip', '.m-gsheet .m-gsheet-do .m-watch'])
      expect(parseFloat(rule(sel)['min-height'] ?? '')).toBeGreaterThanOrEqual(44);
  });

  it('puts the toast 10px in and 8px over the tab bar, and leaves the last card room above it', () => {
    const lane = rule('.m-app:has(.m-gsheet) .m-lane:not([data-over])');
    expect(lane['padding-left']).toBe('calc(10px + var(--m-left))');
    expect(lane['padding-right']).toBe('calc(10px + var(--m-right))');
    // The lane sits on the tab bar, with 8px of its own under the toast.
    expect(read('mobile.css')).toMatch(/\.m-lane \{[^}]*padding: 8px /);
    expect(rule('.m-gsheet .m-sheet-scroll').padding).toBe('10px 12px calc(12px + var(--lane-s, 0px))');
  });
});
