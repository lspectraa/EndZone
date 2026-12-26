import type { Bout, BoutResult, CardSegment, FightCard, Fighter, GameView, Team } from '../types';
import { mmss } from './format';

/**
 * MMA on the screen (ez-038). ADR-018: a card is one game with no score, so a place that draws "X at
 * Y" and two numbers asks here what a card has instead: the bout it is at, its round and its clock. The
 * core decides all of that (`crates/endzone-core/src/fight.rs`); this file only puts it in words. See
 * docs/adrs/018-fight-cards.md.
 */

/** The words the screens share. */
export const CARD_TEXT = {
  versus: 'vs.',
  mainEvent: 'Main event',
  coMain: 'Co-main event',
  title: 'Title fight',
  championship: 'Championship rounds',
  /** The feed has no winner for either, and does not say which it was. */
  noWinner: 'Draw or no contest',
  winner: 'Winner',
  calledOff: 'Called off',
  final: 'Final',
  /** After "Intermission": the Director is back at the first round, not at the walkouts. */
  back: 'back when the next bout starts',
  /** In place of the line about the score, while the stream is behind the feed. */
  hidden: 'The bouts show here once your stream catches up.',
  /** Opens the card's page. */
  open: 'Full card',
  /** Before the names of the next bout, while none is on. */
  next: 'next:',
} as const;

const SEGMENT_TITLES: Readonly<Record<CardSegment, string>> = {
  main: 'Main card',
  prelims: 'Prelims',
  early_prelims: 'Early prelims',
};

const METHODS: Readonly<Record<NonNullable<BoutResult['method']>, string>> = {
  submission: 'Submission',
  knockout: 'KO/TKO',
  decision: 'Decision',
};

const dots = (parts: readonly (string | null | undefined)[]): string => parts.filter(Boolean).join(' · ');

/** Between two names: a team plays at another, a fighter meets one. */
export function versus(g: GameView): string {
  return g.fightCard ? CARD_TEXT.versus : 'at';
}

/** "Allen vs. Costa". */
export function boutName({ fighters: [a, b] }: Bout): string {
  return `${a.lastName} ${CARD_TEXT.versus} ${b.lastName}`;
}

/**
 * The bout a card that has started is at: the one that is on, else the next one, else (all over) the
 * main event. Null before the card starts and while the stream is behind the feed.
 */
export function boutNow(g: GameView): Bout | null {
  const card = g.fightCard;
  if (card?.at == null || g.status === 'scheduled' || g.status === 'postponed') return null;
  return card.bouts[card.at] ?? null;
}

/** The bout a card is sold on: the last one that has not been called off. */
export function mainEvent(card: FightCard): Bout | null {
  return card.bouts.find((b) => b.billing === 'main') ?? null;
}

function fighterSide(f: Fighter, team: Team): Team {
  return { ...team, id: f.id, name: f.name, abbr: f.lastName, shortName: f.lastName, logo: f.flag };
}

/**
 * The two sides to draw. A card's own are its main event's. Once it is on they are the two in the
 * bout it is at, because the round and the clock between them belong to that bout.
 */
export function sidesNow(g: GameView): Pick<GameView, 'away' | 'home'> {
  const bout = boutNow(g);
  if (!bout) return g;
  const [a, b] = bout.fighters;
  return { away: fighterSide(a, g.away), home: fighterSide(b, g.home) };
}

/** Both fighters' records, in the order of `sidesNow`. Null for every other sport. */
export function recordsNow(g: GameView): (string | undefined)[] | null {
  if (!g.fightCard) return null;
  const bout = boutNow(g) ?? mainEvent(g.fightCard);
  return bout ? bout.fighters.map((f) => f.record) : null;
}

/** The card's own name and where it is. Null for every other sport. */
export function cardPlace(g: GameView): string | null {
  return g.fightCard ? dots([g.fightCard.name, g.fightCard.venue]) : null;
}

/** "KO/TKO · R2 4:12", "Decision". A stoppage has its round and the time into it. */
export function resultHow({ method, round, atSecs }: BoutResult): string {
  return dots([method && METHODS[method], method === 'decision' ? null : `R${round} ${mmss(atSecs)}`]);
}

/** "Rodriguez won". */
export function resultWho(b: Bout, r: BoutResult): string {
  const winner = r.winner == null ? null : b.fighters[r.winner];
  return winner ? `${winner.lastName} won` : CARD_TEXT.noWinner;
}

/** Two short lines, the first one set larger. */
export interface CardLines {
  /** "R2 3:14", "Walkouts", "Up next", "Rodriguez won". */
  lead: string;
  /** "Allen vs. Costa", or how the main event ended. */
  sub: string;
}

/**
 * In place of the score: where the bout is, and whose it is. Null for every other sport. Both lines
 * are empty before the card starts and while the stream is behind the feed.
 */
