import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, 'floodlight.css'), 'utf8');
const topBar = readFileSync(join(here, '..', 'components', 'TopBar.tsx'), 'utf8');

describe('top bar nav', () => {
  it('styles the attribute TopBar sets on the current screen', () => {
    // TopBar marks Live / Multiview / News with aria-current="page"; the plate and the amber
    // underline must follow it, or no screen looks selected.
    expect(topBar).toContain("aria-current={p.screen === 'home' ? 'page' : undefined}");
    expect(css).toContain(".nav button[aria-current='page'] {");
    expect(css).toContain(".nav button[aria-current='page']::before {");
    expect(css).not.toContain(".nav button[aria-pressed='true']");
  });
});
