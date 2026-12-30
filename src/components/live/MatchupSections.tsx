import { useId, type ReactNode } from 'react';
import type { FormGame, GameView, LeaderRow, Matchup, StatRow } from '../../types';
import type { CardTone } from '../../lib/cards';
import {
  barShare,
  FORM_SHOWN,
  formNote,
  hasPart,
  hasPregame,
  injuryNote,
  injuryTone,
  lineRows,
  lineText,
  MATCHUP_TEXT as TEXT,
  resultText,
  shortDay,
  weatherCells,
  type GamePhase,
  type MatchupPart,
} from '../../lib/matchup';
import { matchName, teamVars } from './bits';

/**
 * The pregame matchup (ez-023): the hero's short summary and the game page's cards, for the desktop
 * and the phone. A part the feed did not send is not drawn.
 */

/**
 * One module of the game page: its nameplate, and the card under it (ez-041). It takes focus, so the
 * arrow keys and a D-pad walk the page and scroll it (docs/CONTROLLER.md); there is nothing in most
 * of them to press.
 */
export function PageSection({
  title,
  meta,
  kicker,
  tone,
  className = '',
  part,
  children,
}: {
  title: string;
  /** Quiet words at the end of the header: a source, or what the rows are. */
  meta?: string | null;
  /** The same place in amber. */
  kicker?: string | null;
  /** Amber for the box score. Without one it is slate. */
  tone?: CardTone;
  className?: string;
  /** Names the module for a page that opens at it. */
  part?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      className={`mu-sec ${className}`.trim()}
      data-card-tone={tone}
      data-part={part}
      tabIndex={0}
      aria-labelledby={id}
    >
      <div className="mu-top">
        <h3 className="mu-h" id={id}>
          {title}
        </h3>
        {kicker ? <p className="mu-kicker">{kicker}</p> : meta ? <p>{meta}</p> : null}
      </div>
      <div className="mu-body">{children}</div>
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

/** A team's name with its colour, over its own rows. */
function TeamHead({ name }: { name: string }) {
  return (
    <h4>
      <i className="mu-sw" aria-hidden="true" />
      {name}
    </h4>
  );
}

/** Each team's last results, newest first. */
function Form({ m, game, shown }: { m: Matchup; game: GameView; shown: number }) {
  return (
    <div className="mu-pair">
      {[game.away, game.home].map((team, i) => {
        const results = (m.form[i] ?? []).slice(0, shown);
        if (results.length === 0) return null;
        return (
          <div key={team.id} data-side={i === 0 ? 'away' : 'home'}>
            <TeamHead name={team.name} />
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
export function Sides({ game }: { game: { away: { abbr: string }; home: { abbr: string } } }) {
  return (
    <p className="mu-sides" aria-hidden="true">
      <span data-side="away">{game.away.abbr}</span>
      <span data-side="home">{game.home.abbr}</span>
    </p>
  );
}

/** Two-sided stat rows: the season's, or this game's. A bar only where the two values compare. */
export function StatBars({ rows }: { rows: readonly StatRow[] }) {
  return (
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
  );
}

/** The best player of each team by category: the season's, or this game's. */
export function LeaderRows({ rows, pos = false }: { rows: readonly LeaderRow[]; pos?: boolean }) {
  return (
    <ul className="mu-leaders">
      {rows.map((row) => (
        <li key={row.key}>
          <span className="mu-cat">{row.label}</span>
          {[row.away, row.home].map((l, i) => (
            <span key={i === 0 ? 'away' : 'home'} className="mu-ldr" data-side={i === 0 ? 'away' : 'home'}>
              {l ? (
                <>
                  <b>
                    {l.name}
                    {pos && l.pos ? <small> {l.pos}</small> : null}
                  </b>{' '}
                  <em>{l.line}</em>
                </>
              ) : null}
            </span>
          ))}
        </li>
      ))}
    </ul>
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
            <TeamHead name={team.name} />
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
                        {note ? <small> · {note}</small> : null}
                      </span>
                      <em data-tone={injuryTone(p.status) ?? undefined}>{p.status}</em>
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

const versus = (game: GameView, by: string) => `${game.away.abbr}${by}${game.home.abbr}`;

/** One card of the matchup (`cardsOf`), or nothing when the feed did not send it. */
export function MatchCard({
  part,
  m,
  game,
  phase,
}: {
  part: MatchupPart;
  m: Matchup | null | undefined;
  game: GameView;
  phase: GamePhase;
}) {
  if (!m || !hasPart(m, part)) return null;
  switch (part) {
    case 'form':
      return (
        <PageSection title={TEXT.form} meta={formNote(phase, m)}>
          <Form m={m} game={game} shown={FORM_SHOWN[phase]} />
        </PageSection>
      );
    case 'stats':
      return (
        <PageSection title={TEXT.stats} meta={versus(game, ' vs ')}>
          <StatBars rows={m.seasonStats} />
        </PageSection>
      );
    case 'leaders':
      return (
        <PageSection title={TEXT.leaders} meta={versus(game, ' · ')}>
          <LeaderRows rows={m.seasonLeaders} pos />
        </PageSection>
      );
    case 'injuries':
      return (
        <PageSection title={TEXT.injuries} meta={TEXT.injuriesNote}>
          <Injuries m={m} game={game} />
        </PageSection>
      );
    case 'line':
      return (
        <PageSection
          title={phase === 'pregame' ? TEXT.line : TEXT.lineBefore}
          meta={m.line?.source}
          className="mu-line"
        >
          <dl className="mu-facts">
            {lineRows(phase, m, game).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </PageSection>
      );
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
          <Sides game={game} />
          <StatBars rows={rows} />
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
