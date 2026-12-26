import { describe, expect, it } from 'vitest';
import { game, tile } from '../../test/fixtures';
import type { GameStatus, TileView } from '../../types';
import { watchOff, watchState, watchWords, type WatchState } from './watch';

const HOUR = 3_600_000;
// Local noon, so "today" is the same day in every time zone the suite runs in.
const NOW = new Date(2026, 11, 24, 12, 0).getTime();
const NONE: ReadonlySet<string> = new Set();

const state = (
  over: Parameters<typeof game>[1] = {},
  c: Partial<Parameters<typeof watchState>[1]> = {},
): WatchState => watchState(game('g1', over), { tiles: [], now: NOW, finding: NONE, ...c });

const external: Partial<TileView> = {
  source: {
    label: 'Sign-in service',
    typeLabel: 'Service',
    detail: '',
    kind: { kind: 'provider_window', external_url: 'https://watch.example.org' },
  },
};

describe('one Watch button for each game', () => {
  it('watches the tile that has its stream, on screen or not', () => {
    const tiles = [tile(2, 'g1')];
    expect(state({}, { tiles })).toEqual({ kind: 'watch', tile: 2, on: false });
    expect(state({}, { tiles, shown: [0, 1] })).toEqual({ kind: 'watch', tile: 2, on: false });
    expect(state({}, { tiles, shown: [2] })).toEqual({ kind: 'watch', tile: 2, on: true });
  });

  it('finds a stream when no tile has one', () => {
    expect(state()).toEqual({ kind: 'find' });
    // A tile the board gave this game without a stream is not a stream.
    expect(state({}, { tiles: [tile(0, 'g1', { source: null })] })).toEqual({ kind: 'find' });
  });

  it('is busy while the stream is being found', () => {
    expect(state({}, { finding: new Set(['g1']) })).toEqual({ kind: 'finding' });
    expect(state({}, { finding: new Set(['g2']) })).toEqual({ kind: 'find' });
  });

  it('never offers Watch on a final, even while a tile still plays it', () => {
    expect(state({ status: 'final' }, { tiles: [tile(0, 'g1')] })).toEqual({ kind: 'details', final: true });
    expect(state({ status: 'postponed' })).toEqual({ kind: 'details', final: false });
  });

  it('says why a stream does not play here', () => {
    expect(state({}, { tiles: [tile(1, 'g1', external)] })).toEqual({
      kind: 'blocked',
      tile: 1,
      why: 'desktop_only',
    });
  });

  describe('before the scheduled start (ez-035)', () => {
    const later = { status: 'scheduled' as const, startsAt: NOW + 2 * HOUR };

    it('marks Add at game start when that is on offer', () => {
      expect(state(later, { atStart: { on: false } })).toEqual({ kind: 'add_feed', on: false });
      expect(state(later, { atStart: { on: true } })).toEqual({ kind: 'add_feed', on: true });
    });

    it('never finds a stream early', () => {
      expect(state(later)).toEqual({ kind: 'starts' });
      expect(state({ ...later, status: 'delayed', period: 0 })).toEqual({ kind: 'starts' });
      expect(state(later, { atStart: null })).toEqual({ kind: 'starts' });
    });

    it('finds one from the scheduled start on', () => {
      expect(state({ ...later, startsAt: NOW })).toEqual({ kind: 'find' });
      expect(state({ ...later, startsAt: NOW - 1 }, { atStart: { on: false } })).toEqual({ kind: 'find' });
    });

    it('a stream already on a tile still plays', () => {
      expect(state(later, { tiles: [tile(3, 'g1')], atStart: { on: true } })).toEqual({
        kind: 'watch',
        tile: 3,
        on: false,
      });
    });

    it('a game with no start time yet waits too, and is never held back without the option', () => {
      const tbd = { status: 'scheduled' as const, startsAt: null };
      expect(state(tbd, { atStart: { on: false } })).toEqual({ kind: 'add_feed', on: false });
      expect(state(tbd)).toEqual({ kind: 'find' });
    });
  });

  it('every status has a button', () => {
    const all: GameStatus[] = [
      'scheduled',
      'in_progress',
      'halftime',
      'intermission',
      'delayed',
      'final',
      'postponed',
    ];
    expect(all.map((status) => state({ status, startsAt: NOW - HOUR }).kind)).toEqual([
      'find',
      'find',
      'find',
      'find',
      'find',
      'details',
      'details',
    ]);
  });
});

describe('what the button says', () => {
  const g = game('g1', { startsAt: new Date(2026, 11, 24, 19, 0).getTime() });
  const words = (s: WatchState) => watchWords(s, g, NOW);

  it('uses the words of the locked design', () => {
    const [off, on] = [
      words({ kind: 'watch', tile: 0, on: false }),
      words({ kind: 'watch', tile: 0, on: true }),
    ];
    expect(off).toMatchObject({ icon: 'play', main: 'Watch', sub: 'Ready', wide: 'Watch' });
    // Not the tile's number (ez-040): whether it is on screen.
    expect(on).toMatchObject({ icon: 'play', main: 'Watch', sub: 'On screen', wide: 'Watch' });
    expect(words({ kind: 'find' })).toMatchObject({ icon: 'play', main: 'Watch', sub: 'Auto-find' });
    expect(words({ kind: 'finding' })).toMatchObject({ main: 'Finding…', sub: null });
    expect(words({ kind: 'add_feed', on: false })).toMatchObject({
      icon: 'plus',
      main: 'Add feed',
      sub: '7:00 PM',
    });
    expect(words({ kind: 'details', final: true })).toMatchObject({
      icon: null,
      main: 'Box score',
      sub: 'Game details',
    });
  });

  it('a marked game says so on the same button', () => {
    expect(words({ kind: 'add_feed', on: true })).toMatchObject({
      icon: 'check',
      main: '7:00 PM',
      sub: 'Adds at start',
    });
  });

  it('gives each state a name that says which game it is for', () => {
    const states: WatchState[] = [
      { kind: 'watch', tile: 1, on: true },
      { kind: 'watch', tile: 1, on: false },
      { kind: 'find' },
      { kind: 'finding' },
      { kind: 'add_feed', on: false },
      { kind: 'add_feed', on: true },
      { kind: 'starts' },
      { kind: 'blocked', tile: 0, why: 'needs_mpv' },
      { kind: 'details', final: true },
      { kind: 'details', final: false },
    ];
    expect(states.map((s) => words(s).name)).toEqual([
      'Watch CWT–IWS, on screen',
      'Watch CWT–IWS, stream ready',
      'Watch CWT–IWS, auto-find a stream',
      'Finding a stream for CWT–IWS',
      'Add feed at game start: CWT–IWS, 7:00 PM',
      'Adds at start: CWT–IWS, 7:00 PM',
      'Starts 7:00 PM: CWT–IWS',
      'Needs mpv on the desktop: CWT–IWS',
      'Box score for CWT–IWS',
      'Game details for CWT–IWS, postponed',
    ]);
    expect(states.map(watchOff)).toEqual([false, false, false, true, false, false, true, true, false, false]);
  });
});
