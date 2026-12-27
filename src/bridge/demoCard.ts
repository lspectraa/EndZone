import type {
  Bout,
  BoutResult,
  CardSegment,
  FightCard,
  Fighter,
  GameView,
  ReasonId,
  TileScore,
} from '../types';

/**
 * Two made-up fight cards for the browser preview (`?mma=round`, ez-038): a UFC card in the moment the
 * switch names, and a PFL card later on. The shape and the clock's words are the core's (`fight.rs`,
 * `engine.rs`). Every fighter is fictional. Only the preview uses it. The app reads the feed.
 */

/** `soon`: not started. `hidden`: the stream is behind the feed. `gap`: between two bouts. */
export const CARD_MOMENTS = ['soon', 'hidden', 'walkouts', 'round', 'gap', 'title', 'final'] as const;
export type CardMoment = (typeof CARD_MOMENTS)[number];

const HOUR = 60 * 60 * 1000;

/** Two fighters with their records, and the weight. */
type Row = readonly [string, string, string, string, string];
/** The biggest bout first, the way a poster lists them. */
type Rows = Readonly<Record<'main' | 'prelims', readonly Row[]>>;

const UFC: Rows = {
  main: [
    ['Rio Alder', '24-3-0', 'Luca Marchetti', '19-5-0', 'Lightweight'],
    ['Tomas Lindqvist', '17-4-1', 'Nikos Papadimitriou', '21-6-0', 'Middleweight'],
    ['Maya Okonkwo', '11-2-0', 'Ines Carvalho', '13-4-0', "Women's Flyweight"],
    ['Jonah Pike', '15-5-0', 'Kenji Morita', '18-7-1', 'Bantamweight'],
    ['Cole Brandt', '12-3-0', 'Idris Halloran', '14-2-0', 'Welterweight'],
  ],
  prelims: [
    ['Mateo Salcedo', '10-2-0', 'Viktor Dahl', '16-6-0', 'Featherweight'],
    ['Priya Nair', '9-1-0', 'Hana Kowal', '8-3-0', "Women's Strawweight"],
    ['Eli Navarro', '13-6-0', 'Sione Tuala', '11-4-0', 'Light Heavyweight'],
    ['Owen Radcliffe', '8-0-0', 'Bruno Castilho', '20-9-0', 'Flyweight'],
    ['Ash Whitlock', '6-1-0', 'Rafael Duarte', '9-3-0', 'Featherweight'],
  ],
};

const PFL: Rows = {
  main: [
    ['Dorian Vance', '16-2-0', 'Emeka Adeyemi', '18-3-0', 'Welterweight'],
    ['Sofia Brandao', '12-1-0', 'Klara Novak', '10-2-0', "Women's Featherweight"],
    ['Marcus Teller', '14-5-0', 'TBD', '', 'Heavyweight'],
  ],
  prelims: [['Joao Pires', '9-2-0', 'Dane Whitfield', '7-1-0', 'Bantamweight']],
};

/** One of each kind of result. The one with no winner is a draw. */
const RESULTS: readonly BoutResult[] = [
  { winner: 0, method: 'decision', round: 3, atSecs: 300 },
  { winner: 1, method: 'knockout', round: 2, atSecs: 252 },
  { winner: 0, method: 'submission', round: 1, atSecs: 187 },
  { method: 'decision', round: 3, atSecs: 300 },
];
const MAIN_EVENT_RESULT: BoutResult = { winner: 0, method: 'knockout', round: 4, atSecs: 221 };

