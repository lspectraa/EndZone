import { baseballGame, game } from '../test/fixtures';
import { boardFor, sportSections } from './boards';

describe('boards', () => {
  it('puts baseball in its own section after the other sports', () => {
    expect(boardFor('baseball')).toEqual({
      sport: 'Baseball',
      league: 'Pro',
      favoriteId: 'baseball',
      order: 4,
    });
    const sections = sportSections([baseballGame('b1'), game('h1', { sport: 'hockey' }), game('c1')]);
    expect(sections.map((s) => s.sport)).toEqual(['Football', 'Hockey', 'Baseball']);
  });

  it('keeps a delayed game on and puts a postponed one with the finals', () => {
    const [section] = sportSections([
      baseballGame('live'),
      baseballGame('wet', { status: 'delayed', clockLabel: 'DELAY' }),
      baseballGame('ppd', { status: 'postponed', clockLabel: 'PPD' }),
      baseballGame('later', { status: 'scheduled', clockLabel: '7:05 PM' }),
    ]);
    const group = section!.leagues[0]!;
    expect(group.on.map((g) => g.id)).toEqual(['live', 'wet']);
    expect(group.finals.map((g) => g.id)).toEqual(['ppd']);
    expect(group.soon.map((g) => g.id)).toEqual(['later']);
  });
});
