import { beforeEach, describe, expect, it } from 'vitest';
import type { LeagueMark } from '../../types';
import { clearThumbMemo } from './cache';
import type { ThumbSideIn } from './colors';
import { newsSportTag, paintNews, teamsAtWidth, wordSize, type NewsArtInput } from './newsArt';

const team = (id: string, color: string, logo: string | null = `ezlogo://localhost/${id}`): ThumbSideIn => ({
  id,
  abbr: id.toUpperCase(),
  color,
  alternateColor: '#ffffff',
  logo,
});

const mark = (over: Partial<LeagueMark> = {}): LeagueMark => ({
  sport: 'pro_football',
  label: 'GPL',
  name: 'Gridiron Pro League',
  logo: 'ezlogo://localhost/light',
  logoDark: 'ezlogo://localhost/dark',
  ...over,
});

function story(over: Partial<NewsArtInput> = {}): NewsArtInput {
  return {
    id: 'story-1',
    headline: 'Something happened',
    sport: 'pro_football',
    category: 'general',
    teams: [],
    leagueMark: null,
    width: 232,
    ...over,
  };
}

beforeEach(() => clearThumbMemo());

describe('B2 news art tiers', () => {
  it('draws one confident team on its own two halves with one logo', () => {
    const p = paintNews(story({ teams: [team('ari', '#97233f')] }));
    expect(p.tier).toBe('team');
    expect(p.marks).toHaveLength(1);
    const [m] = p.marks;
    expect(m?.kind).toBe('team');
    expect(m && m.x).toBeCloseTo(232 * 0.3);
    expect(p.bands).toHaveLength(0);
    expect(p.away.field).not.toBe(p.home.field);
  });

  it('splits two teams like a game card and draws a logo on each half', () => {
    const p = paintNews(story({ teams: [team('hou', '#03202f'), team('ne', '#c60c30')] }));
    expect(p.tier).toBe('team');
    expect(p.marks.map((m) => m.kind)).toEqual(['team', 'team']);
    const xs = p.marks.map((m) => m.x);
    expect(xs[0]!).toBeLessThan(xs[1]!);
  });

  it('gives three or four teams one skewed band each', () => {
    const teams = [team('a', '#ff5500'), team('b', '#bf5700'), team('c', '#c8102e'), team('d', '#00274c')];
    const p = paintNews(story({ teams, category: 'rankings', width: 232 }));
    expect(p.bands).toHaveLength(4);
    expect(p.bands[0]?.separator).toBeNull();
    expect(p.bands[1]?.separator).not.toBeNull();
    expect(p.marks).toHaveLength(4);
    expect(paintNews(story({ teams: [...teams, team('e', '#123456')] })).teamsShown).toBe(4);
  });

  it('falls back to the sport mark when no team is confident', () => {
    const p = paintNews(story({ leagueMark: mark() }));
    expect(p.tier).toBe('sport');
    const [m] = p.marks;
    expect(m?.kind).toBe('league');
    // The sport field is dark, so the dark-background variant is used.
    expect(m?.kind === 'league' && m.logo).toBe('ezlogo://localhost/dark');
  });

  it('keeps the sport tier while the league mark is still being cached', () => {
    const p = paintNews(story({ leagueMark: mark({ logo: null, logoDark: null }) }));
    expect(p.tier).toBe('sport');
    const [m] = p.marks;
    expect(m?.kind === 'league' && m.logo).toBeNull();
    expect(m?.kind === 'league' && m.label).toBe('GPL');
  });

  it('uses the generic tier with no team and no mark, or no sport', () => {
    expect(paintNews(story()).tier).toBe('generic');
    expect(paintNews(story()).marks[0]?.kind).toBe('generic');
    expect(paintNews(story({ sport: null, leagueMark: mark() })).tier).toBe('generic');
    expect(paintNews(story({ leagueMark: mark({ sport: 'hockey' }) })).tier).toBe('generic');
    const g = paintNews(story());
    expect(g.motif?.name).toMatch(/^news-motif-0[123]-/);
  });

  it('draws the generic soccer ball unless the headline and the board both say FIFA', () => {
    const premier = mark({ sport: 'soccer', label: 'EPL', name: 'Premier League' });
    const fifa = mark({ sport: 'soccer', label: 'FIFA World Cup', name: 'FIFA World Cup' });
    const plain = paintNews(story({ sport: 'soccer', headline: 'Bottom of the table at Christmas' }));
    expect(plain.tier).toBe('sport');
    expect(plain.marks[0]?.kind).toBe('soccer');
    expect(
      paintNews(story({ sport: 'soccer', headline: 'Bottom of the table', leagueMark: premier })).marks[0]
        ?.kind,
    ).toBe('soccer');
    expect(
      paintNews(story({ sport: 'soccer', headline: 'FIFA sets the draw', leagueMark: premier })).marks[0]
        ?.kind,
    ).toBe('soccer');
    const named = paintNews(story({ sport: 'soccer', headline: 'FIFA sets the draw', leagueMark: fifa }));
    expect(named.marks[0]?.kind).toBe('league');
  });
});

