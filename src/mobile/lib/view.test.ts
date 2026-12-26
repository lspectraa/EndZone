import { describe, expect, it } from 'vitest';
import { liveBrk, snapshot, tile } from '../../test/fixtures';
import { reasonLabel } from '../../lib/reasons';
import type { TileView } from '../../types';
import type { Promotion } from './tileSlots';
import {
  breakClock,
  playableHere,
  promotionText,
  reasonFor,
  scoreLine,
  sessionLine,
  statusLine,
  tileName,
  unplayable,
  UNPLAYABLE_TEXT,
} from './view';

const withSource = (kind: NonNullable<TileView['source']>['kind']): TileView =>
  tile(0, 'g1', { source: { label: 'Mine', typeLabel: 'Stream', detail: '', kind } });

describe('unplayable', () => {
  it('plays every stream the desktop built-in player takes, with no source rules', () => {
    expect(unplayable(withSource({ kind: 'demo' }))).toBeNull();
    expect(
      unplayable(withSource({ kind: 'stream_url', url: 'http://192.168.1.20:8080/live/index.m3u8' })),
    ).toBeNull();
    expect(unplayable(withSource({ kind: 'stream_url', url: 'https://example.org/a.mp4' }))).toBeNull();
    expect(
      unplayable(
        withSource({
          kind: 'tuner',
          url: 'http://10.0.0.5:5004/auto/v7.1/x.m3u8',
          channel: '7.1',
          name: 'Seven',
        }),
      ),
    ).toBeNull();
    expect(unplayable(withSource({ kind: 'video_embed', video_id: 'abc' }))).toBeNull();
  });

  it('provider windows open on the desktop; raw MPEG-TS needs mpv; empty tiles have no stream', () => {
    expect(
      unplayable(withSource({ kind: 'provider_window', external_url: 'https://watch.example.org' })),
    ).toBe('desktop_only');
    expect(unplayable(withSource({ kind: 'stream_url', url: 'http://10.0.0.5/stream.ts' }))).toBe(
      'needs_mpv',
    );
    expect(
      unplayable(
        withSource({ kind: 'tuner', url: 'http://10.0.0.5:5004/auto/v7.1', channel: '7.1', name: 'Seven' }),
      ),
    ).toBe('needs_mpv');
    expect(unplayable(tile(0, 'g1', { source: null }))).toBe('no_source');
    expect(playableHere(tile(0, 'g1', { source: null }))).toBe(false);
    expect(UNPLAYABLE_TEXT.desktop_only).toBe('Opens on the desktop');
  });
});

describe('names and lines', () => {
  const snap = snapshot();
  const g1 = snap.games[0]!;

  it('names a tile by its game, then its stream label, then its number', () => {
    expect(tileName(tile(0, 'g1'), g1)).toBe('CWT–IWS');
    expect(tileName(tile(2, '', { gameId: null }), undefined)).toBe('Demo');
    expect(tileName(tile(2, '', { gameId: null, source: null }), undefined)).toBe('Tile 3');
  });

  it('hides the score when the game is scheduled or the score is still pending', () => {
    expect(scoreLine(g1)).toBe('CWT 17 · IWS 20');
    expect(scoreLine({ ...g1, scorePending: true })).toBe('CWT · IWS');
    expect(scoreLine({ ...g1, status: 'scheduled' })).toBe('CWT · IWS');
  });

  it('status line: commercial clock first, then what the game is doing', () => {
    const brk = tile(0, 'g1', {
      brk: { ...liveBrk, state: 'break', since: 1_000_000 - 102_000, muted: true },
    });
    expect(breakClock(brk, 1_000_000)).toBe('1:42');
    expect(statusLine(g1, brk, 1_000_000)).toBe('Commercial · 1:42');
    expect(statusLine(g1, tile(0, 'g1'), 0)).toBe('Q4 2:11');
    expect(statusLine({ ...g1, sport: 'pro_football' }, tile(0, 'g1'), 0)).toBe('Q4 2:11');
    expect(statusLine({ ...g1, sport: 'basketball' }, tile(0, 'g1'), 0)).toBe(
      'Q4 2:11 · 1st & Goal · IWS 4',
    );
    expect(statusLine({ ...g1, scorePending: true }, tile(0, 'g1'), 0)).toBe('Q4 2:11');
    expect(statusLine({ ...g1, status: 'halftime' }, undefined, 0)).toBe('Halftime');
    expect(statusLine({ ...g1, status: 'delayed' }, undefined, 0)).toBe('Weather delay');
    expect(statusLine(undefined, tile(0, '', { gameId: null }), 0)).toBe('Demo graphics');
    // Halftime is a break, not a commercial.
    const half = tile(0, 'g1', { brk: { ...liveBrk, state: 'break', halftime: true } });
    expect(statusLine({ ...g1, status: 'halftime' }, half, 0)).toBe('Halftime');
  });
});

describe('reasonFor (ez-033)', () => {
  it('is the reason alone: the clock is in the line beside it', () => {
    const s = snapshot();
    const row = s.scores[0]!;
    const why = reasonFor(s, row.tile);
    expect(why).toBe(reasonLabel(row.reason));
    expect(why).not.toMatch(/\d:\d\d/);
    expect(reasonFor(s, 99)).toBe('');
  });
});

describe('promotionText', () => {
  const snap = snapshot();
  const p = (kind: Promotion['kind']): Promotion => ({ id: 1, at: 0, kind, incoming: 1, outgoing: 2 });

  it('says who came in and who went out, and offers Keep for the director’s changes', () => {
    expect(promotionText(p('margin'), snap)).toEqual({
      text: 'Director: ERU–LKS in, SAM–HPU out',
      keep: 'Keep SAM',
    });
    expect(promotionText(p('program'), snap).text).toMatch(/^Director cut: /);
    expect(promotionText(p('listening'), snap).text).toMatch(/^Audio pick: /);
  });

  it('manual changes have no Keep', () => {
    expect(promotionText(p('manual'), snap)).toEqual({
      text: 'On screen: ERU–LKS in, SAM–HPU out',
      keep: null,
    });
  });

  it('falls back to tile numbers for tiles the snapshot lost', () => {
    expect(promotionText({ id: 2, at: 0, kind: 'margin', incoming: 7, outgoing: 8 }, snap)).toEqual({
      text: 'Director: Tile 8 in, Tile 9 out',
      keep: 'Keep Tile 9',
    });
  });
});

describe('sessionLine', () => {
  const snap = snapshot();
  const g1 = snap.games[0]!;

  it('score and state without a running clock, so the notification rarely changes', () => {
    expect(sessionLine(g1, tile(0, 'g1'))).toBe('CWT 17 · IWS 20 · Live');
    const brk = tile(0, 'g1', { brk: { ...liveBrk, state: 'break', muted: true } });
    expect(sessionLine(g1, brk)).toBe('CWT 17 · IWS 20 · Commercial break');
    expect(sessionLine({ ...g1, status: 'final' }, tile(0, 'g1'))).toBe('CWT 17 · IWS 20 · Final');
  });

  it('falls back to the stream type when there is no game', () => {
    expect(sessionLine(undefined, tile(0, '', { gameId: null }))).toBe('Demo graphics');
  });
});
