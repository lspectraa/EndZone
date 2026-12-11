import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'tokens.css'), 'utf8');

function lin(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function lum(hex: string): number {
  const n = hex.slice(1);
  const r = Number.parseInt(n.slice(0, 2), 16);
  const g = Number.parseInt(n.slice(2, 4), 16);
  const b = Number.parseInt(n.slice(4, 6), 16);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: string, b: string): number {
  const l1 = lum(a);
  const l2 = lum(b);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

function decls(body: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of body.matchAll(/(--news-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})/g)) {
    map.set(m[1] ?? '', (m[2] ?? '').toLowerCase());
  }
  return map;
}

/** Text pairs need 4.5:1. The countdown bar is a UI part and needs 3:1. */
const PAIRS: [fg: string, bg: string, min: number][] = [
  ['--news-meta', '--news-surface', 4.5],
  ['--news-chip-ink', '--news-chip', 4.5],
  ['--news-nosound-ink', '--news-nosound', 4.5],
  ['--news-countdown', '--news-final', 4.5],
  ['--news-countdown-bar', '--news-final', 3],
];

describe('newsContrast', () => {
  it('news tokens meet AA in every theme', () => {
    const parts = css.split("[data-theme='floodlight']");
    expect(parts).toHaveLength(2);
    const themes = [
      ['control-room', decls(parts[0] ?? '')],
      ['floodlight', decls(parts[1] ?? '')],
    ] as const;
    for (const [name, tokens] of themes) {
      for (const [fg, bg, min] of PAIRS) {
        const fgHex = tokens.get(fg);
        const bgHex = tokens.get(bg);
        expect(fgHex, `${name} ${fg}`).toBeTruthy();
        expect(bgHex, `${name} ${bg}`).toBeTruthy();
        expect(contrast(fgHex ?? '#000000', bgHex ?? '#ffffff'), `${name} ${fg} on ${bg}`).toBeGreaterThanOrEqual(min);
      }
    }
  });
});
