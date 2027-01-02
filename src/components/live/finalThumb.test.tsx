import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { cardLine } from '../../lib/thumb/copy';
import { PhoneGameCard } from '../../mobile/screens/GameCard';
import { baseballGame, game, snapshot, ufcCard } from '../../test/fixtures';
import type { GameView } from '../../types';
import { ItemMenuHost } from '../ItemMenu';
import { GameCard } from './GameCard';
import { OnMultiview } from './OnMultiview';

// ez-092: a finished game says Final on its thumbnail, whose picture is then grey (styles/finalThumb.test.ts).
const noop = vi.fn();
const NOW = new Date(2026, 11, 26, 12).getTime();

const desktop = (g: GameView) => (
  <ItemMenuHost>
    <ul>
      <GameCard
        game={g}
        tile={undefined}
        selected={false}
        pending={false}
        favorites={[]}
        now={NOW}
        onPlay={noop}
        onToggleSelect={noop}
        onGoWatch={noop}
        onOpen={noop}
      />
    </ul>
  </ItemMenuHost>
);
const phone = (g: GameView) => (
  <ul>
    <PhoneGameCard
      g={g}
      c={{
        snap: snapshot({ now: NOW, games: [g], tiles: [] }),
        shown: [],
        finding: new Set(),
        selected: new Set(),
        favorites: [],
        a: { onOpenTile: noop, onPlay: noop, onDetails: noop, onMore: noop },
      }}
      look={0}
    />
  </ul>
);

const final = (over: Partial<GameView> = {}) =>
  game('g1', { status: 'final', breakState: 'final', clockLabel: 'FINAL', ...over });

/** What a thumbnail shows: its art's state, its pills, its clock or "Final", and how often it says it. */
function face(root: HTMLElement) {
  const frame = root.querySelector('.mq-frame')!;
  const texts = (sel: string) => [...frame.querySelectorAll(sel)].map((e) => e.textContent);
  return {
    art: frame.querySelector('.thumb')!.className.match(/is-\w+/)![0],
    top: texts('.mq-top > *'),
    time: texts('.mq-when, .mq-time'),
    over: frame.querySelector('.is-over') != null,
    finals: (frame.textContent ?? '').match(/final/gi)?.length ?? 0,
  };
}
const draw = (view: typeof desktop, g: GameView) => {
  const { container, unmount } = render(view(g));
  const shown = face(container);
  unmount();
  return shown;
};

describe.each([
  ['the desktop card', desktop],
  ['the phone card', phone],
])('%s', (_, view) => {
  it('says Final where the clock was, once, on a picture that is a final’s', () => {
    expect(draw(view, final())).toEqual({
      art: 'is-final',
      top: ['NCAAF'],
      time: ['Final'],
      over: true,
      finals: 1,
    });
  });

  it.each([
    ['overtime', final({ period: 5 }), 'Final / OT'],
    ['extra innings', baseballGame('bb', { status: 'final', period: 11, clockLabel: 'FINAL' }), 'Final / 11'],
    ['a title game', final({ champLabel: 'CONF FINAL' }), 'Final'],
  ])('says it for %s', (_case, g, words) => {
    const shown = draw(view, g);
    expect(shown).toMatchObject({ art: 'is-final', time: [words], over: true });
  });

  it('keeps which game of a doubleheader it was', () => {
    const g = baseballGame('bb', { status: 'final', period: 9, clockLabel: 'FINAL' });
    const second = { ...g, baseball: { ...g.baseball!, doubleheaderGame: 2 } };
    const { time } = draw(view, second);
    expect(time.join(' ')).toContain('Game 2');
    expect(time.join(' ')).toContain('Final');
  });

  it('has it in the pill of an MMA card, whose result is where the clock was', () => {
    const shown = draw(view, ufcCard('final', {}, NOW));
    expect(shown).toMatchObject({ art: 'is-final', time: [], over: true, finals: 1 });
    expect(shown.top).toContain('Final');
  });

  it.each([
    ['live', game('g1'), 'is-live', 'Live'],
    ['halftime', game('g1', { status: 'halftime', clockLabel: 'HALF' }), 'is-live', 'Halftime'],
    ['delayed', game('g1', { status: 'delayed', clockLabel: 'DELAY' }), 'is-live', 'Delayed'],
    [
      'scheduled',
      game('g1', { status: 'scheduled', startsAt: NOW + 3_600_000, clockLabel: 'PRE' }),
      'is-upcoming',
      'Tonight',
    ],
    // Called off, also when it was canceled: the core has one state for both.
    ['postponed', game('g1', { status: 'postponed', clockLabel: 'PPD' }), 'is-postponed', 'Postponed'],
  ] as const)('leaves a %s game as it was', (_state, g, art, word) => {
    const shown = draw(view, g);
    expect(shown).toMatchObject({ art, over: false, finals: 0 });
    expect(shown.top).toContain(word);
  });

  it('turns final by itself when the delayed stream gets there, and tells nothing before (ADR-020)', () => {
    // What the core sends for the same game (`engine.rs`, `shown`): no board as old as the picture, then
    // the board from before the end, then the end.
    const pending = game('g1', { scorePending: true, clockLabel: '', period: 5 });
    const behind = game('g1', { clockLabel: 'OT 0:04', period: 5 });
    const { container, rerender } = render(view(pending));
    expect(face(container)).toMatchObject({ art: 'is-live', time: [], over: false, finals: 0 });
    rerender(view(behind));
    expect(face(container)).toMatchObject({ art: 'is-live', time: ['OT 0:04'], over: false, finals: 0 });
    expect(cardLine(behind, NOW).rest).not.toMatch(/final/i);
    rerender(view(final({ period: 5 })));
    expect(face(container)).toMatchObject({ art: 'is-final', time: ['Final / OT'], over: true, finals: 1 });
  });
});

describe('a small tile under On the multiview', () => {
  const small = (g: GameView, inBreak: boolean) => {
    const { container, unmount } = render(
      <OnMultiview
        games={[g]}
        playing={[{ index: 1, gameId: g.id, sourceId: 's', label: 'Harbor 2', inBreak }]}
        onWatch={noop}
      />,
    );
    const el = container.querySelector('.mvt')!;
    const shown = [
      el.className,
      el.querySelector('.b')?.textContent,
      el.querySelector('.sr-only')?.textContent,
    ];
    unmount();
    return shown;
  };

  it('says Final, not Break, also when the user keeps watching it with sound', () => {
    const name = 'Tile 2: Coldwater Tech at Ironwood State';
    expect(small(final(), true)).toEqual(['mvt over', 'Final', `${name}, Final, Harbor 2`]);
    expect(small(final({ period: 5 }), false)).toEqual([
      'mvt over',
      'Final / OT',
      `${name}, Final / OT, Harbor 2`,
    ]);
  });

  it('is as it was for a break, and while the stream is behind the feed', () => {
    expect(small(game('g1'), true).slice(0, 2)).toEqual(['mvt brk', 'Break']);
    expect(small(game('g1', { scorePending: true }), false).slice(0, 2)).toEqual(['mvt', undefined]);
  });
});
