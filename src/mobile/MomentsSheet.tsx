import { DaySummaryBlock } from '../components/moments/DaySummary';
import { MomentList, type MomentActions } from '../components/moments/MomentList';
import { momentsNote, MOMENTS_TEXT as TEXT } from '../lib/moments';
import type { DaySummary, Moment } from '../types';
import { Sheet } from './parts';

/** Catch me up on the phone (ez-056): the whole timeline, from Live or from the multiview's Controls. */
export function MomentsSheet({
  moments,
  now,
  actions,
  summary = null,
  onClose,
}: {
  moments: readonly Moment[];
  now: number;
  actions: MomentActions;
  /** Above the list once the day is over (ez-065). */
  summary?: DaySummary | null;
  onClose: () => void;
}) {
  return (
    <Sheet
      id="m-moments"
      title={TEXT.title}
      kicker={moments.length > 0 ? momentsNote(moments, now) : TEXT.open}
      onClose={onClose}
    >
      {summary ? <DaySummaryBlock summary={summary} now={now} actions={actions} /> : null}
      {summary && moments.length > 0 ? <h3 className="ds-t">{TEXT.all}</h3> : null}
      {moments.length > 0 ? (
        <MomentList moments={moments} actions={actions} />
      ) : summary ? null : (
        <p className="mo-none">{TEXT.empty}</p>
      )}
    </Sheet>
  );
}
