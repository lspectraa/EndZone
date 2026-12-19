import { describe, expect, it } from 'vitest';
import { planSpareRects } from './stageFill';
import type { NewsCard } from '../types';
import type { Rect } from './slots';

function card(id: string): NewsCard {
  return {
    id,
    source: 'ESPN',
    builtin: true,
    headline: id,
    at: 0,
    image: null,
    sport: 'college_football',
    teams: [],
    gameId: null,
    yourTeam: false,
    onTile: null,
    alsoIn: 0,
  };
}

const rects: Rect[] = [
  { x: 0, y: 0, w: 800, h: 450 },
  { x: 808, y: 0, w: 300, h: 168 },
  { x: 808, y: 176, w: 300, h: 168 },
  { x: 808, y: 352, w: 300, h: 168 },
];

describe('stageFill', () => {
  it('gives spare rectangles disjoint headline pages and leaves slot 0 alone', () => {
    const cards = Array.from({ length: 12 }, (_, i) => card(`n${i}`));
    const plan = planSpareRects(rects, 2, 2, cards, { newsFillTiles: true });
    expect(plan).toHaveLength(2);
    const fillers = plan.filter((row) => row.kind === 'filler');
    expect(fillers).toHaveLength(2);
    const ids = fillers.flatMap((row) => (row.kind === 'filler' ? row.cards.map((c) => c.id) : []));
    expect(new Set(ids).size).toBe(ids.length);
    expect(plan.every((row) => row.rect !== rects[0])).toBe(true);
    expect(planSpareRects(rects, 2, 2, cards, { newsFillTiles: false }).every((row) => row.kind === 'empty')).toBe(
      true,
    );
    expect(planSpareRects(rects, 0, 0, cards, { newsFillTiles: true })).toEqual([]);
  });
});
