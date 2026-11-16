import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveStatic } from '../../scripts/static-path.mjs';

describe('resolveStatic', () => {
  const root = resolve('/repo/dist');

  it('stays inside the root', () => {
    expect(resolveStatic(root, '/index.html')).toBe(resolve(root, 'index.html'));
  });

  it('rejects a sibling that only shares a prefix', () => {
    expect(resolveStatic(root, '/../dist-ssr/index.html')).toBeNull();
  });

  it('rejects a path that will not decode', () => {
    expect(resolveStatic(root, '/%E0%A4%A')).toBeNull();
  });
});
