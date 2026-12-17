import { describe, expect, it } from 'vitest';
import { THUMB_ASSETS } from './thumb/assets';
import {
  NEWS_CATEGORIES,
  categoryGlyph,
  categoryMotif,
  classifyHeadline,
  namesFifa,
  newsCategory,
} from './newsCategory';

describe('news categories', () => {
  it('has the 12 approved categories, words and retuned colours in order', () => {
    expect(NEWS_CATEGORIES.map((c) => [c.n, c.word, c.color])).toEqual([
      [1, 'DISCIPLINE', '#f04d42'],
      [2, 'INJURY', '#ff8a3d'],
      [3, 'PORTAL', '#e8d0fb'],
      [4, 'COACHING', '#30c5c5'],
      [5, 'TRADE', '#14bfff'],
      [6, 'SIGNING', '#5fe08f'],
      [7, 'AWARDS', '#fff833'],
      [8, 'RANKINGS', '#6f8cff'],
      [9, 'RECAP', '#ff70a9'],
      [10, 'PREVIEW', '#cdf25f'],
      [11, 'LEAGUE', '#a39175'],
      [12, 'NEWS', '#e6e1d6'],
    ]);
    expect(newsCategory('portal_recruiting').name).toBe('Transfer portal + recruiting');
  });

  it('ships a glyph and a motif for every category', () => {
    for (const c of NEWS_CATEGORIES) {
      expect(THUMB_ASSETS[categoryGlyph(c.key)], c.key).toBeTruthy();
      expect(THUMB_ASSETS[categoryMotif(c.key)], c.key).toBeTruthy();
    }
    expect(categoryGlyph('portal_recruiting')).toBe('news-cat-03-portal_recruiting-glyph');
  });

  it('maps headlines from the research sample the way classify.py does', () => {
    const cases: [string, Parameters<typeof classifyHeadline>[1], string][] = [
      ['Cardinals exec suspended for violating gambling policy to be charged', 'pro_football', 'discipline'],
      ['Texans claim former Patriots DL Barmore off waivers', 'pro_football', 'trade'],
      ['Sauce Gardner out for season with fractured vertebrae in his neck', 'pro_football', 'injury'],
      ['MLB Lockout Talk: Day 15', 'baseball', 'business'],
      ['Oklahoma, Caden Creel Suggested Transfer Decision for 2027', 'college_football', 'portal_recruiting'],
      ['Minnesota Wild Sign Arthur Kaliyev To A Two-Way NHL Contract', 'hockey', 'signing'],
      [
        'AP Top 25 poll breakdown: Illinois, Texas jump over Houston to go 1-2',
        'college_basketball',
        'rankings',
      ],
      ['Packers Film Room: Love throws 3 TDs in Loss to the Bills', 'pro_football', 'recap'],
      ["Lane Kiffin isn't done poaching Ole Miss coaches before 2027 season", 'college_football', 'coaching'],
      ["A look at the Pokémon craze that's taking over the NFL", 'pro_football', 'general'],
    ];
    for (const [headline, sport, want] of cases) {
      expect(classifyHeadline(headline, sport), headline).toBe(want);
    }
  });

  it('keeps the first match in priority order and honours the exclusions', () => {
    // Injury comes before recap; "how to watch" excludes both injury and recap.
    expect(classifyHeadline('Star injured in win over rivals', 'basketball')).toBe('injury');
    expect(classifyHeadline('How to watch: injured star returns', 'basketball')).toBe('preview');
    // "won't" is not a result.
    expect(classifyHeadline("Coach says the team won't rest starters", 'hockey')).toBe('general');
    // A score line is a recap, a longer number run is not.
    expect(classifyHeadline('Rangers top Devils 4-2', 'hockey')).toBe('recap');
  });

  it('keeps portal and recruiting for college sports only', () => {
    expect(classifyHeadline('Quarterback enters the transfer portal', 'college_football')).toBe(
      'portal_recruiting',
    );
    expect(classifyHeadline('Four-star guard commits to the Ducks', 'college_basketball')).toBe(
      'portal_recruiting',
    );
    expect(classifyHeadline('Club completes transfer of striker', 'soccer')).toBe('trade');
    expect(classifyHeadline('Quarterback enters the transfer portal', 'pro_football')).toBe('general');
  });

  it('gives a story with no sport every category except the college-only one', () => {
    expect(classifyHeadline('Quarterback enters the transfer portal', null)).toBe('general');
    expect(classifyHeadline('Star suspended two games', null)).toBe('discipline');
    expect(classifyHeadline('', null)).toBe('general');
  });

  it('knows when a headline names FIFA', () => {
    expect(namesFifa('FIFA confirms the World Cup draw date')).toBe(true);
    expect(namesFifa('Fifa fines club over chants')).toBe(true);
    expect(namesFifa('Premier League title race heats up')).toBe(false);
    expect(namesFifa('FIFAWORLD')).toBe(false);
  });
});
