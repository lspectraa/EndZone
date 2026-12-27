import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// jsdom applies no stylesheets, so the commercial dim is read from the CSS (ez-051).
const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(join(here, name), 'utf8');
const desktop = read('multiview.css');
const phone = read('mobile.css');

/** Brightness in a `filter:` declaration, or null when the rule is missing. */
function brightness(css: string, selector: string): number | null {
  const block = css.split(selector)[1]?.split('}')[0] ?? '';
  const match = /brightness\(([0-9.]+)\)/.exec(block);
  return match ? Number(match[1]) : null;
}

describe('commercial-break tiles dim further than a live game (ez-051)', () => {
  it('dims the desktop picture and leaves a pinned commercial at full strength', () => {
    expect(desktop).toContain('.tile.is-break:not(.is-pinned) canvas');
    expect(desktop).toContain('.tile.is-break:not(.is-pinned) video');
    expect(desktop).toContain('.tile.is-break:not(.is-pinned) iframe');
    expect(brightness(desktop, '.tile.is-break:not(.is-pinned) canvas')).toBeLessThan(0.82);
    expect(brightness(desktop, '.tile.is-break:not(.is-pinned) canvas')).toBeGreaterThan(0.4);
  });

  it('dims the phone picture the same way, and not a pinned commercial', () => {
    expect(phone).toContain('.m-tile.is-break:not(.is-pinned) .m-surface');
    expect(phone).toContain('.m-tile.is-break:not(.is-pinned) .m-embed');
    expect(brightness(phone, '.m-tile.is-break:not(.is-pinned) .m-surface')).toBe(
      brightness(desktop, '.tile.is-break:not(.is-pinned) canvas'),
    );
  });
});