/** A made-up flag in the feed's shape: a square picture with nothing above or below the flag. */
function demoFlag(name: string): string {
  const inks = ['#b3262e', '#e9e5dc', '#1d4e89', '#d9a21b', '#1f7a4d', '#e9e5dc'];
  const n = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const bands = [0, 1, 2].map((i) => {
    const box = n % 2 ? [4, 20 + i * 20, 92, 20] : [4 + i * 30.7, 20, 30.7, 60];
    const [x, y, width, height] = box;
    return `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${inks[(n + i) % inks.length]}"/>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${bands.join('')}</svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

function fighter(name: string, record: string, flags: boolean): Fighter {
  // Not announced: the feed has no id for them, so there is nothing to star.
  if (name === 'TBD') return { id: '', name, lastName: name };
  return {
    id: name.toLowerCase().replace(' ', '-'),
    name,
    lastName: name.slice(name.indexOf(' ') + 1),
    record,
    ...(flags ? { flag: demoFlag(name) } : {}),
  };
}

/** Every bout, in the order they are fought. None of them has started. */
function boutsOf(rows: Rows, startsAt: number, flags: boolean): Bout[] {
  const part = (segment: CardSegment, list: readonly Row[], from: number): Bout[] =>
    list.map(([a, aRecord, b, bRecord, weight]) => ({
      id: `${a} ${b}`,
      segment,
      fighters: [fighter(a, aRecord, flags), fighter(b, bRecord, flags)],
      weight,
      rounds: 3,
      startsAt: from,
      phase: 'scheduled',
      round: 0,
      clockSecs: 0,
    }));
  const [main, coMain, ...rest] = part('main', rows.main, startsAt + 2 * HOUR);
  return [
    { ...main!, billing: 'main' as const, rounds: 5 },
    { ...coMain!, billing: 'co_main' as const },
    ...rest,
    ...part('prelims', rows.prelims, startsAt),
  ].reverse();
}

/** A card before its start. */
function cardGame(
  promotion: FightCard['promotion'],
  name: string,
  startsAt: number,
  bouts: Bout[],
): GameView {
  const league = promotion.toUpperCase();
  const side = (f: Fighter): GameView['away'] => ({
    id: f.id,
    abbr: f.lastName,
    name: f.name,
    shortName: f.lastName,
    color: '#8b95a7',
    colorMissing: true,
    rank: null,
    conference: league,
    logo: f.flag,
  });
  const [away, home] = bouts[bouts.length - 1]!.fighters;
  return {
    id: `demo-${promotion}`,
    sport: 'mma',
    league,
    away: side(away),
    home: side(home),
    awayScore: 0,
    homeScore: 0,
    status: 'scheduled',
    period: 0,
    clockSecs: 0,
    clockLabel: 'PRE',
    situationLabel: '',
    possession: null,
    homeWp: null,
    redZone: false,
    breakState: 'live',
    startsAt,
    broadcasts: [promotion === 'ufc' ? 'Harbor 2' : 'Pine Network'],
    fightCard: {
      promotion,
      name,
      shortName: name.slice(0, name.indexOf(':')),
      venue: 'Harborview Arena · Port Alder',
      bouts,
      at: 0,
    },
  };
}

/** The card once it is on: `over` bouts are done, and the next one is as `bout` says. */
function started(game: GameView, over: number, clockLabel: string, bout: Partial<Bout>): GameView {
  const card = game.fightCard!;
  const bouts = card.bouts.map((b, i): Bout => {
    if (i === over) return { ...b, ...bout };
    if (i > over) return b;
    const result = b.billing === 'main' ? MAIN_EVENT_RESULT : RESULTS[i % RESULTS.length]!;
    return { ...b, phase: 'over', round: result.round, result };
  });
  const final = over === bouts.length;
  const at = final ? over - 1 : over;
  const [a, b] = bouts[at]!.fighters;
  return {
    ...game,
    status: final ? 'final' : 'in_progress',
    breakState: final ? 'final' : 'live',
    period: bout.round ?? 0,
    clockSecs: bout.clockSecs ?? 0,
    clockLabel,
    situationLabel: final ? '' : `${a.lastName} vs. ${b.lastName}`,
    fightCard: { ...card, bouts, at },
  };
}

function atMoment(game: GameView, moment: CardMoment): GameView {
  const card = game.fightCard!;
  const total = card.bouts.length;
  switch (moment) {
    case 'soon':
      return game;
    case 'hidden':
      return {
        ...game,
        status: 'in_progress',
        clockLabel: '',
        scorePending: true,
        fightCard: { ...card, at: undefined },
      };
    case 'round':
      return started(game, total - 3, 'R2 3:14', { phase: 'in_round', round: 2, clockSecs: 194 });
    case 'gap':
      return {
        ...started(game, total - 2, 'Up next', {}),
        status: 'intermission',
        breakState: 'intermission',
      };
    case 'walkouts':
      return started(game, total - 2, 'Walkouts', { phase: 'walkouts' });
    case 'title':
      return started(game, total - 1, 'R4 2:08', { phase: 'in_round', round: 4, clockSecs: 128 });
    case 'final':
      return started(game, total, 'FINAL', {});
  }
}

/** The core's tag for the bout that is drawn (`championship.rs`): the main event before the card is on. */
function withTitleTag(game: GameView): GameView {
  const card = game.fightCard!;
  const at = game.status === 'scheduled' ? undefined : card.at;
  const bout = card.bouts[at ?? card.bouts.length - 1];
  return bout?.title ? { ...game, champLabel: 'TITLE BOUT' } : game;
}

/** The UFC card at `moment`, and the PFL card. `flags` gives every fighter a made-up flag. */
export function demoCards(moment: CardMoment, now: number, flags: boolean): [GameView, GameView] {
  const start = moment === 'soon' ? now + 1.5 * HOUR : now - 4 * HOUR;
  const bouts = boutsOf(UFC, start, flags);
  // The belt is on the line in the main event.
  bouts[bouts.length - 1]!.title = true;
  const later = now + 5 * HOUR;
  return [
    withTitleTag(atMoment(cardGame('ufc', 'UFC 900: Alder vs. Marchetti', start, bouts), moment)),
    cardGame('pfl', 'PFL Port Alder: Vance vs. Adeyemi', later, boutsOf(PFL, later, flags)),
  ];
}

/** The core's numbers (`FightRules`) for the bout each moment is at. Without one the card is off the list. */
const DIRECTOR: Readonly<Partial<Record<CardMoment, readonly [number, ReasonId, string]>>> = {
  hidden: [18, 'fight_on', 'fight on'],
  walkouts: [5, 'walkouts', 'walkouts'],
  round: [18, 'fight_on', 'fight on'],
  title: [60, 'championship_rounds', 'championship rounds'],
};

/** The Director's rows with the card's in place of the recorded game's on `tile`, best first. */
export function demoCardScores(
  rows: readonly TileScore[],
  tile: number,
  card: GameView,
  moment: CardMoment,
): TileScore[] {
  const on = DIRECTOR[moment];
  const [score, reason, words] = on ?? [0, 'best_available' as const, 'best available'];
  return rows
    .map((row): TileScore => {
      if (row.tile !== tile) return row;
      return {
        ...row,
        gameId: card.id,
        matchup: card.fightCard?.shortName ?? row.matchup,
        score,
        reason,
        reasonText: `Live — ${card.situationLabel} ${words}`,
        content: 'live_gameplay',
        excluded: !on,
        breakState: card.breakState,
        breakdown: {
          ...row.breakdown,
          situation: score,
          liveness: 1,
          content: 1,
          upsetRanked: 0,
          imminent: 0,
          total: score,
        },
      };
    })
    .sort((a, b) => Number(a.excluded) - Number(b.excluded) || b.score - a.score);
}
