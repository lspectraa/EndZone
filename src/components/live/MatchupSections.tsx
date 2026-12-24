import { useId, type ReactNode } from 'react';
import type { FormGame, GameView, Matchup, StatRow } from '../../types';
import {
  barShare,
  hasPart,
  hasPregame,
  injuryNote,
  lineText,
  MATCHUP_TEXT as TEXT,
  pricesText,
  resultText,
  shortDay,
  spreadText,
  weatherCells,
  type GamePhase,
  type MatchupPart,
} from '../../lib/matchup';
import { matchName, teamVars } from './bits';

/**
 * The pregame matchup (ez-023): the hero's short summary and the game page's sections, for the
 * desktop and the phone. A part the feed did not send is not drawn.
 */

/**
 * One section of the game page. It takes focus, so the arrow keys and a D-pad walk the page and
 * scroll it (docs/CONTROLLER.md); there is nothing in most of them to press.
 */
export function PageSection({
  title,
  aside,
  className = '',
  children,
}: {
  title: string;
  aside?: string | null;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={`mu-sec ${className}`.trim()} tabIndex={0} aria-labelledby={id}>
      <div className="mu-top">
        <h3 className="mu-h" id={id}>
          {title}
        </h3>
        {aside ? <p>{aside}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Result({ f }: { f: FormGame }) {
  return (
    <b className="mu-chip" data-r={f.result} aria-hidden="true">
      {f.result}
    </b>
  );
}

/** Each team's last results, newest first. */
function Form({ m, game }: { m: Matchup; game: GameView }) {
  return (
    <div className="mu-pair">
      {[game.away, game.home].map((team, i) => {
        const results = m.form[i] ?? [];
        if (results.length === 0) return null;
        return (
          <div key={team.id} data-side={i === 0 ? 'away' : 'home'}>
            <h4>{team.name}</h4>
            <ul className="mu-form">
              {results.map((f, n) => (
                <li key={`${f.at ?? n}-${f.opponent ?? ''}`}>
                  <Result f={f} />
                  <span className="sr-only">{resultText(f)}</span>
                  <span className="mu-num" aria-hidden="true">
                    {f.score}
                  </span>
                  <span aria-hidden="true">{f.opponent}</span>
                  {f.at != null ? (
                    <time dateTime={new Date(f.at).toISOString()}>{shortDay(f.at)}</time>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** Which side is which, over a two-sided list. */
function Sides({ game }: { game: GameView }) {
  return (
    <p className="mu-sides" aria-hidden="true">
      <span data-side="away">{game.away.abbr}</span>
      <span data-side="home">{game.home.abbr}</span>
    </p>
  );
}

function Stats({ rows, game }: { rows: readonly StatRow[]; game: GameView }) {
  return (
    <>
      <Sides game={game} />
      <ul className="mu-stats">
        {rows.map((row) => {
          const share = barShare(row);
          return (
            <li key={row.key}>
              <b>{row.away}</b>
              <span>{row.label}</span>
              <b>{row.home}</b>
              {share != null ? (
                <span className="mu-bar" aria-hidden="true">
                  <i style={{ width: `${share}%` }} />
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Leaders({ m, game }: { m: Matchup; game: GameView }) {
  return (
    <>
      <Sides game={game} />
      <ul className="mu-leaders">
        {m.seasonLeaders.map((row) => (
          <li key={row.key}>
            <span className="mu-cat">{row.label}</span>
            {[row.away, row.home].map((l, i) => (
              <span key={i === 0 ? 'away' : 'home'}>
                {l ? (
                  <>
                    <b>{l.name}</b>
                    {l.pos ? <small> {l.pos}</small> : null} <em>{l.line}</em>
                  </>
                ) : null}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </>
  );
}

function Injuries({ m, game }: { m: Matchup; game: GameView }) {
  const lists = m.injuries;
  if (!lists) return null;
  return (
    <div className="mu-hurt">
      {[game.away, game.home].map((team, i) => {
        const list = lists[i] ?? [];
        return (
          <div key={team.id} data-side={i === 0 ? 'away' : 'home'}>
            <h4>{team.name}</h4>
            {list.length === 0 ? (
              <p>{TEXT.noInjuries}</p>
            ) : (
              <ul>
                {list.map((p) => {
                  const note = injuryNote(p);
                  return (
                    <li key={`${p.name}-${note}`}>
                      <span>
                        <b>{p.name}</b>
                        {note ? <small> {note}</small> : null}
                      </span>
                      <em>{p.status}</em>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** A short list of facts: label, then value. Rows with no value are left out. */
function Facts({ rows }: { rows: readonly (readonly [string, string | null])[] }) {
  return (
    <dl className="mu-facts">
      {rows.map(([label, value]) =>
        value ? (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}

function Part({ part, m, game, phase }: { part: MatchupPart; m: Matchup; game: GameView; phase: GamePhase }) {
  if (!hasPart(m, part)) return null;
  switch (part) {
    case 'form':
      return (
        <PageSection title={TEXT.form}>
          <Form m={m} game={game} />
        </PageSection>
      );
    case 'stats':
      return (
        <PageSection title={TEXT.stats}>
          <Stats rows={m.seasonStats} game={game} />
        </PageSection>
      );
    case 'leaders':
      return (
        <PageSection title={TEXT.leaders}>
          <Leaders m={m} game={game} />
        </PageSection>
      );
    case 'injuries':
      return (
        <PageSection title={TEXT.injuries}>
          <Injuries m={m} game={game} />
        </PageSection>
      );
    case 'line':
      return m.line ? (
        <PageSection title={phase === 'pregame' ? TEXT.line : TEXT.lineBefore} aside={m.line.source}>
          <Facts
            rows={[
              [TEXT.spread, spreadText(m.line, game)],
              [TEXT.total, m.line.total == null ? null : String(m.line.total)],
              [TEXT.prices, pricesText(m.line, game)],
            ]}
          />
        </PageSection>
      ) : null;
    case 'weather':
      return m.weather ? (
        <PageSection title={TEXT.weather}>
          <ul className="mu-wx">
            {weatherCells(m.weather).map((cell) => (
              <li key={cell}>{cell}</li>
            ))}
          </ul>
        </PageSection>
      ) : null;
    case 'series':
      return m.series ? (
        <PageSection title={m.series.label}>
          <p className="mu-text">{m.series.text}</p>
        </PageSection>
      ) : null;
    default: {
      const never: never = part;
      return never;
    }
  }
}

/** The matchup's sections for one column of the page (`PAGE_PARTS`). */
export function MatchupParts({
  parts,
  matchup,
  game,
  phase,
}: {
  parts: readonly MatchupPart[];
  matchup: Matchup | null | undefined;
  game: GameView;
  phase: GamePhase;
}) {
  if (!matchup) return null;
  return parts.map((part) => <Part key={part} part={part} m={matchup} game={game} phase={phase} />);
}

/** Season stat rows in the hero's summary. */
const SUMMARY_STATS = { desktop: 5, phone: 3 } as const;
/** Injured players named for each team in the hero's summary; the rest are counted. */
const SUMMARY_INJURIES = 2;

/** "Pat Placeholder Questionable, Drew Demo Out +3". */
function injuryLine(list: NonNullable<Matchup['injuries']>[number]): string {
  if (list.length === 0) return TEXT.noInjuries;
  const named = list.slice(0, SUMMARY_INJURIES).map((p) => `${p.name} (${p.status})`);
  const more = list.length - named.length;
  return more > 0 ? `${named.join(', ')} +${more}` : named.join(', ');
}

/** The short pregame summary on the top event, before it starts. */
export function MatchupSummary({
  game,
  matchup: m,
  phone = false,
  onOpen,
}: {
  game: GameView;
  matchup: Matchup | null | undefined;
  phone?: boolean;
  /** Opens the game page, where the rest is. */
  onOpen?: () => void;
}) {
  if (!hasPregame(m)) return null;
  const teams = [game.away, game.home];
  const line = m.line ? lineText(m.line, game) : null;
  const weather = m.weather ? weatherCells(m.weather).join(' · ') : null;
  const rows = m.seasonStats.slice(0, phone ? SUMMARY_STATS.phone : SUMMARY_STATS.desktop);
  return (
    <div className={`mu-sum${phone ? ' mob' : ''}`} style={teamVars(game)}>
      {hasPart(m, 'form') ? (
        <div className="mu-col">
          <h3 className="mu-h">{TEXT.form}</h3>
          {teams.map((team, i) => {
            const results = m.form[i] ?? [];
            const last = results[0];
            return results.length === 0 ? null : (
              <div key={team.id} className="mu-strip">
                <b>{team.abbr}</b>
                <span className="mu-chips" role="img" aria-label={results.map(resultText).join(', ')}>
                  {results.map((f, n) => (
                    <Result key={`${f.at ?? n}-${f.opponent ?? ''}`} f={f} />
                  ))}
                </span>
                {last && !phone ? (
                  <small aria-hidden="true">{[last.score, last.opponent].filter(Boolean).join(' ')}</small>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
      {rows.length > 0 ? (
        <div className="mu-col">
          <h3 className="mu-h">{TEXT.stats}</h3>
          <Stats rows={rows} game={game} />
        </div>
      ) : null}
      {line || weather || m.injuries || m.series || onOpen ? (
        <div className="mu-col">
          {line ? (
            <div className="mu-fact">
              <h3 className="mu-h">{TEXT.line}</h3>
              <p>
                {line}
                {m.line?.source ? <small> {m.line.source}</small> : null}
              </p>
            </div>
          ) : null}
          {weather ? (
            <div className="mu-fact">
              <h3 className="mu-h">{TEXT.weather}</h3>
              <p>{weather}</p>
            </div>
          ) : null}
          {m.injuries ? (
            <div className="mu-fact">
              <h3 className="mu-h">{TEXT.injuries}</h3>
              {teams.map((team, i) => (
                <p key={team.id}>
                  <b>{team.abbr}</b> {injuryLine(m.injuries?.[i] ?? [])}
                </p>
              ))}
            </div>
          ) : m.series ? (
            <div className="mu-fact">
              <h3 className="mu-h">{m.series.label}</h3>
              <p>{m.series.text}</p>
            </div>
          ) : null}
          {onOpen ? (
            <button type="button" className="fbtn sm mu-open" onClick={onOpen}>
              {TEXT.open}
              <span className="sr-only">: {matchName(game)}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
