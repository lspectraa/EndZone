import type { GameDetail, NewsCard } from '../../types';
import { hasLineScore, MATCHUP_TEXT } from '../../lib/matchup';

/**
 * This game's own numbers on its page (ez-032), for the desktop's cards and the phone's tabs. The
 * team stats and the leaders draw like the season's (`StatBars`, `LeaderRows`).
 */

/** The score by period. Extra innings are wider than a phone, so the table scrolls in its own box. */
export function LineScore({ detail }: { detail: GameDetail }) {
  if (!hasLineScore(detail)) return null;
  return (
    <div className="mu-box">
      <table>
        <caption className="sr-only">Linescore</caption>
        <thead>
          <tr>
            <th scope="col">Team</th>
            {detail.periodLabels.map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
            <th scope="col">T</th>
          </tr>
        </thead>
        <tbody>
          {detail.linescore.map((row, side) => (
            <tr key={row.teamId} data-side={side === 0 ? 'away' : 'home'}>
              <th scope="row">
                <i className="mu-sw" aria-hidden="true" />
                {row.abbr}
              </th>
              {row.periods.map((cell, i) => (
                <td key={`${row.teamId}-${detail.periodLabels[i] ?? i}`}>{cell}</td>
              ))}
              <td className="mu-tot">{row.total}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Play({ when, text, score }: { when: string; text?: string | null; score?: string | null }) {
  return (
    <li>
      <span className="mu-when">{when}</span>
      <span>{text}</span>
      {score ? <b>{score}</b> : null}
    </li>
  );
}

/** "2 · 8:03". Baseball has an inning and no clock. */
const when = (period: string, clock: string) => [period, clock].filter(Boolean).join(' · ');

/** The scoring so far, in game order: plays, goals, or basketball's runs. */
export function Timeline({ detail: { timeline, linescore } }: { detail: GameDetail }) {
  switch (timeline.kind) {
    case 'scoringPlays':
      return (
        <ul className="mu-plays">
          {timeline.plays.map((p) => (
            <Play
              key={`${p.period}-${p.clock}-${p.text}`}
              when={when(p.period, p.clock)}
              text={p.text}
              score={`${p.away}–${p.home}`}
            />
          ))}
        </ul>
      );
    case 'runs':
      return (
        <>
          <p className="mu-text">
            Lead changes {timeline.leadChanges}
            {timeline.ties > 0 ? ` · Ties ${timeline.ties}` : ''}
          </p>
          <ul className="mu-plays">
            {timeline.runs.map((run) => (
              <Play
                key={`${run.startPeriod}-${run.startClock}-${run.teamId}`}
                when={when(run.startPeriod, `${run.startClock}–${run.endClock}`)}
                text={linescore.find((row) => row.teamId === run.teamId)?.abbr}
                score={`${run.pointsFor}–${run.pointsAgainst}`}
              />
            ))}
          </ul>
        </>
      );
    case 'goals':
      return (
        <ul className="mu-plays">
          {timeline.goals.map((g) => (
            <Play
              key={`${g.period}-${g.clock}-${g.text}`}
              when={when(g.period, g.clock)}
              text={[g.text, g.strength].filter(Boolean).join(' ')}
              // A shootout is not in the running score.
              score={g.period === 'SO' ? null : `${g.away}–${g.home}`}
            />
          ))}
        </ul>
      );
    case 'none':
      return null;
    default: {
      const never: never = timeline;
      return never;
    }
  }
}

/** The newest headline tied to this game. A stop like the cards, so the page can be walked to its end. */
export function StoryCard({ gameId, headlines }: { gameId: string; headlines: readonly NewsCard[] }) {
  const story = headlines.find((card) => card.gameId === gameId);
  return story ? (
    <div className="mu-sec mu-story" tabIndex={0} role="group" aria-label={MATCHUP_TEXT.headline}>
      <span className="mu-kicker">{MATCHUP_TEXT.headline}</span>
      <p>{story.headline}</p>
    </div>
  ) : null;
}
