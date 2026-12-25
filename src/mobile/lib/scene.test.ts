import { describe, expect, it } from 'vitest';
import { game, snapshot, tile } from '../../test/fixtures';
import type { GameView } from '../../types';
import { steadyScene, topEvent } from './scene';

// Fictional placeholder teams only.
const at = (id: string, over: Partial<GameView> = {}): GameView =>
  game(id, {
    away: { id: `${id}-a`, abbr: 'AAA', name: 'Away', color: '#336699', rank: null },
    home: { id: `${id}-h`, abbr: 'HOM', name: 'Home', color: '#996633', rank: null },
    ...over,
  });
const nfl = at('nfl', { sport: 'pro_football', topRank: 2 });
const nba = at('nba', { sport: 'basketball', topRank: 1 });
const nhl = at('nhl', { sport: 'hockey', topRank: 3, status: 'final' });

describe('the event at the top of Live (ADR-017)', () => {
  it('is the program’s game while it plays a stream', () => {
    const snap = snapshot({ games: [nba, nfl], tiles: [tile(0, 'nfl', { featured: true })], featured: 0 });
    expect(topEvent(snap)?.id).toBe('nfl');
  });

  it('is the best game of the day while the program has no stream', () => {
    const tiles = [tile(0, 'nfl', { featured: true, source: null })];
    expect(topEvent(snapshot({ games: [nfl, nba], tiles, featured: 0 }))?.id).toBe('nba');
    expect(topEvent(snapshot({ games: [nhl, nfl], tiles: [], featured: null }))?.id).toBe('nfl');
  });

  it('is there as long as there is any game at all', () => {
    expect(topEvent(snapshot({ games: [nhl], tiles: [], featured: null }))?.id).toBe('nhl');
    expect(topEvent(snapshot({ games: [], tiles: [], featured: null }))).toBeUndefined();
  });
});

describe('the picture behind News and Settings (ez-033)', () => {
  const snap = snapshot({ games: [nfl, nba, nhl], tiles: [], featured: null });

  it('is the one at the top of Live', () => {
    expect(steadyScene(snap)).toMatchObject({ sport: 'hoops', state: 'live' });
    expect(steadyScene(snapshot({ games: [], tiles: [], featured: null }))).toMatchObject({
      sport: 'football',
      state: 'quiet',
    });
  });

  it('is the picked sport’s, with the lights down when it has no game', () => {
    expect(steadyScene(snap, 'pfb')).toMatchObject({ sport: 'football', state: 'live' });
    expect(steadyScene(snap, 'hockey')).toMatchObject({ sport: 'hockey', state: 'quiet' });
    expect(steadyScene(snap, 'baseball')).toEqual({
      sport: 'baseball',
      state: 'quiet',
      away: null,
      home: null,
    });
  });
});
