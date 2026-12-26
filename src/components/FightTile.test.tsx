import { cleanup, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CardMoment } from '../bridge/demoCard';
import { tileSize } from '../lib/multiview';
import { breakdown, game, liveBrk, snapshot, tile, ufcCard } from '../test/fixtures';
import type { GameView, TileBreakView } from '../types';
import { OnMultiview } from './live/OnMultiview';
import { Rail } from './Rail';
import { SituationBar } from './SituationBar';
import { SwapPicker } from './SwapPicker';
import { Ticker } from './Ticker';
import { Tile } from './Tile';
import { BreakLowerThird, FinalCard } from './TileOverlays';

// An MMA card on the desktop's multiview (ez-038): the bout it is at stands where a score would.

const noop = () => undefined;
const NOW = 1_000_000;
const big = tileSize(1200, 675);
const off = (state: TileBreakView['state']): Partial<TileBreakView> => ({ state, muted: true });
const cardTile = (brk: Partial<TileBreakView> = {}) => tile(6, 'demo-ufc', { brk: { ...liveBrk, ...brk } });

describe('the bug on a card’s tile', () => {
  const show = (g: GameView, size: { w: number; h: number }, brk?: Partial<TileBreakView>) => {
    const { container } = render(
      <Tile
        tile={cardTile(brk)}
        game={g}
        size={size}
        caption={null}
        dwell={null}
        captionDelayed={false}
        useMpvForTuners={false}
        onPin={noop}
        onFeature={noop}
        onToggleMute={noop}
        onRemove={noop}
        onKeep={noop}
        onBack={noop}
        onNotBreak={noop}
        onOpenProvider={noop}
        onFocusTile={noop}
      />,
    );
    const bug = container.querySelector<HTMLElement>('.bug')!;
    return {
      bug,
      names: [...bug.querySelectorAll('.ab')].map((el) => el.textContent),
      text: (sel: string) => bug.querySelector(sel)?.textContent ?? null,
    };
  };
  const wide = { w: 1200, h: 675 };

  it('has the two in the bout, its round and clock, and what it counts for', () => {
    const { bug, names, text } = show(ufcCard('title'), wide);
    expect(names).toEqual(['Alder', 'Marchetti']);
    expect(text('.qc')).toBe('R4 2:08');
    expect(text('.dd')).toBe('Title fight');
    // No numbers: a card's scores are always 0–0.
    expect(bug.querySelector('.sc, .pos, .trail')).toBeNull();
    expect(bug).toHaveAttribute('data-card');
    expect(screen.getByRole('button', { name: /^Tile 7:/ })).toHaveAccessibleName(
      'Tile 7: UFC 900: Alder vs. Marchetti, live, R4 2:08, Alder vs. Marchetti',
    );
  });

  it('follows the card to its next bout', () => {
    const { names, text } = show(ufcCard('walkouts'), wide);
    expect(names).toEqual(['Lindqvist', 'Papadimitriou']);
    expect(text('.qc')).toBe('Walkouts');
    expect(text('.dd')).toBe('Co-main event');
  });

  it('marks who won once it is over', () => {
    const { bug, text } = show(ufcCard('final'), wide, off('final'));
    const [alder, marchetti] = bug.querySelectorAll('.tm');
    expect(alder!.querySelector('.won')).toHaveTextContent('W');
    expect(alder).not.toHaveClass('trail');
    expect(marchetti!.querySelector('.won')).toBeNull();
    expect(marchetti).toHaveClass('trail');
    expect(text('.qc')).toBe('FINAL');
  });

  it('keeps the names on a small tile, and gives nothing away behind the feed', () => {
    const small = show(ufcCard('round'), { w: 340, h: 191 });
    expect(small.names).toEqual(['Okonkwo', 'Carvalho']);
    expect(small.text('.dd')).toBeNull();
    const behind = show(ufcCard('hidden'), wide);
    expect([behind.names, behind.text('.qc'), behind.text('.dd')]).toEqual([
      ['Alder', 'Marchetti'],
      '',
      null,
    ]);
  });
});

