import { describe, expect, it } from 'vitest';
import { baseballGame, game, tile } from '../test/fixtures';
import type { GameStatus, GameView, Sport } from '../types';
import {
  addedText,
  busyText,
  canAddAtStart,
  freeTiles,
  gamesToAdd,
  notAddedText,
  startPhase,
} from './addAtStart';

const NOW = 1_800_000_000_000;
const SPORTS: Sport[] = [
  'college_football',
  'pro_football',
  'college_basketball',
  'basketball',
  'hockey',
  'soccer',
  'baseball',
];

const later = (id: string, over: Partial<GameView> = {}) =>
  game(id, { status: 'scheduled', period: 0, startsAt: NOW + 60_000, ...over });
const none = new Set<string>();

describe('startPhase', () => {
  it.each(SPORTS)('%s: waits, is due at its start time, and is on once play begins', (sport) => {
    const g = later('g', { sport });
    expect(startPhase(g, NOW)).toBe('waiting');
    expect(startPhase(g, NOW + 59_999)).toBe('waiting');
    expect(startPhase(g, NOW + 60_000)).toBe('due');
    expect(startPhase({ ...g, status: 'in_progress', period: 1 }, NOW)).toBe('on');
    expect(startPhase({ ...g, status: 'final' }, NOW)).toBe('over');
    expect(startPhase({ ...g, status: 'postponed' }, NOW)).toBe('over');
  });

  it('a game first seen at a break has started', () => {
    for (const status of ['halftime', 'intermission'] as GameStatus[])
      expect(startPhase(later('g', { status, period: 2 }), NOW)).toBe('on');
  });

  it('a delayed start keeps waiting; a delay during play counts as started', () => {
    const rain = baseballGame('b', { status: 'delayed', period: 0, startsAt: NOW - 60_000 });
    expect(startPhase(rain, NOW)).toBe('waiting');
    expect(startPhase({ ...rain, period: 3 }, NOW)).toBe('on');
  });

  it('follows a start time the feed moved, and waits when there is none', () => {
    expect(startPhase(later('g', { startsAt: NOW + 3_600_000 }), NOW + 60_000)).toBe('waiting');
    expect(startPhase(later('g', { startsAt: null }), NOW)).toBe('waiting');
    expect(startPhase(later('g', { startsAt: undefined }), NOW)).toBe('waiting');
  });

  it('a game its scoreboard dropped is over', () => {
    expect(startPhase(later('g', { offBoard: true, startsAt: NOW - 1 }), NOW)).toBe('over');
    expect(startPhase(game('g', { offBoard: true }), NOW)).toBe('over');
  });
});

describe('canAddAtStart', () => {
  it('is only for a scheduled game that is not on a tile', () => {
    expect(canAddAtStart(later('g'), false)).toBe(true);
    expect(canAddAtStart(later('g'), true)).toBe(false);
    expect(canAddAtStart(later('g', { offBoard: true }), false)).toBe(false);
    for (const status of [
      'in_progress',
      'halftime',
      'intermission',
      'delayed',
      'final',
      'postponed',
    ] as GameStatus[])
      expect(canAddAtStart(later('g', { status }), false)).toBe(false);
  });
});

describe('gamesToAdd', () => {
  it('lists marked games that started and are not on a tile, in the core’s order', () => {
    const games = [
      game('a', { topRank: 3 }),
      game('b', { topRank: 1 }),
      game('unmarked', { topRank: 2 }),
      later('not-yet'),
      game('open'),
      game('over', { status: 'final' }),
    ];
    const tiles = [tile(0, 'open')];
    const marks = ['a', 'b', 'not-yet', 'open', 'over', 'missing'];
    expect(gamesToAdd(marks, none, games, tiles, NOW).map((g) => g.id)).toEqual(['b', 'a']);
  });

  it('a score-only tile does not count as open', () => {
    const tiles = [tile(0, 'a', { source: null })];
    expect(gamesToAdd(['a'], none, [game('a')], tiles, NOW)).toHaveLength(1);
  });

  it('a game tried at its start time waits until play begins', () => {
    const due = later('a', { startsAt: NOW });
    expect(gamesToAdd(['a'], none, [due], [], NOW)).toHaveLength(1);
    expect(gamesToAdd(['a'], new Set(['a']), [due], [], NOW)).toHaveLength(0);
    expect(gamesToAdd(['a'], new Set(['a']), [{ ...due, status: 'in_progress' }], [], NOW)).toHaveLength(1);
  });
});

describe('freeTiles', () => {
  it('counts streams, not score-only tiles, and tiles just filled once', () => {
    const tiles = [tile(0, 'a'), tile(1, 'b', { source: null }), tile(2, 'c')];
    expect(freeTiles(tiles, new Set(), 4)).toBe(2);
    expect(freeTiles(tiles, new Set([1]), 4)).toBe(1);
    expect(freeTiles(tiles, new Set([2]), 4)).toBe(2);
    expect(freeTiles(tiles, new Set(), 1)).toBe(0);
  });
});

describe('messages', () => {
  it('name the game, and one busy message covers several games', () => {
    const g = game('a');
    expect(addedText(g, 2)).toBe('CWT–IWS added · tile 3');
    expect(busyText([g])).toBe('CWT–IWS started · every tile is busy');
    expect(busyText([g, game('b'), game('c')])).toBe('CWT–IWS and 2 more started · every tile is busy');
    expect(notAddedText(g, 'No stream', false)).toBe('CWT–IWS not added · No stream');
    expect(notAddedText(g, 'No stream', true)).toBe(
      'CWT–IWS not added · No stream · one more try when play begins',
    );
    expect(notAddedText(g, 'Add a stream in Sources.', true)).toBe(
      'CWT–IWS not added · Add a stream in Sources · one more try when play begins',
    );
  });
});
