import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DESK_ART } from '../lib/thumb/sizes';

// jsdom loads no stylesheets, so the rules behind a clip's picture (ez-036) are read from the CSS.
const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(join(here, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const clips = read('clips.css');
const news = read('news.css');
const phone = read('mobile.css');

/** Declarations of every rule whose selector is exactly `selector`, merged. */
function rule(css: string, selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if ((m[1] ?? '').trim() !== selector) continue;
    for (const decl of (m[2] ?? '').split(';')) {
      const i = decl.indexOf(':');
      if (i > 0) out[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
    }
  }
  return out;
}

/** YouTube's file, and the bar above and below a 16:9 video in it. */
const FILE = { w: 480, h: 360, bar: 45 };

describe('a clip’s picture', () => {
  it('fills a 16:9 frame on the desktop and on the phone', () => {
    // On the desktop, and in the phone's list, the frame is as tall as the art in it.
    expect(rule(news, '.nthumb')['aspect-ratio']).toBe('16 / 9');
    expect(rule(clips, '.clip-art')).toMatchObject({
      position: 'relative',
      overflow: 'hidden',
      width: '100%',
      'aspect-ratio': '16 / 9',
    });
    expect(rule(clips, '.clip-art').height).toBeUndefined();
    expect(rule(clips, '.clip-art .nthumb')).toMatchObject({ width: '100%', height: '100%' });
    expect(rule(phone, '.m-clipcard .clip-art')).toMatchObject({ 'aspect-ratio': '16 / 9' });
    expect(rule(phone, '.m-clipcard .clip-art').height).toBeUndefined();
    expect(rule(clips, '.clip-pic')).toMatchObject({ position: 'absolute', 'object-fit': 'cover' });
  });

  it('crops all of the black bars off, at every size a card has', () => {
    const { top, left, width, height } = rule(clips, '.clip-pic');
    expect([top, left, width, height]).toEqual(['-1px', '-1px', 'calc(100% + 2px)', 'calc(100% + 2px)']);
    for (const w of [DESK_ART.w, 174, 160, 138]) {
      const frame = { w, h: (w * 9) / 16 };
      // `cover` on the frame and 1px around it.
      const scale = Math.max((frame.w + 2) / FILE.w, (frame.h + 2) / FILE.h);
      const cut = (FILE.h * scale - frame.h) / 2 / scale;
      expect(cut).toBeGreaterThan(FILE.bar + 0.5);
      // And hardly any of the video.
      expect(cut).toBeLessThan(FILE.bar + 4);
    }
  });

  it('takes the art’s place without moving anything', () => {
    expect(rule(clips, '.clip-pic').opacity).toBe('0');
    expect(rule(clips, ".clip-art[data-pic='on'] .clip-pic")).toEqual({ opacity: '1' });
    // Hidden, not removed: the art still gives the frame its height.
    expect(rule(clips, ".clip-art[data-pic='on'] .nthumb")).toEqual({ visibility: 'hidden' });
    expect(rule(clips, ".clip-art[data-pic='on'] .nsport")).toEqual({ visibility: 'visible' });
    expect(Number(rule(clips, '.clip-go')['z-index'])).toBeGreaterThan(
      Number(rule(clips, '.clip-pic')['z-index']),
    );
  });
});