describe('B2 small sizes', () => {
  const three = [team('cle', '#311d00'), team('jax', '#006778'), team('det', '#0076b6')];

  it('shows at most two logos below 140px', () => {
    expect(paintNews(story({ teams: three, width: 140 })).teamsShown).toBe(3);
    const p = paintNews(story({ teams: three, width: 128 }));
    expect(p.teamsShown).toBe(2);
    expect(p.teamsIn).toBe(3);
    expect(p.bands).toHaveLength(0);
    expect(p.marks).toHaveLength(2);
    expect(paintNews(story({ teams: three, width: 104 })).marks).toHaveLength(2);
  });

  it('drops a rankings card with three or more teams to the sport tier below 140px', () => {
    const p = paintNews(story({ teams: three, width: 128, category: 'rankings', leagueMark: mark() }));
    expect(p.tier).toBe('sport');
    expect(p.teamsShown).toBe(0);
    expect(teamsAtWidth(['a', 'b', 'c'], 232, 'rankings')).toHaveLength(3);
    expect(teamsAtWidth(['a', 'b'], 104, 'rankings')).toHaveLength(2);
  });

  it('shrinks the word and lifts a larger mark below 150px', () => {
    const big = paintNews(story({ teams: [team('clem', '#f56600')], width: 150 }));
    const small = paintNews(story({ teams: [team('clem', '#f56600')], width: 142 }));
    expect(big.small).toBe(false);
    expect(small.small).toBe(true);
    const ratio = (p: typeof big) => (p.marks[0]?.y ?? 0) / p.height;
    expect(ratio(big)).toBeCloseTo(0.38, 1);
    expect(ratio(small)).toBeCloseTo(0.31, 1);
    const rel = (p: typeof big) => (p.marks[0]?.r ?? 0) / Math.min(p.height * 0.21, p.width * 0.12);
    expect(rel(small)).toBeGreaterThan(rel(big));
  });

  it('sizes the word by width and length', () => {
    expect(wordSize('INJURY', 232)).toBe(44);
    expect(wordSize('DISCIPLINE', 232)).toBe(35);
    expect(wordSize('NEWS', 150)).toBe(29);
    expect(wordSize('COACHING', 128)).toBe(15);
    expect(wordSize('NEWS', 104)).toBe(15);
    expect(wordSize('RANKINGS', 84)).toBe(11);
  });

  it('picks the size class and the chip glyph size from the width', () => {
    expect(paintNews(story({ width: 232 })).size).toBe('L');
    expect(paintNews(story({ width: 150 })).size).toBe('M');
    expect(paintNews(story({ width: 128 })).size).toBe('S');
    expect(paintNews(story({ width: 128 })).glyphSize).toBe(10);
    expect(paintNews(story({ width: 232 })).glyphSize).toBe(16);
    expect(paintNews(story({ width: 232 })).height).toBe(131);
  });
});

describe('B2 overlays and memo', () => {
  it('tags the sport with the short league names the news strip uses', () => {
    expect(newsSportTag('pro_football')).toBe('NFL');
    expect(newsSportTag('college_football')).toBe('NCAAF');
    expect(newsSportTag('basketball')).toBe('NBA');
    expect(newsSportTag('college_basketball')).toBe('NCAAB');
    expect(newsSportTag('hockey')).toBe('NHL');
    expect(newsSportTag('baseball')).toBe('MLB');
    expect(newsSportTag('soccer')).toBe('EPL');
    expect(newsSportTag(null)).toBe('NEWS');
  });

  it('carries the category word, glyph and motif', () => {
    const p = paintNews(story({ category: 'injury' }));
    expect(p.category.word).toBe('INJURY');
    expect(p.glyph).toBe('news-cat-02-injury-glyph');
    expect(p.categoryMotif.name).toBe('news-cat-02-injury-motif');
  });

  it('rebuilds when a logo arrives and reuses the paint otherwise', () => {
    const before = paintNews(story({ teams: [team('ari', '#97233f', null)] }));
    expect(paintNews(story({ teams: [team('ari', '#97233f', null)] }))).toBe(before);
    const after = paintNews(story({ teams: [team('ari', '#97233f')] }));
    expect(after.key).not.toBe(before.key);
  });

  it('follows the list look it is given', () => {
    expect(paintNews(story({ look: 4 })).lookIndex).toBe(4);
    expect(paintNews(story({ look: 4 })).look.texture).toBe('flare');
  });
});
