import type { Bout, GameView } from '../../types';
import type { FavoriteTeam } from '../../lib/favorites';
import { boutLines, boutNow, cardParts, cardSlot, CARD_TEXT, type CardPart } from '../../lib/fightCard';
import { kickoffLabel } from '../../lib/format';
import { TeamLogo } from '../TeamLogo';
import { matchName, sportIdOf, Star, starred } from './bits';
import { PageSection } from './MatchupSections';

/**
 * What an MMA card draws on the desktop and the phone (ez-038): the lines in place of the score, and
 * its bouts on the game page. The words are from `lib/fightCard.ts`.
 */

/** Where a score would go: the round and the clock, over the two in the bout. */
export function CardSlot({ game, className }: { game: GameView; className: string }) {
  const slot = cardSlot(game);
  if (!slot || !(slot.lead || slot.sub)) return null;
  return (
    <p className={className} data-over={game.status === 'final' ? '' : undefined}>
      {slot.lead ? <b>{slot.lead}</b> : null}
      {slot.sub ? <span>{slot.sub}</span> : null}
    </p>
  );
}

interface StarProps {
  favorites?: readonly FavoriteTeam[];
  /** Without it the names have no stars. */
  onToggleTeam?: (team: FavoriteTeam) => void;
}

/** One bout: a fighter on each side with a record, and what is going on between them. */
function BoutRow({
  game,
  bout,
  mark = 22,
  favorites = [],
  onToggleTeam,
}: { game: GameView; bout: Bout; mark?: number } & StarProps) {
  const { lead, sub } = boutLines(game, bout);
  const sportId = sportIdOf(game);
  const now = game.status !== 'final' && bout === boutNow(game);
  const winner = bout.result?.winner;
  return (
    <li
      className="fc-bout"
      data-phase={bout.phase}
      aria-current={now ? 'true' : undefined}
      data-billing={bout.billing}
    >
      {bout.fighters.map((f, i) => {
        const team = { id: f.id, name: f.name, abbr: f.lastName, color: game.away.color, logo: f.flag };
        return (
          <div
            key={i === 0 ? 'away' : 'home'}
            className="fc-f"
            data-side={i === 0 ? 'away' : 'home'}
            data-lost={winner != null && winner !== i ? '' : undefined}
          >
            <TeamLogo team={team} size={mark} />
            <p>
              <b>{f.name}</b>
              {f.record ? <small>{f.record}</small> : null}
            </p>
            {winner === i ? (
              <b className="mu-chip" data-r="W">
                <span aria-hidden="true">W</span>
                <span className="sr-only">Won</span>
              </b>
            ) : null}
            {onToggleTeam ? (
              <Star
                team={{ ...game.away, ...team }}
                sportId={sportId}
                on={starred(favorites, sportId, f.id)}
                onToggle={onToggleTeam}
                padStop
              />
            ) : null}
          </div>
        );
      })}
      <p className="fc-mid">
        <b>{lead}</b>
        {/* It wraps, and a line never starts with a dot. */}
        {sub ? <small>{sub.replace(/ · /g, '\u00a0· ')}</small> : null}
      </p>
    </li>
  );
}

/** "8:00 PM · 5 bouts": when this part of the card starts, and how long it is. */
function partMeta(part: CardPart, now: number): string {
  const count = `${part.bouts.length} ${part.bouts.length === 1 ? 'bout' : 'bouts'}`;
  return part.startsAt == null ? count : `${kickoffLabel(part.startsAt, now)} · ${count}`;
}

/** One part of the card on the game page, the biggest bout on top. */
export function CardSection({
  game,
  part,
  now,
  ...stars
}: { game: GameView; part: CardPart; now: number } & StarProps) {
  return (
    <PageSection title={part.title} meta={partMeta(part, now)} className="fc">
      <ul>
        {part.bouts.map((bout) => (
          <BoutRow key={bout.id} game={game} bout={bout} {...stars} />
        ))}
      </ul>
    </PageSection>
  );
}

/** Every part of the card, in the order it is billed. */
export function cardSections(game: GameView, now: number, stars: StarProps) {
  if (!game.fightCard) return [];
  return cardParts(game.fightCard).map((part) => (
    <CardSection key={part.segment} game={game} part={part} now={now} {...stars} />
  ));
}

/** Under the top event: the main card, and the way to the rest. */
export function CardSummary({
  game,
  phone = false,
  onOpen,
}: {
  game: GameView;
  phone?: boolean;
  onOpen?: () => void;
}) {
  const part = game.fightCard ? cardParts(game.fightCard)[0] : null;
  if (!part) return null;
  return (
    <div className={`fc fc-sum${phone ? ' mob' : ''}`}>
      <h3 className="mu-h">{part.title}</h3>
      <ul>
        {part.bouts.map((bout) => (
          <BoutRow key={bout.id} game={game} bout={bout} mark={phone ? 20 : 22} />
        ))}
      </ul>
      {onOpen ? (
        <button type="button" className="fbtn sm mu-open" onClick={onOpen}>
          {CARD_TEXT.open}
          <span className="sr-only">: {matchName(game)}</span>
        </button>
      ) : null}
    </div>
  );
}
