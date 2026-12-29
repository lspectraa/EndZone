import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { game, snapshot, tile } from '../test/fixtures';
import type { GameView, TileBreakView } from '../types';
import { PictureSheet, SwapSheet } from './overlays';

const noop = () => undefined;

// Fictional placeholder teams only.
const at = (id: string, abbr: string, over: Partial<GameView> = {}): GameView =>
  game(id, {
    away: { id: abbr, abbr, name: `${abbr} away`, color: '#123456', rank: null },
    home: { id: `${abbr}-h`, abbr: 'HOM', name: `${abbr} home`, color: '#654321', rank: null },
    redZone: false,
    ...over,
  });
/** An off-screen tile of game `id`; `brk` is what its picture shows. */
const off = (index: number, id: string, brk: Partial<TileBreakView> = {}) => {
  const t = tile(index, id);
  return { ...t, brk: { ...t.brk, ...brk } };
};

describe('phone Swap sheet (ez-025)', () => {
  it('tags only a game that is in play "Live"; the others say what they are doing', () => {
    const snap = snapshot({
      games: [
        at('g0', 'ONN'),
        at('g1', 'LIV'),
        at('g2', 'BRK'),
        at('g3', 'HLF', { status: 'halftime' }),
        at('g4', 'DLY', { status: 'delayed' }),
        at('g5', 'FIN', { status: 'final' }),
        at('g6', 'PRE', { status: 'scheduled' }),
      ],
      tiles: [
        tile(0, 'g0', { featured: true, audible: true }),
        off(1, 'g1'),
        off(2, 'g2', { state: 'break' }),
        off(3, 'g3', { state: 'halftime', halftime: true }),
        off(4, 'g4', { state: 'delay' }),
        off(5, 'g5', { state: 'final' }),
        off(6, 'g6'),
      ],
    });
    render(
      <SwapSheet
        snap={snap}
        tile={0}
        shown={[0]}
        liveOnly={false}
        required
        onPick={noop}
        onTrade={noop}
        onFind={noop}
        onSources={noop}
        onRemove={noop}
        onClose={noop}
      />,
    );
    const rows = within(screen.getByRole('list', { name: 'Streams off screen' })).getAllByRole('button');
    const said = Object.fromEntries(
      rows.map((row) => [
        row.querySelector('b')?.textContent?.slice(0, 3),
        [row.querySelector('small')?.textContent?.split(' · ')[0], row.querySelector('.m-tag')?.textContent],
      ]),
    );
    expect(said.LIV?.[1]).toBe('Live');
    expect(said.BRK).toEqual(['Commercial', undefined]);
    expect(said.HLF).toEqual(['Halftime', undefined]);
    expect(said.DLY).toEqual(['Weather delay', undefined]);
    expect(said.FIN).toEqual(['Final', undefined]);
    expect(said.PRE).toEqual(['Later', undefined]);
    expect(screen.getByText(/The one you pick takes that over/)).toHaveClass('m-listhint');
  });

  it('the Picture sheet’s note keeps the sheet’s margins', () => {
    const snap = snapshot();
    render(
      <PictureSheet
        tile={snap.tiles[0]!}
        game={snap.games[0]}
        own={null}
        base="fit"
        onPick={noop}
        onDefault={noop}
        onClose={noop}
      />,
    );
    expect(screen.getByText(/Remembered for this stream/)).toHaveClass('m-listhint');
  });
});
