import { describe, expect, it } from 'vitest';
import { game, ufcCard } from '../../test/fixtures';
import type { Sport } from '../../types';
import { MOTIFS } from './assets';
import { lookAt } from './looks';
import { isTagged, paintGame, paintThumb, thumbSportOf } from './paint';
import { BOARD_ART, DESK_ART, PHONE_ART, PHONE_BOARD } from './sizes';

const star = (id: string, sport: string) => ({ id, sport, name: id, abbr: id });

describe('a game’s art', () => {
  it('is a final’s only for a final (ez-092)', () => {
    const states = (['scheduled', 'in_progress', 'halftime', 'delayed', 'final', 'postponed'] as const).map(
      (status) => paintGame(game('g1', { status }), DESK_ART).state,
    );
    expect(states).toEqual(['upcoming', 'live', 'live', 'live', 'final', 'postponed']);
  });

  it('has a motif of its own sport, MMA included', () => {
    const sports: [Sport, string][] = [
      ['pro_football', 'football'],
      ['college_football', 'football'],
      ['basketball', 'basketball'],
      ['college_basketball', 'basketball'],
      ['baseball', 'baseball'],
      ['hockey', 'hockey'],
      ['soccer', 'soccer'],
    ];
    for (const [sport, kit] of sports) {
      expect(thumbSportOf(sport)).toBe(kit);
      for (let look = 0; look < 6; look++)
        expect(MOTIFS[kit]).toContain(paintGame(game('g1', { sport }), DESK_ART, { look }).motif);
    }
    const fights = [0, 1, 2, 3, 4, 5].map((look) => paintGame(ufcCard('round'), DESK_ART, { look }).motif);
    expect(new Set(fights)).toEqual(new Set(MOTIFS.mma));
  });

  it('is a championship’s only with the core’s tag', () => {
    const plain = paintGame(game('g1'), DESK_ART);
    expect([plain.champ, isTagged(plain)]).toEqual([null, false]);
    for (const none of [null, undefined, '', '  '])
      expect(paintGame(game('g1', { champLabel: none }), DESK_ART).champ, String(none)).toBeNull();
    const title = paintGame(game('g1', { champLabel: 'SUPER BOWL', sport: 'pro_football' }), DESK_ART);
    expect(title.champ).toMatchObject({ label: 'SUPER BOWL', watermark: 'champ-watermark-football' });
    // The trophy has the place of the ball that some looks draw.
    expect(title.equip).toBeNull();
    expect(isTagged(title)).toBe(true);
    const bout = paintGame({ ...ufcCard('title'), champLabel: 'TITLE BOUT' }, DESK_ART);
    expect(bout.champ?.watermark).toBe('champ-watermark-mma');
  });

  it('scales the foil with a card, and keeps it 32 wide on both billboards', () => {
    const g = game('g1', { champLabel: 'FINALS' });
    expect(paintGame(g, DESK_ART).champ!.ribbon.half * 2).toBeCloseTo((24 * 258) / 320);
    expect(paintGame(g, PHONE_ART).champ!.ribbon.half * 2).toBeCloseTo((24 * 164) / 320);
    for (const art of [BOARD_ART, PHONE_BOARD])
      expect(paintGame(g, art).champ!.ribbon).toEqual({ half: 16, gap: 1, hair: 2 });
  });

  it('puts each billboard’s seam in its own place whatever its look, and leaves a card’s alone', () => {
    for (let look = 0; look < 6; look++) {
      expect(paintGame(game('g1'), BOARD_ART, { look }).look.seam).toBe(0.5);
      expect(paintGame(game('g1'), PHONE_BOARD, { look }).look.seam).toBe(0.64);
      expect(paintGame(game('g1'), DESK_ART, { look }).look.seam).toBe(lookAt(look).seam);
    }
  });

  it('leans every game’s seam with the page’s slash, as steep as its look says (ez-067)', () => {
    const looks = [0, 1, 2, 3, 4, 5];
    for (const art of [DESK_ART, PHONE_ART, BOARD_ART, PHONE_BOARD]) {
      const angles = looks.map((look) => paintGame(game('g1'), art, { look }).look.angle);
      expect(angles).toEqual(looks.map((look) => Math.abs(lookAt(look).angle)));
    }
    // Some looks lean the other way without it, as a news picture still does.
    expect(looks.some((look) => lookAt(look).angle < 0)).toBe(true);
  });

  it('is painted again when a team is starred or the round is known, and not otherwise', () => {
    const g = game('g1');
    const plain = paintGame(g, DESK_ART);
    expect(paintGame(g, DESK_ART, { favorites: [star('nobody', 'college_football')] })).toBe(plain);
    const starred = paintGame(g, DESK_ART, { favorites: [star(g.away.id, 'college_football')] });
    const title = paintGame({ ...g, champLabel: 'FINALS' }, DESK_ART);
    const next = paintGame({ ...g, champLabel: 'FINALS - GM 7' }, DESK_ART);
    expect(new Set([plain, starred, title, next].map((p) => p.key)).size).toBe(4);
    expect(starred.fav).toBe('away');
    // A regular game's key says no more than its look and its colours.
    expect(plain.key).toMatch(/^thumb:v1:football:g1:[^:]+:[^:]+:live:\d:258x145:[0-9a-z]+:slash$/);
  });

  it('never has foil or a bloom on a news picture', () => {
    const news = paintThumb({
      kind: 'news',
      sport: 'football',
      id: 'n1',
      state: 'live',
      width: 320,
      height: 180,
      champLabel: 'SUPER BOWL',
      fav: 'both',
    });
    expect([news.champ, news.fav]).toEqual([null, 'none']);
  });
});
