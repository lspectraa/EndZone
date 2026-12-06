import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'app.css'), 'utf8');

/** filter declarations inside rules whose selector mentions `.lg`. */
function lgFilters(source: string): string[] {
  const out: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    if (!/\.lg\b/.test(m[1] ?? '')) continue;
    for (const f of (m[2] ?? '').match(/filter\s*:[^;]+/g) ?? []) out.push(f);
  }
  return out;
}

describe('logo contrast CSS', () => {
  it('logo CSS has no paper ring or hard offset shadow', () => {
    const filters = lgFilters(css);
    expect(filters.length).toBeGreaterThan(0);
    for (const f of filters) {
      expect(f).not.toContain('var(--paper)');
      expect(f).not.toContain('2.5px');
      expect(f).not.toContain('6px 8px 0');
    }
  });
});
