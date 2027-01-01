import { describe, expect, it } from 'vitest';
import { planSpareRects } from './stageFill';
import type { BreakState, NewsCard } from '../types';
import {
  arrangeOrder,
  autoBoard,
  autoLayout,
  autoPresence,
  isNamedLayout,
  LAYOUT_GROUPS,
  layoutFor,
  layoutGeometry,
  layoutInfo,
  NAMED_LAYOUTS,
  nextLayout,
  swapInOrder,
  type AutoTile,
  type NamedLayout,
  type Rect,
} from './slots';

const ALL: NamedLayout[] = ['focus', 'two', 'main3', 'quad', 'main5', 'grid6', 'main7', 'grid8'];
const overlap = (a: Rect, b: Rect) =>
  Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.5 &&
  Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.5;

describe('named layouts', () => {
  it('has the eight layouts in order, next to the count-based n1…n8', () => {
    expect(NAMED_LAYOUTS.map((l) => l.id)).toEqual(ALL);
    expect(NAMED_LAYOUTS.map((l) => l.label)).toEqual([
      'Focus',
      'Side by side',
      '1 + 3',
      'Quad',
      '1 + 5',
      'Six',
      '1 + 7',
      'Eight',
    ]);
    expect(NAMED_LAYOUTS.map((l) => l.tiles)).toEqual([1, 2, 4, 4, 6, 6, 8, 8]);
    expect(NAMED_LAYOUTS.filter((l) => l.equal).map((l) => l.id)).toEqual(['two', 'quad', 'grid6', 'grid8']);
    expect(layoutFor(8).countClass).toBe('n8');
    expect(isNamedLayout('grid8')).toBe(true);
    expect(isNamedLayout('collapse')).toBe(false);
  });

  it('has Side by side again, so a saved pick of it counts (ez-083)', () => {
    expect(isNamedLayout('two')).toBe(true);
    expect(layoutInfo('two')).toMatchObject({ label: 'Side by side', desc: '2 × 1', tiles: 2 });
    // The design's numbers, at 1440 × 900 with the panel open.
    const [a, b] = layoutGeometry('two', 1140, 818).rects;
    expect(a).toEqual({ x: 0, y: 249.8125, w: 566, h: 318.375 });
    expect(b).toEqual({ x: 574, y: 249.8125, w: 566, h: 318.375 });
    // A very wide stage is limited by its height, and the pair stays in the middle.
    const wide = layoutGeometry('two', 2000, 450).rects;
    expect(wide.map((r) => [r.w, r.h, r.y])).toEqual([
      [800, 450, 0],
      [800, 450, 0],
    ]);
    expect(wide[0]!.x).toBeCloseTo(2000 - (wide[1]!.x + wide[1]!.w), 6);
  });

  it('groups the menu by tile count 1 · 2 · 4 · 6 · 8', () => {
    expect(LAYOUT_GROUPS.map(([n]) => n)).toEqual([1, 2, 4, 6, 8]);
    for (const [n, ids] of LAYOUT_GROUPS) for (const id of ids) expect(layoutInfo(id).tiles).toBe(n);
    expect(LAYOUT_GROUPS.flatMap(([, ids]) => ids)).toEqual(ALL);
  });

  it('G cycles 1 → 8 tiles and wraps', () => {
    let id: NamedLayout = 'focus';
    const seen: NamedLayout[] = [id];
    for (let i = 0; i < ALL.length; i++) seen.push((id = nextLayout(id)));
    expect(seen).toEqual([...ALL, 'focus']);
  });

  it('picks a main-plus layout for the tile count until the user chooses', () => {
    const counts = [1, 2, 3, 4, 5, 6, 7, 8];
    const mainPlus = ['focus', 'two', 'main3', 'main3', 'main5', 'main5', 'main7', 'main7'];
    expect(counts.map((n) => autoLayout(n))).toEqual(mainPlus);
    expect(counts.map((n) => autoLayout(n, 'main_plus'))).toEqual(mainPlus);
  });

  it('uses the equal grids when the core says no game stands out', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((n) => autoLayout(n, 'grid'))).toEqual([
      'focus',
      'two',
      'quad',
      'quad',
      'grid6',
      'grid6',
      'grid8',
      'grid8',
    ]);
    for (const n of [4, 6, 8]) {
      expect(layoutInfo(autoLayout(n, 'grid')).equal).toBe(true);
      expect(layoutInfo(autoLayout(n, 'main_plus')).equal).toBe(false);
    }
  });

  it('puts two games side by side on Auto, and takes no game away for it (ez-083)', () => {
    const at = (index: number, state: BreakState = 'live', pinned = false) => ({
      index,
      source: {},
      pinned,
      brk: { state, halftime: false },
    });
    for (const style of ['grid', 'main_plus'] as const) {
      const shape = style === 'grid' ? 'quad' : 'main3';
      expect(autoBoard([at(0), at(1)], 1, [], style)).toEqual({ layout: 'two', order: [0, 1] });
      // Neither game moves when the other one becomes the featured game.
      expect(autoBoard([at(0), at(1)], 0, [0, 1], style).order).toEqual([0, 1]);
      // A third game comes, or is only in a commercial: a layout with a place for it.
      expect(autoBoard([at(0), at(1), at(2)], 0, [], style).layout).toBe(shape);
      expect(autoBoard([at(0), at(1), at(2, 'break')], 0, [], style)).toEqual({
        layout: shape,
        order: [0, 1, 2],
      });
      // One that is off for longer has no place on Auto in any layout, so it does not count.
      expect(autoBoard([at(0), at(1), at(2, 'delay')], 0, [], style).layout).toBe('two');
      // Both in a commercial: nothing else is on, so both stay up.
      expect(autoBoard([at(0, 'break'), at(1, 'break')], 0, [], style).layout).toBe('two');
      // A live pin keeps its large tile.
      expect(autoBoard([at(0), at(1, 'live', true)], 0, [], style).layout).toBe('main3');
    }
    expect(autoBoard([at(0), at(1)], 1, [], 'focus').layout).toBe('focus');
    // Without the featured game on, the core's focus is not for another game.
    expect(autoBoard([at(0), at(1)], null, [], 'focus').layout).toBe('two');
  });

  it('keeps the presence rules in the grid shape', () => {
    const on = (index: number) => ({ index, source: {}, brk: { state: 'live' as const, halftime: false } });
    const ad = (index: number) => ({ index, source: {}, brk: { state: 'break' as const, halftime: false } });
    const final = (index: number) => ({
      index,
      source: {},
      brk: { state: 'final' as const, halftime: false },
    });
    const half = (index: number) => ({
      index,
      source: {},
      brk: { state: 'halftime' as const, halftime: true },
    });
    // Halftime stays off and a commercial only takes a spare slot, whatever the shape.
    const g = autoBoard([on(0), on(1), on(2), ad(3), half(4), ad(5)], 2, [], 'grid');
    expect(g.layout).toBe('quad');
    expect(g.order).toEqual([0, 1, 2, 3]);
    // An equal layout does not pull the featured tile into slot 0.
    expect(g.order[0]).toBe(0);
    const m = autoBoard([on(0), on(1), on(2), ad(3), half(4), ad(5)], 2, [], 'main_plus');
    expect(m.layout).toBe('main3');
    expect(m.order[0]).toBe(2);
    // One game on is Focus in either shape; a final counts as on.
    expect(autoBoard([on(0), ad(1)], 0, [], 'grid').layout).toBe('focus');
    // A commercial in the waited set does not raise the count. Four live games stay Quad,
    // and the commercial is not given a live slot.
    const held = [on(0), on(1), on(2), on(3), ad(4)];
    expect(autoBoard(held, 0, [], 'grid').layout).toBe('quad');
    expect(autoBoard(held, 0, [], 'grid', [0, 1, 2, 3, 4]).layout).toBe('quad');
    expect(autoBoard(held, 0, [], 'grid', [0, 1, 2, 3, 4]).order).toEqual([0, 1, 2, 3]);
    // Two live games leave spare slots. The commercial fills one, ahead of a headline filler.
    const spareAd = autoBoard([on(0), on(1), ad(2)], 0, [], 'grid', [0, 1, 2]);
    expect(spareAd.layout).toBe('quad');
    expect(spareAd.order).toEqual([0, 1, 2]);
    // A game that is live now stays on the grid even if the waited set has not added it yet.
    const returning = autoBoard([on(0), on(1), on(2)], 0, [], 'grid', [0, 1]);
    expect(returning.order).toContain(2);
    expect(returning.layout).toBe('quad');
    expect(autoBoard([on(0), final(1), on(2), on(3), on(4)], 0, [], 'grid').layout).toBe('grid6');
    expect(autoBoard([], null, [], 'grid')).toEqual({ layout: 'focus', order: [] });
  });

  it('shows the featured game alone while the core says focus (ez-080)', () => {
    const at = (index: number, state: BreakState = 'live', pinned = false) => ({
      index,
      source: {},
      pinned,
      brk: { state, halftime: false },
    });
    for (const n of [2, 4, 6, 8]) {
      expect(autoLayout(n, 'focus')).toBe('focus');
      const tiles = Array.from({ length: n }, (_, i) => at(i));
      const b = autoBoard(tiles, 1, [], 'focus');
      expect(b.layout).toBe('focus');
      expect(b.order[0]).toBe(1);
      expect(b.order).toHaveLength(n);
    }
    const four = [at(0), at(1), at(2), at(3)];
    // The way back is the usual shape, with every game where it was.
    const before = autoBoard(four, 2, [], 'main_plus').order;
    const during = autoBoard(four, 2, before, 'focus').order;
    expect(autoBoard(four, 2, during, 'main_plus').order).toEqual(before);
    // Never another game alone: with no featured game on, it is 1 + n.
    expect(autoBoard(four, null, [], 'focus').layout).toBe('main3');
    expect(autoBoard([at(0, 'break'), at(1), at(2)], 0, [], 'focus').layout).toBe('main3');
    // A live pin keeps 1 + n, whichever game it is on (ez-050).
    expect(autoBoard([at(0, 'live', true), at(1), at(2)], 1, [], 'focus').layout).toBe('main3');
    expect(autoBoard([at(0, 'live', true), at(1), at(2)], 0, [], 'focus').layout).toBe('main3');
  });

  it('keeps Auto on 1 + n while a game is pinned', () => {
    const on = (index: number, pinned = false) => ({
      index,
      source: {},
      pinned,
      brk: { state: 'live' as const, halftime: false },
    });
    expect(autoBoard([on(0, true), on(1)], 0, [], 'grid').layout).toBe('main3');
    expect(autoBoard([on(0, true), on(1), on(2)], 0, [], 'grid').layout).toBe('main3');
    expect(autoBoard([on(0, true), on(1), on(2), on(3)], 0, [], 'grid').layout).toBe('main3');
    expect(autoBoard([on(0, true), on(1), on(2), on(3), on(4)], 0, [], 'grid').layout).toBe('main5');
    expect(autoBoard([on(0, true)], 0, [], 'grid').layout).toBe('focus');
    expect(autoBoard([on(0), on(1), on(2), on(3)], 0, [], 'grid').layout).toBe('quad');
    expect(autoBoard([on(0, true), on(1)], 0, [], 'grid').order[0]).toBe(0);
  });

  it('uses the usual Auto shape while the pinned game is on a commercial or intermission', () => {
    const on = (index: number) => ({
      index,
      source: {},
      brk: { state: 'live' as const, halftime: false },
    });
    const held = (index: number, state: 'break' | 'halftime' | 'intermission') => ({
      index,
      source: {},
      pinned: true,
      brk: { state, halftime: state === 'halftime' },
    });
    const live = [on(1), on(2), on(3), on(4)];
    expect(autoBoard([held(0, 'break'), ...live], 1, [], 'grid').layout).toBe('quad');
    expect(autoBoard([held(0, 'halftime'), ...live], 1, [], 'grid').layout).toBe('quad');
    expect(autoBoard([held(0, 'intermission'), ...live], 1, [], 'grid').layout).toBe('quad');
    expect(autoBoard([held(0, 'break'), ...live], 1, [], 'main_plus').layout).toBe('main3');
    expect(autoBoard([{ ...on(0), pinned: true }, on(1), on(2), on(3)], 0, [], 'grid').layout).toBe('main3');
    expect(
      autoBoard(
        [
          {
            index: 0,
            source: {},
            pinned: true,
            breaksOff: true,
            brk: { state: 'break', halftime: true },
          },
          ...live,
        ],
        1,
        [],
        'grid',
      ).layout,
    ).toBe('quad');
    expect(
      autoBoard(
        [
          { index: 0, source: {}, pinned: true, brk: { state: 'final', halftime: false } },
          on(1),
          on(2),
          on(3),
        ],
        1,
        [],
        'grid',
      ).layout,
    ).toBe('quad');
  });

  it('sizes Auto from games on, hides intermissions, and focuses a single game', () => {
    const on = (index: number) => ({ index, source: {}, brk: { state: 'live' as const, halftime: false } });
    const ad = (index: number) => ({
      index,
      source: {},
      brk: { state: 'break' as const, halftime: false },
    });
    const away = (index: number, state: 'intermission' | 'halftime' | 'delay') => ({
      index,
      source: {},
      brk: { state, halftime: false },
    });
    expect(autoPresence(on(0))).toBe('on');
    expect(autoPresence({ ...on(0), brk: { state: 'likely_break', halftime: false } })).toBe('on');
    expect(autoPresence(ad(0))).toBe('commercial');
    expect(autoPresence({ index: 0, source: {}, brk: { state: 'break', halftime: true } })).toBe('away');
    expect(autoPresence(away(0, 'intermission'))).toBe('away');
    expect(autoPresence({ index: 0, source: null, brk: { state: 'live', halftime: false } })).toBe('empty');

    const one = autoBoard([on(0), ad(1), ad(2), away(3, 'intermission')], 2);
    expect(one.layout).toBe('focus');
    expect(one.order).toEqual([0]);

    // Two games on: 1 + 3, and the commercial takes a spare slot. Halftime stays off.
    const two = autoBoard([on(0), on(1), ad(2), away(3, 'halftime')], 0);
    expect(two.layout).toBe('main3');
    expect(two.order).toEqual([0, 1, 2]);

    // Three games on leave one spare slot in 1 + 3, so one commercial stays up.
    const spare = autoBoard([on(0), on(1), on(4), ad(2), ad(3), away(5, 'delay')], 0);
    expect(spare.layout).toBe('main3');
    expect(spare.order).toEqual([0, 1, 2, 4]);

    // Every game in a commercial: the layout follows those, then shrinks when one returns.
    const ads = autoBoard([ad(0), ad(1), ad(2)], 1);
    expect(ads.layout).toBe('main3');
    expect(ads.order[0]).toBe(1);
    const back = autoBoard([on(1), ad(0), ad(2)], 1, ads.order);
    expect(back.layout).toBe('focus');
    expect(back.order).toEqual([1]);

    expect(autoBoard([away(0, 'intermission'), away(1, 'halftime')], 0).order).toEqual([]);

    const pin = (t: AutoTile): AutoTile => ({ ...t, pinned: true });
    expect(autoPresence(pin(ad(0)))).toBe('commercial');
    expect(autoPresence(pin(away(0, 'halftime')))).toBe('commercial');
    expect(autoPresence(pin(away(0, 'intermission')))).toBe('commercial');
    expect(autoPresence(pin(away(0, 'delay')))).toBe('away');
    // One live game stays Focus. The pinned intermission does not open a bigger layout.
    const heldPin = autoBoard([pin(away(0, 'intermission')), on(1)], 1);
    expect(heldPin.layout).toBe('focus');
    expect(heldPin.order).toEqual([1]);
    // Two live games stay 1 + 3, and the pin fills a spare slot.
    const withSpare = autoBoard([pin(away(0, 'intermission')), on(1), on(2)], 1);
    expect(withSpare.layout).toBe('main3');
    expect(withSpare.order).toEqual(expect.arrayContaining([0, 1, 2]));
    const full = autoBoard([on(0), on(1), on(2), on(3), pin(ad(4))], 0, [], 'grid');
    expect(full.layout).toBe('quad');
    expect(full.order).not.toContain(4);
  });

  it('never counts a stream with commercial detection off, or a linear channel, as a commercial', () => {
    const ad = (index: number, extra: { breaksOff?: boolean; linear?: boolean } = {}) => ({
      index,
      source: {},
      brk: { state: 'break' as const, halftime: false },
      ...extra,
    });
    const on = (index: number) => ({ index, source: {}, brk: { state: 'live' as const, halftime: false } });
    // The engine already sends these live (core `TileView::layout_state`); an older snapshot that
    // still has a commercial on one follows the same rule.
    expect(autoPresence(ad(0, { breaksOff: true }))).toBe('on');
    expect(autoPresence(ad(0, { linear: true }))).toBe('on');
    expect(autoPresence(ad(0, { breaksOff: false }))).toBe('commercial');
    // Halftime, intermission and a delay stay what they are.
    expect(
      autoPresence({ index: 0, source: {}, breaksOff: true, brk: { state: 'break', halftime: true } }),
    ).toBe('away');
    expect(
      autoPresence({ index: 0, source: {}, breaksOff: true, brk: { state: 'halftime', halftime: true } }),
    ).toBe('away');
    expect(
      autoPresence({ index: 0, source: {}, linear: true, brk: { state: 'delay', halftime: false } }),
    ).toBe('away');

    // Two games on plus one with commercials off and one channel: four games on, not two with
    // spare slots for commercials.
    const board = autoBoard(
      [on(0), on(1), ad(2, { breaksOff: true }), ad(3, { linear: true }), ad(4)],
      0,
      [],
      'grid',
    );
    expect(board.layout).toBe('quad');
    expect(board.order).toEqual([0, 1, 2, 3]);
    // Alone beside commercials, a stream with commercials off is the one game on: Focus.
    expect(autoBoard([ad(0), ad(1, { breaksOff: true }), ad(2)], 0)).toEqual({ layout: 'focus', order: [1] });
  });

  it('fills the stage with one tile so the picture can sit behind the control bar', () => {
    expect(layoutGeometry('focus', 1416, 700).rects).toEqual([{ x: 0, y: 0, w: 1416, h: 700 }]);
  });

  for (const [W, H] of [
    [1416, 700],
    [1116, 700],
    [1256, 600],
    [900, 900],
  ] as const) {
    it(`every slot is 16:9, inside the stage and non-overlapping at ${W}×${H}`, () => {
      for (const id of ALL) {
        const { rects } = layoutGeometry(id, W, H);
        expect(rects).toHaveLength(layoutInfo(id).tiles);
        rects.forEach((r) => {
          if (id !== 'focus') expect(r.w / r.h).toBeCloseTo(16 / 9, 3);
          expect(r.x).toBeGreaterThanOrEqual(-0.01);
          expect(r.y).toBeGreaterThanOrEqual(-0.01);
          expect(r.x + r.w).toBeLessThanOrEqual(W + 0.01);
          expect(r.y + r.h).toBeLessThanOrEqual(H + 0.01);
        });
        for (let a = 0; a < rects.length; a++)
          for (let b = a + 1; b < rects.length; b++) expect(overlap(rects[a]!, rects[b]!)).toBe(false);
      }
    });
  }

  it('makes the main tile the largest in 1 + N layouts and equal tiles in Side by side/Quad/Six/Eight', () => {
    for (const id of ['main3', 'main5', 'main7'] as const) {
      const { rects } = layoutGeometry(id, 1416, 700);
      const [main, ...rest] = rects;
      rest.forEach((r) => expect(main!.w).toBeGreaterThan(r.w * 1.9));
    }
    for (const id of ['two', 'quad', 'grid6', 'grid8'] as const) {
      const { rects } = layoutGeometry(id, 1416, 700);
      rects.forEach((r) => expect(r.w).toBeCloseTo(rects[0]!.w, 6));
    }
    // Eight is 3 · 3 · 2 with the last row centred, about 421×237 at the mockup's stage size.
    const eight = layoutGeometry('grid8', 1416, 730).rects;
    expect(Math.round(eight[0]!.w)).toBeGreaterThanOrEqual(415);
    const row3 = eight.slice(6);
    const left = row3[0]!.x - eight[0]!.x;
    const right = eight[2]!.x + eight[2]!.w - (row3[1]!.x + row3[1]!.w);
    expect(left).toBeCloseTo(right, 6);
  });

  it('centres a 16:9 group vertically when the stage is taller than the tiles (ez-044)', () => {
    const { rects } = layoutGeometry('quad', 900, 900);
    const top = Math.min(...rects.map((r) => r.y));
    const bottom = Math.max(...rects.map((r) => r.y + r.h));
    expect(top).toBeGreaterThan(1);
    expect(top).toBeCloseTo(900 - bottom, 5);
    expect(layoutGeometry('focus', 900, 900).rects[0]).toEqual({ x: 0, y: 0, w: 900, h: 900 });
  });
});

