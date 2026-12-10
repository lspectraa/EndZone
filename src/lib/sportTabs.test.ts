import { describe, expect, it } from 'vitest';
import { game } from '../test/fixtures';
import { sportTabLabel, tabFor, visibleTabs } from './sportTabs';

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
    expect(sportTabLabel('pfb')).toBe('Pro FB');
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
});