export function cardSlot(g: GameView): CardLines | null {
  if (!g.fightCard) return null;
  const bout = boutNow(g);
  if (!bout) return { lead: '', sub: '' };
  if (g.status !== 'final') return { lead: g.clockLabel, sub: g.situationLabel };
  if (!bout.result) return { lead: '', sub: boutName(bout) };
  return { lead: resultWho(bout, bout.result), sub: resultHow(bout.result) };
}

/** The same on one line: "R2 3:14 · Allen vs. Costa". Empty for every other sport. */
export function slotLine(g: GameView): string {
  const slot = cardSlot(g);
  return slot ? dots([slot.lead, slot.sub]) : '';
}

/** The side that won the main event of a finished card. */
export function winnerSide(g: GameView): 'away' | 'home' | null {
  const winner = g.status === 'final' ? boutNow(g)?.result?.winner : null;
  return winner == null ? null : winner === 0 ? 'away' : 'home';
}

function billing(b: Bout): string | null {
  if (b.billing === 'main') return CARD_TEXT.mainEvent;
  return b.billing === 'co_main' ? CARD_TEXT.coMain : null;
}

/** What kind of bout it is: "Main event · Title fight · Lightweight". */
export function boutKind(b: Bout): string {
  return dots([billing(b), b.title ? CARD_TEXT.title : null, b.weight]);
}

/** What the bout the card is at counts for, in a word or two: "Title fight", "Co-main event", "Prelims". */
export function boutTag(g: GameView): string {
  const bout = boutNow(g);
  if (!bout) return '';
  return bout.title ? CARD_TEXT.title : (billing(bout) ?? SEGMENT_TITLES[bout.segment]);
}

/** Why to watch it now: "Title fight · Championship rounds", "Co-main event", "Prelims". */
export function cardReason(g: GameView): string {
  const bout = boutNow(g);
  // Only a five-round bout has a fourth (`CHAMPIONSHIP_ROUND` in the core).
  const late = bout && bout.round >= 4 && (bout.phase === 'in_round' || bout.phase === 'between_rounds');
  return dots([boutTag(g), late ? CARD_TEXT.championship : null]);
}

/** "Bout 6 of 13". Bouts that were called off are not counted. */
export function cardProgress(g: GameView): string {
  const bout = boutNow(g);
  const on = (g.fightCard?.bouts ?? []).filter((b) => b.phase !== 'called_off');
  const place = bout ? on.indexOf(bout) + 1 : 0;
  return place > 0 ? `Bout ${place} of ${on.length}` : '';
}

/** The middle of a bout's row on the page: where it is or how it ended, over what kind of bout it is. */
export function boutLines(g: GameView, b: Bout): CardLines {
  const kind = boutKind(b);
  if (b.phase === 'called_off') return { lead: CARD_TEXT.calledOff, sub: kind };
  if (b.result)
    return { lead: b.result.winner == null ? CARD_TEXT.noWinner : resultHow(b.result), sub: kind };
  if (g.status !== 'final' && b === boutNow(g)) return { lead: g.clockLabel, sub: kind };
  if (b.phase === 'over') return { lead: CARD_TEXT.final, sub: kind };
  return { lead: CARD_TEXT.versus, sub: dots([kind, `${b.rounds}\u00a0rounds`]) };
}

/** "Okonkwo won · Decision": how the last bout that is over ended. Null before there is one. */
export function lastResult(g: GameView): string | null {
  const bout = [...(g.fightCard?.bouts ?? [])].reverse().find((b) => b.result);
  return bout?.result ? dots([resultWho(bout, bout.result), resultHow(bout.result)]) : null;
}

/** A part of the card as the page lists it. */
export interface CardPart {
  segment: CardSegment;
  title: string;
  startsAt: number | null;
  /** The biggest bout first. */
  bouts: Bout[];
}

/** The card the way it is billed: the main card first with the main event on top, then the prelims. */
export function cardParts(card: FightCard): CardPart[] {
  const parts: CardPart[] = [];
  for (const bout of [...card.bouts].reverse()) {
    const last = parts[parts.length - 1];
    if (last?.segment === bout.segment) last.bouts.push(bout);
    else
      parts.push({
        segment: bout.segment,
        title: SEGMENT_TITLES[bout.segment],
        startsAt: bout.startsAt ?? null,
        bouts: [bout],
      });
  }
  return parts;
}

/** Who a star can be on in this game: both teams, or everyone on the card who has been announced. */
export function starTeams(g: GameView): Pick<Team, 'id' | 'name' | 'abbr' | 'color' | 'logo'>[] {
  if (!g.fightCard) return [g.away, g.home];
  return g.fightCard.bouts
    .flatMap((b) => b.fighters)
    .filter((f) => f.id !== '')
    .map((f) => fighterSide(f, g.away));
}
