import { describe, expect, it } from 'vitest';
import { game, pflCard, ufcCard } from '../test/fixtures';
import {
  followedTabs,
  gameLeagueName,
  leagueChips,
  leagueMatchup,
  leagueName,
  leagueSub,
  sportTabLabel,
  tabFor,
  visibleTabs,
} from './sportTabs';

const NOW = Date.parse('2026-12-06T18:00:00Z');

describe('sport tabs', () => {
  it('hides a sport with no games today', () => {
    const games = [game('a'), game('b', { status: 'final' })];
    expect(visibleTabs(games, NOW)).toEqual(['all', 'cfb']);
  });

  it('orders tabs and keeps All first', () => {
    const games = [
      game('bb', { sport: 'baseball' }),
      game('hk', { sport: 'hockey' }),
      game('fb'),
      game('pro', { sport: 'pro_football' }),
      game('hoops', { sport: 'basketball' }),
    ];
    expect(visibleTabs(games, NOW)).toEqual(['all', 'cfb', 'pfb', 'pbb', 'hockey', 'baseball']);
    expect(sportTabLabel('pfb')).toBe('NFL');
    expect(sportTabLabel('all')).toBe('All');
  });

  it('shows College BB and Soccer tabs only on days those games exist', () => {
    const games = [
      game('fb'),
      game('cbb', { sport: 'college_basketball' }),
      game('pbb', { sport: 'basketball' }),
      game('pitch', { sport: 'soccer' }),
    ];
    expect(visibleTabs(games, NOW)).toEqual(['all', 'cfb', 'cbb', 'pbb', 'soccer']);
    expect(tabFor(games[1]!)).toBe('cbb');
    expect(tabFor(games[3]!)).toBe('soccer');
    expect(visibleTabs([game('fb'), game('pbb', { sport: 'basketball' })], NOW)).not.toContain('cbb');
    expect(visibleTabs([game('fb')], NOW)).not.toContain('soccer');
  });

  it('names a league from its feed, falling back to the real league name', () => {
    const pro = game('p', { sport: 'pro_football', league: 'GPL' });
    expect(leagueName('pfb', [pro])).toBe('GPL');
    expect(gameLeagueName(pro)).toBe('GPL');
    // No feed name (the demo) or no games today: the fallback.
    expect(leagueName('pfb', [])).toBe('NFL');
    expect(leagueName('baseball', [])).toBe('MLB');
    expect(leagueName('hockey', [])).toBe('NHL');
    expect(leagueName('pbb', [])).toBe('NBA');
    expect(gameLeagueName(game('c'))).toBe('NCAA Football');
    expect(gameLeagueName(game('h', { sport: 'college_basketball', league: '  ' }))).toBe(
      "NCAA Men's Basketball",
    );
    // Two different names in one league tab: neither wins.
    const other = game('q', { sport: 'pro_football', league: 'XYZ' });
    expect(leagueName('pfb', [pro, other])).toBe('NFL');
  });

  it('has one MMA tab for UFC and PFL, whichever of them has a card', () => {
    const cards = [ufcCard('round', {}, NOW), pflCard(NOW)];
    expect(visibleTabs([game('fb'), ...cards], NOW)).toEqual(['all', 'cfb', 'mma']);
    expect(cards.map(tabFor)).toEqual(['mma', 'mma']);
    expect(sportTabLabel('mma')).toBe('MMA');
    for (const some of [cards, [cards[0]!], [cards[1]!]]) expect(leagueName('mma', some)).toBe('MMA');
    expect(leagueSub('mma', 'MMA')).toBe('UFC and PFL');
    // On its own a card is its promotion's, and its name says so already.
    expect(cards.map(gameLeagueName)).toEqual(['UFC', 'PFL']);
    expect(cards.map(leagueMatchup)).toEqual(['UFC 900', 'PFL Port Alder']);
    expect(leagueMatchup(game('p', { sport: 'pro_football' }))).toBe('NFL · CWT–IWS');
  });

  it('follows favorite sports and extra scoreboards, and every board until a sport is picked', () => {
    expect(followedTabs([], [])).toEqual(['pfb', 'pbb', 'baseball', 'hockey', 'cfb', 'cbb', 'soccer', 'mma']);
    expect(followedTabs([], [{ sport: 'hockey' }])).toEqual([
      'pfb',
      'pbb',
      'baseball',
      'hockey',
      'cfb',
      'cbb',
      'soccer',
      'mma',
    ]);
    // Picked sports replace the default college board: no "off-season" CFB strip for a board
    // that isn't polled.
    expect(followedTabs(['baseball', 'womens_soccer', 'hockey'], [{ sport: 'pro_basketball' }])).toEqual([
      'pbb',
      'baseball',
      'hockey',
    ]);
    expect(followedTabs(['hockey', 'college_football'], [])).toEqual(['hockey', 'cfb']);
    expect(followedTabs(['hockey', 'mma'], [])).toEqual(['hockey', 'mma']);
  });

  it('lists only leagues with games today on the chips', () => {
    const games = [
      game('fb'),
      game('ice', { sport: 'hockey', status: 'scheduled', clockLabel: 'PRE' }),
      game('pro', { sport: 'pro_football', status: 'final' }),
    ];
    const live = (g: (typeof games)[number]) => g.status === 'in_progress';
    const chips = leagueChips(games, NOW, live);
    expect(chips.map((c) => [c.label, c.count, c.live, c.off])).toEqual([
      ['All', 3, 1, false],
      ['NFL', 1, 0, false],
      ['NHL', 1, 0, false],
      ['NCAA Football', 1, 1, false],
    ]);
  });
});
