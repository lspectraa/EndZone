import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, 'titlebar.css'), 'utf8');
const tokens = readFileSync(join(here, '..', 'theme', 'tokens.css'), 'utf8');

describe('title bar chrome', () => {
  it('locks the B · One bar sizes and colours', () => {
    expect(tokens).toContain('--titlebar-h: 53px;');
    expect(tokens).toContain('--titlebar-ctl: 46px;');
    expect(tokens).toContain('--titlebar-glyph: #d9d5cc;');
    expect(tokens).toContain('--titlebar-glyph-hot: #ffffff;');
    expect(tokens).toContain('--titlebar-glyph-inactive: #7d7d78;');
    expect(tokens).toContain('--titlebar-hover: rgba(255, 255, 255, 0.09);');
    expect(tokens).toContain('--titlebar-pressed: rgba(255, 255, 255, 0.16);');
    expect(tokens).toContain('--titlebar-close-hover: #c4362e;');
    expect(tokens).toContain('--titlebar-close-pressed: #9c2a24;');
    expect(tokens).toContain('--titlebar-divider: rgba(255, 255, 255, 0.16);');
    expect(tokens).toContain('--titlebar-focus: #fff1cc;');
    expect(tokens).toContain('--titlebar-mac-pad: 86px;');
    expect(css).toContain('width: var(--titlebar-ctl);');
    expect(css).toContain('height: var(--titlebar-h);');
    expect(css).toContain('width: 12px;');
    expect(css).toContain('height: 23px;');
    expect(css).toContain('margin-top: 15px;');
    expect(css).toContain('margin-right: 9px;');
    expect(css).toContain('top: 4px;');
    expect(css).toContain('bottom: 4px;');
    expect(css).toContain('left: 3px;');
    expect(css).toContain('right: 3px;');
    expect(css).toContain('border: 2px solid var(--titlebar-focus);');
    expect(css.toLowerCase()).not.toContain('#ff4d6d');
    expect(css).not.toContain('skew');
  });

  it('changes the bar only where Windows or macOS asked for it', () => {
    expect(css).toContain("html[data-titlebar='windows']");
    expect(css).toContain("html[data-titlebar='macos']");
    expect(css).not.toContain("html[data-titlebar='linux']");
    expect(css).toContain('padding-right: 0;');
    expect(css).toContain('padding-left: var(--titlebar-mac-pad);');
    expect(css).toContain(":is(.top, .set-titlebar)[data-focused='0']");
    const slash = readFileSync(join(here, 'slash.css'), 'utf8');
    expect(slash).toContain("[data-titlebar='macos'] header.top");
    expect(slash).toContain('padding-left: var(--titlebar-mac-pad);');
  });
});
