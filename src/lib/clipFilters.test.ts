import { describe, expect, it } from 'vitest';
import { clip } from '../test/clips';
import { game } from '../test/fixtures';
import { clipForFavorites, clipOnWall, filterClips, gameOfClip } from './clipFilters';

const fav = [{ id: 'cwt', name: 'Coldwater Tech', abbr: 'CWT', sport: 'college_football' }];
const cwt = game('g1');
const other = game('g2', {
  away: { id: 'eru', abbr: 'ERU', name: 'Ember Ridge', color: '#e05a7a', rank: null },
  home: { id: 'lks', abbr: 'LKS', name: 'Lakeshire', color: '#5aa0e0', rank: null },
});

describe('clip filters', () => {
  it('uses only the linked game id, never a title guess', () => {
    expect(gameOfClip(clip('a', { gameId: 'g1' }), [cwt, other])?.id).toBe('g1');
    expect(gameOfClip(clip('b', { title: 'Coldwater Tech highlights' }), [cwt, other])).toBeUndefined();
    expect(gameOfClip(clip('c', { title: 'CWT wins it late' }), [cwt])).toBeUndefined();
    expect(gameOfClip(clip('d', { gameId: 'gone', title: 'Coldwater Tech highlights' }), [cwt])).toBeUndefined();
  });

  it('My teams keeps clips of starred teams', () => {
    const mine = clip('a', { gameId: 'g1' });
    const theirs = clip('b', { gameId: 'g2' });
    const unlinked = clip('c', { title: 'Coldwater Tech highlights' });
    expect(clipForFavorites(mine, [cwt, other], fav)).toBe(true);
    expect(clipForFavorites(theirs, [cwt, other], fav)).toBe(false);
    expect(clipForFavorites(unlinked, [cwt, other], fav)).toBe(false);
    expect(filterClips([mine, theirs, unlinked], 'mine', [cwt, other], fav, new Set()).map((c) => c.id)).toEqual([
      'a',
    ]);
  });

  it('On the wall keeps clips of games currently open', () => {
    const on = clip('a', { gameId: 'g1' });
    const off = clip('b', { gameId: 'g2' });
    const wall = new Set(['g1']);
    expect(clipOnWall(on, [cwt, other], wall)).toBe(true);
    expect(clipOnWall(off, [cwt, other], wall)).toBe(false);
    expect(filterClips([on, off], 'wall', [cwt, other], fav, wall).map((c) => c.id)).toEqual(['a']);
    expect(filterClips([on, off], 'all', [cwt, other], fav, wall)).toHaveLength(2);
  });
});
