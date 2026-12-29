import { BACK } from '../../lib/backStack';
import { momentsNote, MOMENTS_TEXT as TEXT } from '../../lib/moments';
import type { DaySummary, Moment } from '../../types';
import { Dialog } from '../Dialog';
import { CloseIcon } from '../icons';
import { DaySummaryBlock } from './DaySummary';
import { MomentList, type MomentActions } from './MomentList';

/** Catch me up on the desktop (ez-056): the whole timeline, in a panel over the page. */
export function MomentsDialog({
  moments,
  now,
  actions,
  summary = null,
  onClose,
}: {
  moments: readonly Moment[];
  /** The snapshot's clock, for the day in the header. */
  now: number;
  actions: MomentActions;
  /** Above the list once the day is over (ez-065). */
  summary?: DaySummary | null;
  onClose: () => void;
}) {
  return (
    <Dialog
      labelledBy="moments-t"
      onClose={onClose}
      className="mo-panel"
      initialFocus=".mo-panel-x"
      backLayer={BACK.overlay}
    >
      <div className="panel-head">
        <div>
          <h2 id="moments-t">{TEXT.title}</h2>
          {moments.length > 0 ? <p>{momentsNote(moments, now)}</p> : null}
        </div>
        <button type="button" className="x mo-panel-x" aria-label={TEXT.close} onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      {summary ? <DaySummaryBlock summary={summary} now={now} actions={actions} /> : null}
      {summary && moments.length > 0 ? <h3 className="ds-t">{TEXT.all}</h3> : null}
      {moments.length > 0 ? (
        <MomentList moments={moments} actions={actions} />
      ) : summary ? null : (
        <p className="mo-none">{TEXT.empty}</p>
      )}
    </Dialog>
  );
}
