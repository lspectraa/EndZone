import { useId } from 'react';
import {
  resultNames,
  resultNote,
  summaryNote,
  summaryParts,
  SUMMARY_TEXT as TEXT,
} from '../../lib/daySummary';
import type { DaySummary, ResultSide } from '../../types';
import { PlaysButton, type MomentActions } from './MomentList';

/** The parts of the end-of-day summary (ez-065), side by side where there is room. */
export function DaySummaryParts({
  summary,
  actions = null,
}: {
  summary: DaySummary;
  /** Without them the rows are only to read. */
  actions?: MomentActions | null;
}) {
  const id = useId();
  return (
    <div className="ds">
      {summaryParts(summary).map((part) => (
        <section key={part.id} className="ds-part" aria-labelledby={`${id}-${part.id}`}>
          <h3 id={`${id}-${part.id}`}>{part.title}</h3>
          <ul className="mo-list" role="list">
            {part.rows.map((row, i) => (
              <li key={`${row.gameId}-${i}`} className="ds-row">
                <div className="mo-b">
                  <p className="mo-l">
                    <b>
                      <Side side={row.sides[0]} />
                    </b>
                    , <Side side={row.sides[1]} />
                  </p>
                  <p className="mo-p">{resultNote(part.id, row)}</p>
                </div>
                {actions ? (
                  <PlaysButton
                    gameId={row.gameId}
                    sport={row.sport}
                    names={resultNames(row)}
                    actions={actions}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Side({ side: { name, score } }: { side: ResultSide }) {
  // The score stays on the line of the name's last word.
  return <>{score == null ? name : `${name}\u00a0${score}`}</>;
}

/** The summary above the timeline, in the desktop's panel and the phone's sheet. */
export function DaySummaryBlock({
  summary,
  now,
  actions,
}: {
  summary: DaySummary;
  now: number;
  actions: MomentActions;
}) {
  const id = useId();
  return (
    <section className="ds-block" aria-labelledby={id}>
      <h3 className="ds-t" id={id}>
        {TEXT.title} <small>{summaryNote(summary, now)}</small>
      </h3>
      <DaySummaryParts summary={summary} actions={actions} />
    </section>
  );
}
