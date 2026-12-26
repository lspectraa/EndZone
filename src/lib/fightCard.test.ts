import { describe, expect, it } from 'vitest';
import type { CardMoment } from '../bridge/demoCard';
import coreCard from '../test/fightCard.json';
import { game, pflCard, ufcCard } from '../test/fixtures';
import type { Bout, FightCard, GameView } from '../types';
import {
  boutLines,
  boutName,
  boutNow,
  boutTag,
  cardParts,
  cardPlace,
  cardProgress,
  cardReason,
  cardSlot,
  lastResult,
  recordsNow,
  resultWho,
  sidesNow,
  slotLine,
  starTeams,
  versus,
  winnerSide,
} from './fightCard';

/** A card as the core sends it. A core test (`fight.rs`) reads the same file. */
const SENT = coreCard as unknown as FightCard;

const sideNames = (g: GameView) => {
  const { away, home } = sidesNow(g);
  return [away.shortName, home.shortName];
};
/** The same card with one of its bouts changed. */
const withBout = (g: GameView, at: number, over: Partial<Bout>): GameView => ({
  ...g,
  fightCard: { ...g.fightCard!, bouts: g.fightCard!.bouts.map((b, i) => (i === at ? { ...b, ...over } : b)) },
});

describe('a fight card in words', () => {
  it('reads every field of the card the core sends', () => {
    const g = ufcCard('round', { situationLabel: 'Ibarra vs. Saint Clair', fightCard: SENT });
    expect(cardPlace(g)).toBe('UFC 901: Castell vs. TBD · Harborview Arena · Port Alder');
    const parts = cardParts(SENT);
    expect(parts.map((p) => [p.title, p.startsAt])).toEqual([
      ['Main card', 1798340400000],
      ['Prelims', 1798329600000],
      ['Early prelims', 1798322400000],
    ]);
    const rows = parts.flatMap((p) => p.bouts).map((b) => [boutName(b), ...Object.values(boutLines(g, b))]);
    expect(rows).toEqual([
      ['Castell vs. TBD', 'vs.', 'Main event · Title fight · Lightweight · 5\u00a0rounds'],
      ['Ibarra vs. Saint Clair', 'R2 3:14', "Co-main event · Women's Flyweight"],
      ['Marsh vs. Vale', 'R1 1:15', 'Welterweight'],
      ['Ostrow vs. Ferro', 'Draw or no contest', 'Middleweight'],
      ['Quist vs. Halloway', 'Submission · R1 3:07', "Women's Strawweight"],
      ['Lund vs. Prado', 'Called off', 'Bantamweight'],
      ['Arden vs. Tanaka', 'KO/TKO · R2 4:12', 'Flyweight'],
    ]);
    expect(recordsNow(g)).toEqual(['12-1-0', '16-3-0']);
    expect(starTeams(g).map((t) => t.id)).toEqual(
      Array.from({ length: 13 }, (_, i) => `f${i + 1}`), // everyone but "TBD"
    );
    expect(starTeams(g)[0]).toMatchObject({ name: 'Sol Arden', abbr: 'Arden', logo: /hbl\.png$/ });
    // The bout that was called off is not counted.
    expect(cardProgress(g)).toBe('Bout 5 of 6');
  });

  it.each<[CardMoment, string[], string, string, string]>([
    // Before the start, and while the stream is behind the feed, it is the main event and no more.
    ['soon', ['Alder', 'Marchetti'], '', '', ''],
    ['hidden', ['Alder', 'Marchetti'], '', '', ''],
    ['round', ['Okonkwo', 'Carvalho'], 'R2 3:14 · Okonkwo vs. Carvalho', 'Main card', 'Bout 8 of 10'],
    [
      'gap',
      ['Lindqvist', 'Papadimitriou'],
      'Up next · Lindqvist vs. Papadimitriou',
      'Co-main event',
      'Bout 9 of 10',
    ],
    [
      'walkouts',
      ['Lindqvist', 'Papadimitriou'],
      'Walkouts · Lindqvist vs. Papadimitriou',
      'Co-main event',
      'Bout 9 of 10',
    ],
    [
      'title',
      ['Alder', 'Marchetti'],
      'R4 2:08 · Alder vs. Marchetti',
      'Title fight · Championship rounds',
      'Bout 10 of 10',
    ],
    ['final', ['Alder', 'Marchetti'], 'Alder won · KO/TKO · R4 3:41', 'Title fight', 'Bout 10 of 10'],
  ])('%s: the bout it is at has the names, the clock and the reason', (moment, sides, line, why, place) => {
    const g = ufcCard(moment);
    expect(sideNames(g)).toEqual(sides);
    expect(slotLine(g)).toBe(line);
    expect(cardReason(g)).toBe(why);
    expect(cardProgress(g)).toBe(place);
  });

  it('gives nothing away while the stream is behind the feed', () => {
    const g = ufcCard('hidden');
    expect(boutNow(g)).toBeNull();
    expect(cardSlot(g)).toEqual({ lead: '', sub: '' });
    expect(boutTag(g)).toBe('');
    expect(lastResult(g)).toBeNull();
    // The fights that were announced are no secret.
    expect(recordsNow(g)).toEqual(['24-3-0', '19-5-0']);
    for (const b of g.fightCard!.bouts) expect(boutLines(g, b).lead).toBe('vs.');
  });

  it('names a prelim for what it is, and only a fourth round a championship round', () => {
    const g = ufcCard('title');
    const prelim = { ...g, fightCard: { ...g.fightCard!, at: 2 } };
    expect(boutTag(prelim)).toBe('Prelims');
    expect(cardReason(withBout(g, 9, { round: 3 }))).toBe('Title fight');
    expect(cardReason(withBout(g, 9, { round: 4, phase: 'between_rounds' }))).toBe(
      'Title fight · Championship rounds',
    );
    // The result is in: the round it ended in is no longer a reason to watch.
    expect(cardReason(withBout(g, 9, { round: 5, phase: 'over' }))).toBe('Title fight');
    expect(boutTag(withBout(g, 9, { title: false }))).toBe('Main event');
  });

  it('says who won, and never guesses', () => {
    const won = ufcCard('final');
    expect(winnerSide(won)).toBe('away');
    expect(winnerSide(ufcCard('title'))).toBeNull();
    const result = { method: 'decision', round: 5, atSecs: 300 } as const;
    const draw = withBout(won, 9, { result });
    expect(winnerSide(draw)).toBeNull();
    expect(cardSlot(draw)).toEqual({ lead: 'Draw or no contest', sub: 'Decision' });
    expect(resultWho(won.fightCard!.bouts[9]!, { ...result, winner: 1 })).toBe('Marchetti won');
    // Over, and the feed never sent a result.
    const unknown = withBout(won, 9, { result: undefined });
    expect(cardSlot(unknown)).toEqual({ lead: '', sub: 'Alder vs. Marchetti' });
    expect(boutLines(unknown, unknown.fightCard!.bouts[9]!).lead).toBe('Final');
  });

  it('is waiting for the winner between the end of a bout and its result', () => {
    const over = withBout(ufcCard('title', { clockLabel: 'Fight over' }), 9, { phase: 'over' });
    expect(boutLines(over, over.fightCard!.bouts[9]!).lead).toBe('Fight over');
    expect(slotLine(over)).toBe('Fight over · Alder vs. Marchetti');
    // The last result is of the bout before it.
    expect(lastResult(over)).toBe('Lindqvist won · Decision');
  });

  it('has a star for everyone who has been announced', () => {
    expect(starTeams(pflCard()).map((t) => t.name)).toEqual([
      'Joao Pires',
      'Dane Whitfield',
      'Marcus Teller',
      'Sofia Brandao',
      'Klara Novak',
      'Dorian Vance',
      'Emeka Adeyemi',
    ]);
  });

  it('leaves every other sport as it was', () => {
    const g = game('g');
    expect(versus(g)).toBe('at');
    expect(versus(ufcCard('round'))).toBe('vs.');
    expect(sidesNow(g)).toBe(g);
    expect(starTeams(g)).toEqual([g.away, g.home]);
    expect([recordsNow(g), cardPlace(g), cardSlot(g), boutNow(g), winnerSide(g), lastResult(g)]).toEqual(
      Array(6).fill(null),
    );
    expect([slotLine(g), boutTag(g), cardReason(g), cardProgress(g)]).toEqual(Array(4).fill(''));
  });
});
