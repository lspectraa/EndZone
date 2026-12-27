import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assetUrl, MOTIFS, WATERMARKS } from './assets';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../assets/thumbs');
const svg = (name: string) => readFileSync(join(dir, `${name}.svg`), 'utf8');
/** The art ez-053 added. */
const added = readdirSync(dir)
  .map((f) => f.replace('.svg', ''))
  .filter((n) => /^(football|basketball|baseball|hockey|soccer)-motif-0[567]-|^mma-|^champ-/.test(n));

describe('the thumbnail kit', () => {
  it('has seven motifs for each main sport and MMA’s own three, all of them on disk', () => {
    const counts = Object.fromEntries(Object.entries(MOTIFS).map(([sport, list]) => [sport, list.length]));
    expect(counts).toEqual({
      football: 7,
      basketball: 7,
      baseball: 7,
      hockey: 7,
      soccer: 7,
      softball: 4,
      mma: 3,
    });
    for (const name of [...Object.values(MOTIFS).flat(), ...Object.values(WATERMARKS)])
      expect(assetUrl(name), name).not.toBeNull();
  });

  it('has a championship trophy for every sport that has motifs', () => {
    expect(Object.keys(WATERMARKS).sort()).toEqual(Object.keys(MOTIFS).sort());
  });

  it('draws the new art in the 320×180 frame, as line art with no letters, blur or embedded picture', () => {
    expect(added).toHaveLength(24);
    for (const name of added) {
      expect(svg(name), name).toContain('viewBox="0 0 320 180"');
      expect(svg(name), name).not.toMatch(/<(text|image|filter|style|script|foreignObject)\b|href=|blur/i);
    }
  });
});
