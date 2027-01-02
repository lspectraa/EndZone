import { type ReactNode } from 'react';
import {
  BRACKET_TEXT as TEXT,
  matchupName,
  matchupPhase,
  matchupStatus,
  nextPlace,
  roundLines,
  slotName,
} from '../../lib/bracket';
import { canShow } from '../../lib/moments';
import type {
  BracketMatchup,
  BracketRound,
  BracketSlot,
  BracketView,
  DataStatus,
  GameView,
} from '../../types';
import { TeamLogo } from '../TeamLogo';

/** What a matchup can do. The same buttons the game has everywhere else. */
export interface BracketActions {
  games: readonly GameView[];
  /** The game's stream is on the multiview. */
  isOpen: (gameId: string) => boolean;
  /** Its stream is being looked up. */
  isFinding: (gameId: string) => boolean;
  /** Put the game on the multiview, or make it the main one when it is there. */
  show: (game: GameView) => void;
  /** Its page. */
  open: (game: GameView) => void;
}

interface Shared {
  now: number;
  actions: BracketActions;
  /** The game whose page the bracket was opened from. */
  from?: string | null;
}

/** The whole bracket: a column for each round, and a line from each game to the winner's next one. */
export function BracketTree({
  bracket,
  short = false,
  ...shared
}: Shared & {
  bracket: BracketView;
  /** Abbreviations in place of names, where the columns are narrow. */
  short?: boolean;
}) {
  const { rounds } = bracket;
  return (
    <div className="bk-tree" style={{ ['--bk-rounds' as string]: rounds.length }}>
      {rounds.map((round, i) => (
        <section
          key={round.name}
          className="bk-round"
          aria-label={round.name}
          data-current={i === bracket.current ? '' : undefined}
        >
          <h3 aria-hidden="true">{round.name}</h3>
          <div className="bk-col">
            <Matchups round={round} short={short} {...shared} />
            <svg className="bk-lines" viewBox="0 0 10 100" preserveAspectRatio="none" aria-hidden="true">
              {roundLines(round, rounds[i + 1]).map((l) => (
                <path
                  key={l.id}
                  d={`M0 ${l.from}H5V${l.to}H10`}
                  data-done={l.done ? '' : undefined}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
          </div>
        </section>
      ))}
    </div>
  );
}

/** One round as a list, where there is no room for the tree. Each game says where its winner goes. */
export function BracketRoundList({
  bracket,
  round,
  ...shared
}: Shared & { bracket: BracketView; round: BracketRound }) {
  return <Matchups round={round} goesTo={(m) => nextPlace(bracket, m)} {...shared} />;
}

function Matchups({
  round,
  goesTo,
  ...shared
}: Shared & { round: BracketRound; short?: boolean; goesTo?: (m: BracketMatchup) => string | null }) {
  return (
    <ul className="bk-list" role="list">
      {round.matchups.map((m) => (
        <li key={m.id}>
          <Matchup m={m} round={round} goesTo={goesTo?.(m) ?? null} {...shared} />
        </li>
      ))}
    </ul>
  );
}

function Matchup({
  m,
  round,
  now,
  actions: { games, isOpen, isFinding, show, open },
  from = null,
  short = false,
  goesTo,
}: Shared & { m: BracketMatchup; round: BracketRound; short?: boolean; goesTo: string | null }) {
  const phase = matchupPhase(m);
  // A game the board does not have at the moment has no page to open.
  const game = games.find((g) => g.id === m.gameId);
  const body = (
    <>
      <span className="bk-head">
        <b data-phase={phase}>
          {phase === 'live' ? <i aria-hidden="true" /> : null}
          {matchupStatus(m, now)}
        </b>
        {m.site ? <span className="bk-site">{m.site}</span> : null}
      </span>
      {m.slots.map((s, i) => (
        <Slot key={i} s={s} short={short} lost={!s.won && m.slots.some((other) => other.won)} />
      ))}
    </>
  );
  const channels = phase === 'final' || short ? '' : (m.broadcasts ?? []).join(', ');
  const watch = game && phase === 'live' && canShow(game, isOpen(game.id)) ? game : null;
  const foot = [channels, goesTo ? TEXT.goesTo(goesTo) : null].filter(Boolean);
  return (
    <article
      className="bk-m"
      data-phase={phase}
      data-from={from != null && m.gameId === from ? '' : undefined}
    >
      {game ? (
        <button
          type="button"
          className="bk-open"
          aria-label={matchupName(m, round, now)}
          onClick={() => open(game)}
        >
          {body}
        </button>
      ) : (
        <div className="bk-open">{body}</div>
      )}
      {foot.length > 0 || watch ? (
        <div className="bk-foot">
          <p>{foot.join(' · ')}</p>
          {watch ? (
            <button
              type="button"
              className="bk-watch"
              disabled={isFinding(watch.id)}
              aria-label={`${watchText(watch, isOpen, isFinding)}: ${m.slots.map((s) => slotName(s)).join(', ')}`}
              onClick={() => show(watch)}
            >
              {watchText(watch, isOpen, isFinding)}
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function watchText(
  { id }: GameView,
  isOpen: BracketActions['isOpen'],
  isFinding: BracketActions['isFinding'],
) {
  return isFinding(id) ? TEXT.finding : isOpen(id) ? TEXT.watching : TEXT.watch;
}

function Slot({ s, short, lost }: { s: BracketSlot; short: boolean; lost: boolean }) {
  return (
    <span className="bk-slot" data-won={s.won ? '' : undefined} data-lost={lost ? '' : undefined}>
      <span className="bk-seed">{s.seed}</span>
      {s.team ? <TeamLogo team={s.team} size={short ? 18 : 22} /> : <span className="bk-noteam" />}
      <span className={s.team ? 'bk-name' : 'bk-name is-open'}>{slotName(s, short)}</span>
      {s.score != null ? <span className="bk-score">{s.score}</span> : null}
    </span>
  );
}

/** In place of a bracket when there is none, with what the data feed says when it has trouble. */
export function NoBracket({ status = null }: { status?: DataStatus | null }) {
  return (
    <div className="bk-none" role="status">
      <p>
        <b>{TEXT.none}</b>
      </p>
      <p>{status ? `${status.title}. ${status.message}` : TEXT.noneWhy}</p>
    </div>
  );
}

/** A line above the bracket: what is not known yet, or that the scores on it may be old. */
export function BracketNotes({
  note,
  status,
}: {
  note: string | null;
  status: DataStatus | null;
}): ReactNode {
  if (!note && !status) return null;
  return (
    <div className="bk-notes" role="status">
      {status ? <p>{`${status.title}. ${status.message}`}</p> : null}
      {note ? <p>{note}</p> : null}
    </div>
  );
}
