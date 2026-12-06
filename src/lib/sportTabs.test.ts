import { describe, expect, it } from 'vitest';
import { game } from '../test/fixtures';
import { sportTabLabel, visibleTabs } from './sportTabs';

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
});
