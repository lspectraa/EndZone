import { describe, expect, it } from 'vitest';
import { game, slotsView, snapshot, tile } from '../../test/fixtures';
import type { GameView, SlotCandidate, TileView, UiSnapshot } from '../../types';
import { benchRows } from './bench';

const NOW = new Date(2026, 11, 24, 12, 0).getTime();
const MINUTE = 60_000;

/** One game off screen (tile 2) beside the program (tile 1). */
function bench(
  over: Partial<GameView> = {},
  brk: Partial<TileView['brk']> = {},
  phase: SlotCandidate['phase'] = 'live',
): UiSnapshot {
  const off = tile(1, 'g1');
  const slots = slotsView([90, 40], [0]);
  return snapshot({
    now: NOW,
    games: [
      game('g0', { startsAt: NOW - 60 * MINUTE }),
      game('g1', { startsAt: NOW - 60 * MINUTE, clockLabel: 'Q3 11:02', ...over }),
    ],
    tiles: [tile(0, 'g0', { featured: true, audible: true }), { ...off, brk: { ...off.brk, ...brk } }],
    slots: { ...slots, candidates: slots.candidates.map((c) => (c.tile === 1 ? { ...c, phase } : c)) },
  });
}
const only = (s: UiSnapshot) => {
  const rows = benchRows(s);
  expect(rows).toHaveLength(1);
  return rows[0]!;
};

describe('the bench (ez-033)', () => {
  it('holds what waits off screen, best first, as the core scores it', () => {
    const s = snapshot({
      now: NOW,
      games: [0, 1, 2, 3].map((n) => game(`g${n}`)),
      tiles: [0, 1, 2, 3].map((n) => tile(n, `g${n}`)),
      slots: slotsView([90, 10, 55, 55], [0]),
    });
    expect(benchRows(s).map((r) => r.tile.index)).toEqual([2, 3, 1]);
    // On screen, or not known to the core: not on the bench.
    expect(benchRows({ ...s, slots: slotsView([90, 10], [0, 1]) })).toEqual([]);
    expect(benchRows({ ...s, slots: null })).toEqual([]);
  });

  it('a game in play: its clock and score, and Live once', () => {
    expect(only(bench())).toMatchObject({
      name: 'CWT–IWS',
      line: 'Q3 11:02 · CWT 17–20',
      tag: 'Live',
      back: false,
    });
  });

  it.each<[string, Partial<GameView>, Partial<TileView['brk']>, SlotCandidate['phase'], string, string]>([
    [
      'a commercial',
      {},
      { state: 'break', since: NOW - 19_000 },
      'break',
      'Break · 0:19 · CWT 17–20',
      'On break',
    ],
    [
      'halftime',
      { status: 'halftime', clockLabel: 'HALF' },
      { state: 'halftime', since: NOW - 372_000 },
      'break',
      'Halftime · 6:12 · CWT 17–20',
      'On break',
    ],
    ['a likely break', {}, { state: 'likely_break' }, 'break', 'Q3 11:02 · CWT 17–20', 'Likely break'],
  ])('%s has one status', (_, over, brk, phase, line, tag) => {
    const row = only(bench(over, brk, phase));
    expect(row).toMatchObject({ line, tag, back: false });
  });

  it('back from its break, it is put back', () => {
    expect(only(bench({}, {}, 'returning'))).toMatchObject({ tag: 'It’s back', back: true });
  });

  it.each<[string, Partial<GameView>, Partial<TileView['brk']>, RegExp]>([
    ['a game still to come', { status: 'scheduled', startsAt: NOW + 90 * MINUTE }, {}, /^Starts 1:30\sPM$/],
    ['a final', { status: 'final', clockLabel: 'FINAL' }, { state: 'final' }, /^Final.* · CWT 17–20$/],
  ])('%s says so in its line, without a tag', (_, over, brk, line) => {
    const row = only(bench(over, brk));
    expect(row.line).toMatch(line);
    expect(row.tag).toBeNull();
  });

  it('never makes up a score the feed has not confirmed', () => {
    expect(only(bench({ scorePending: true, awayScore: 0, homeScore: 0 })).line).toBe('Q3 11:02');
  });

  it('a channel has its own name and no score', () => {
    const s = bench();
    const channel = {
      ...s.tiles[1]!,
      gameId: null,
      source: { ...s.tiles[1]!.source!, label: 'Demo Sports 1' },
    };
    const row = only({ ...s, tiles: [s.tiles[0]!, channel] });
    expect(row).toMatchObject({ game: undefined, name: 'Demo Sports 1', tag: null });
    expect(row.line).not.toMatch(/\d+–\d+/);
  });
});
