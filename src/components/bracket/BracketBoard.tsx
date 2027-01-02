import { type ReactNode } from 'react';
import {
  BRACKET_TEXT as TEXT,
  matchupName,
  matchupPhase,
  matchupStatus,
  nextPlace,
  roundLines,
  seriesPoints,
  slotName,
} from '../../lib/bracket';
import { canShow } from '../../lib/moments';
import { PLAYOFF_TEXT } from '../../lib/playoffs';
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
  /** Nothing of it is on a schedule, so no game says that it is not (ez-091). */
  projected?: boolean;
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
  const series = rounds.some((r) => r.matchups.some((m) => m.series));
  return (
    <div
      className="bk-tree"
      data-series={series ? '' : undefined}
      style={{ ['--bk-rounds' as string]: rounds.length }}
    >
      {rounds.map((round, i) => (
        <section
          key={round.name}
          className="bk-round"
          aria-label={round.name}
          data-current={i === bracket.current ? '' : undefined}
        >
          <h3 aria-hidden="true">
            {round.name}
            {/* In every column, so they stay level. */}
            {series ? <small>{PLAYOFF_TEXT.bestOf(bestOf(round))}</small> : null}
          </h3>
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

function bestOf({ matchups }: BracketRound): number {
  return matchups[0]?.series?.bestOf ?? 1;
}

/**
 * One round as a list, where there is no room for the tree. Each game says where its winner goes. A
 * round of two conferences or four regions has a list for each.
 */
export function BracketRoundList({
  bracket,
  round,
  ...shared
}: Shared & { bracket: BracketView; round: BracketRound }) {
  const groups = [...new Set(round.matchups.map((m) => m.group))];
  const goesTo = (m: BracketMatchup) => nextPlace(bracket, m);
  const length = bestOf(round) > 1 ? <p className="bk-length">{PLAYOFF_TEXT.bestOf(bestOf(round))}</p> : null;
  if (!groups[0]) {
    return (
      <>
        {length}
        <Matchups round={round} goesTo={goesTo} {...shared} />
      </>
    );
  }
  return (
    <>
      {length}
      {groups.map((group) => (
        <section key={group} className="bk-group" aria-label={group}>
          <h3 aria-hidden="true">{group}</h3>
          <Matchups
            round={{ ...round, matchups: round.matchups.filter((m) => m.group === group) }}
            goesTo={goesTo}
            grouped
            {...shared}
          />
        </section>
      ))}
    </>
  );
}

function Matchups({
  round,
  goesTo,
  ...shared
}: Shared & {
  round: BracketRound;
  short?: boolean;
  /** Under a heading that names the group. */
  grouped?: boolean;
  goesTo?: (m: BracketMatchup) => string | null;
}) {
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
  projected = false,
  short = false,
  grouped = false,
  goesTo,
}: Shared & {
  m: BracketMatchup;
  round: BracketRound;
  short?: boolean;
  grouped?: boolean;
  goesTo: string | null;
}) {
  const phase = matchupPhase(m);
  const place = [grouped ? null : m.group, m.site].filter(Boolean).join(' · ');
  // A game the board does not have at the moment has no page to open.
  const game = games.find((g) => g.id === m.gameId);
  const body = (
    <>
      {projected ? (
        place && <span className="bk-head">{place}</span>
      ) : (
        <span className="bk-head">
          <b data-phase={phase}>
            {phase === 'live' ? <i aria-hidden="true" /> : null}
            {matchupStatus(m, now, short)}
          </b>
          {place ? <span className="bk-site">{place}</span> : null}
        </span>
      )}
      {m.slots.map((s, i) => (
        <Slot key={i} s={s} short={short} lost={!s.won && m.slots.some((other) => other.won)} />
      ))}
    </>
  );
  const channels = phase === 'final' || short ? '' : (m.broadcasts ?? []).join(', ');
  const watch = game && phase === 'live' && canShow(game, isOpen(game.id)) ? game : null;
  const foot = [seriesPoints(m), channels, goesTo ? TEXT.goesTo(goesTo) : null].filter(Boolean);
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
      <span className="bk-seed" data-label={s.label ? '' : undefined}>
        {s.label ?? s.seed}
      </span>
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