describe('arrangeOrder', () => {
  const tiles = [0, 1, 2, 3, 4, 5, 6, 7];

  it('puts the featured tile in slot 0 of a 1 + N layout, the old main takes its slot', () => {
    let order = arrangeOrder([], tiles, 0, null, 'main3');
    expect(order).toEqual(tiles);
    order = arrangeOrder(order, tiles, 2, 0, 'main3');
    expect(order).toEqual([2, 1, 0, 3, 4, 5, 6, 7]);
  });

  it('does not reorder an equal layout when another visible tile becomes main', () => {
    const order = arrangeOrder(tiles, tiles, 3, 0, 'quad');
    expect(order).toEqual(tiles);
  });

  it('trades an off-screen featured tile into the old main’s slot in an equal layout', () => {
    expect(arrangeOrder(tiles, tiles, 6, 1, 'quad')).toEqual([0, 6, 2, 3, 4, 5, 1, 7]);
    // Old main gone: the last on-screen slot.
    expect(arrangeOrder(tiles, tiles, 6, null, 'quad')).toEqual([0, 1, 2, 6, 4, 5, 3, 7]);
  });

  it('keeps tiles past the layout count off-screen and new tiles at the end', () => {
    // Fewer slots than tiles: Focus shows the featured tile, the rest wait off-screen.
    const order = arrangeOrder([3, 1], [1, 3, 5], 5, 3, 'focus');
    expect(order[0]).toBe(5);
    expect(order).toHaveLength(3);
    expect(order.slice(layoutInfo('focus').tiles)).toEqual([1, 3]);
    expect(arrangeOrder([0, 1], [0, 1, 2], null, null, 'grid8')).toEqual([0, 1, 2]);
  });

  it('swaps two tiles for the swap picker', () => {
    expect(swapInOrder([0, 1, 2, 3], 1, 3)).toEqual([0, 3, 2, 1]);
    expect(swapInOrder([0, 1], 1, 9)).toEqual([0, 1]);
  });

  it('kept final counts toward layout', () => {
    const kept = {
      index: 0,
      source: {},
      kept: true,
      brk: { state: 'final' as const, halftime: false },
    };
    expect(autoBoard([kept], 0)).toEqual({ layout: 'focus', order: [0] });
  });

  it('autoBoard ignores fillers', () => {
    const on = (index: number) => ({ index, source: {}, brk: { state: 'live' as const, halftime: false } });
    const board = autoBoard([on(0), on(1)], 0);
    expect(board.layout).toBe('two');
    expect(board.order).toEqual([0, 1]);
  });

  it('layout id is identical with fillers on/off', () => {
    const states = ['live', 'break', 'halftime', 'final', 'delay'] as const;
    const headline = (id: string): NewsCard => ({
      id,
      source: 'ESPN',
      builtin: true,
      headline: id,
      at: 0,
      image: null,
      sport: null,
      teams: [],
      gameId: null,
      yourTeam: false,
      onTile: null,
      alsoIn: 0,
    });
    for (let seed = 1; seed <= 500; seed += 1) {
      let n = seed;
      const next = () => {
        n = (n * 16807) % 2147483647;
        return n;
      };
      const count = (next() % 8) + 1;
      const tiles = Array.from({ length: count }, (_, index) => ({
        index,
        source: next() % 5 === 0 ? null : {},
        brk: { state: states[next() % states.length]!, halftime: false },
      }));
      const featured = next() % count;
      const board = autoBoard(tiles, featured);
      const cards = Array.from({ length: next() % 2 === 0 ? 0 : 12 }, (_, i) => headline(`n${i}`));
      for (const fill of [false, true]) {
        const rects = layoutGeometry(board.layout, 1200, 700).rects;
        const onCount = board.order.length;
        planSpareRects(rects, Math.min(onCount, rects.length), onCount, cards, { newsFillTiles: fill });
        expect(autoBoard(tiles, featured)).toEqual(board);
      }
    }
  });
});