describe('a card between two bouts', () => {
  const band = (g: GameView, size = big) => {
    render(
      <BreakLowerThird
        tile={cardTile({ ...off('intermission'), since: 0, cause: 'between_bouts' })}
        game={g}
        now={372_000}
        size={size}
        onBack={noop}
      />,
    );
    return screen.getByRole('status', { name: 'Tile 7 intermission' });
  };

  it('is an intermission with the next bout where a held score would be', () => {
    const el = band(ufcCard('gap'));
    expect(el).toHaveTextContent('Intermission');
    expect(within(el).getByRole('img', { name: 'Up next · Lindqvist vs. Papadimitriou' })).toHaveTextContent(
      /Lindqvist.*vs\..*Papadimitriou/,
    );
    expect(el).toHaveTextContent('6:12');
    expect(el).not.toHaveTextContent(/held|0/);
    expect(within(el).getByRole('button', { name: 'It’s back' })).toBeInTheDocument();
  });

  it('has the title and the time alone on a small tile, and no bout while it is behind the feed', () => {
    expect(band(ufcCard('gap'), tileSize(340, 191)).querySelector('.held')).toBeNull();
    cleanup();
    expect(band(ufcCard('hidden')).querySelector('.held')).toBeNull();
  });

  it('says when it is back wherever the state is in words', () => {
    render(<SituationBar game={ufcCard('gap')} />);
    expect(screen.getByText('Intermission · back when the next bout starts')).toBeInTheDocument();
    // In a bout the round and the clock are elsewhere, and there is no field to draw.
    const { container } = render(<SituationBar game={ufcCard('round')} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('a card that is over', () => {
  const show = (g: GameView) => {
    render(
      <FinalCard
        tile={cardTile(off('final'))}
        game={g}
        size={big}
        now={NOW}
        soundBack={false}
        onKeep={noop}
        onRemove={noop}
      />,
    );
    return document.querySelector<HTMLElement>('.ov')!;
  };
  const side = (el: HTMLElement, which: 'a' | 'h') => el.querySelector<HTMLElement>(`.fside.${which}`)!;

  it('has the winner in place of a margin, and both names without a number', () => {
    const el = show(ufcCard('final'));
    expect(el).toHaveTextContent('Alder won');
    expect(el).toHaveAccessibleName(
      'Tile 7 final: UFC 900: Alder vs. Marchetti, Alder won · KO/TKO · R4 3:41',
    );
    expect(side(el, 'a')).toHaveClass('card', 'win');
    expect(side(el, 'a')).toHaveTextContent('Alder');
    expect(side(el, 'h')).toHaveClass('card', 'lose');
    expect(el.querySelector('.sc')).toBeNull();
    expect(el).not.toHaveTextContent(/Tied| by /);
  });

  it('has no winner when the feed names none', () => {
    const g = ufcCard('final');
    const bouts = g.fightCard!.bouts.map((b) =>
      b.billing === 'main' ? { ...b, result: { method: 'decision' as const, round: 5, atSecs: 300 } } : b,
    );
    const el = show({ ...g, fightCard: { ...g.fightCard!, bouts } });
    expect(el).toHaveTextContent('Draw or no contest');
    expect(el.querySelector('.fside.win')).toBeNull();
  });
});

describe('a card in the desktop’s lists', () => {
  const item = (g: GameView) => {
    const { container, unmount } = render(<Ticker games={[g]} featuredGame={null} />);
    const row = container.querySelector('.tk')!;
    const text = [...row.querySelectorAll('.tk-t, .tk-m > *')].map((el) => el.textContent?.trim());
    unmount();
    return text;
  };

  it.each<[CardMoment, string[]]>([
    ['round', ['Okonkwo', 'Carvalho', 'R2 3:14', 'UFC 900']],
    ['gap', ['Lindqvist', 'Papadimitriou', 'Up next', 'Intermission', 'UFC 900']],
    ['final', ['Alder', 'Marchetti', 'Alder won', 'Final', 'UFC 900']],
  ])('%s: the ticker has the bout and the card it is on, with no score', (moment, words) => {
    expect(item(ufcCard(moment))).toEqual(words);
  });

  it('the Director lists it by its own name', () => {
    const snap = snapshot();
    const row = {
      ...snap.scores[0]!,
      tile: 6,
      gameId: 'demo-ufc',
      matchup: 'UFC 900',
      score: 60,
      reason: 'championship_rounds' as const,
      reasonText: 'Live — Alder vs. Marchetti championship rounds',
      breakdown: breakdown(60),
    };
    render(
      <Rail
        now={snap.now}
        scores={[row]}
        featured={6}
        news={[]}
        tiles={[cardTile()]}
        games={[ufcCard('title')]}
        onShow={noop}
        onRemove={noop}
        onOpen={noop}
      />,
    );
    const list = screen.getByRole('heading', { name: /Director/ }).parentElement!.querySelector('ol')!;
    expect(within(list).getByRole('listitem')).toHaveAccessibleName(
      '1. UFC 900: Championship rounds, R4 2:08, score 60.0, featured',
    );
  });

  it('is its bout on the multiview’s list, and its name while it is behind the feed', () => {
    const label = (g: GameView) => {
      const { container, unmount } = render(
        <OnMultiview
          games={[g]}
          playing={[{ index: 6, gameId: g.id, sourceId: 's', label: 'Harbor 2' }]}
          onWatch={noop}
        />,
      );
      const text = container.querySelector('.lbl')!.textContent;
      expect(container.querySelector('.logos i')).toHaveTextContent('vs.');
      unmount();
      return text;
    };
    expect(label(ufcCard('round'))).toBe('R2 3:14 · Okonkwo vs. Carvalho');
    expect(label(ufcCard('hidden'))).toBe('UFC 900');
  });

  it('can be picked to take another tile’s place', () => {
    const onPick = vi.fn();
    render(
      <SwapPicker
        tile={tile(0, 'g1')}
        game={game('g1')}
        tiles={[tile(0, 'g1')]}
        games={[game('g1'), ufcCard('round')]}
        visible={[0]}
        liveOnly={false}
        anchor={null}
        onPick={onPick}
        onRemove={noop}
        onClose={noop}
      />,
    );
    const row = screen.getByRole('menuitem', { name: /^UFC 900/ });
    expect(row).toHaveTextContent('Okonkwo vs. Carvalho · R2 3:14');
    expect(row).not.toHaveTextContent('0–0');
    row.click();
    expect(onPick).toHaveBeenCalledExactlyOnceWith({ gameId: 'demo-ufc' });
  });
});
