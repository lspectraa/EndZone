import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inTauri, loadBridge } from './bridge';

const SRC = __dirname;

/** Every source file the page has to load before `entry` runs: static imports, not `import()` and types. */
function loadedWith(entry: string): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string) => {
    const name = relative(SRC, file);
    if (seen.has(name)) return;
    seen.add(name);
    const code = readFileSync(file, 'utf8');
    for (const [, from] of code.matchAll(
      /^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?'(\.[^']+)';/gm,
    )) {
      const path = join(dirname(file), from!);
      const found = [path, `${path}.ts`, `${path}.tsx`, join(path, 'index.ts')].find(
        (p) => /\.tsx?$/.test(p) && existsSync(p),
      );
      if (found) visit(found);
    }
  };
  visit(join(SRC, entry));
  return seen;
}

describe('what the page loads at start (ez-039)', () => {
  const [first, desktop, phone] = ['main.tsx', 'mount.tsx', 'mobile/mount.tsx'].map(loadedWith);

  it('follows the imports', () => {
    expect(first).toContain('bridge/tauri.ts');
    expect(desktop).toContain('App.tsx');
    expect(desktop).toContain('components/Home.tsx');
    expect(phone).toContain('mobile/screens/LiveBoard.tsx');
  });

  it('is one UI: neither has the other, and the first file has none', () => {
    expect([...first!].filter((f) => f.startsWith('components/') || f === 'App.tsx')).toEqual([]);
    expect(first).not.toContain('mobile/MobileApp.tsx');
    expect(desktop).not.toContain('mobile/MobileApp.tsx');
    expect(phone).not.toContain('App.tsx');
    expect(phone).not.toContain('components/Home.tsx');
  });

  it("leaves the browser preview's bridge and demo games out", () => {
    for (const files of [first!, desktop!, phone!])
      expect([...files].filter((f) => /^bridge\/(browser|demo)/.test(f))).toEqual([]);
  });
});

describe('loadBridge', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("takes the shell's commands in the app and the preview's in a browser", async () => {
    expect(inTauri()).toBe(false);
    expect((await loadBridge()).constructor.name).toBe('BrowserBridge');
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    expect(inTauri()).toBe(true);
    expect((await loadBridge()).constructor.name).toBe('TauriBridge');
  });
});
