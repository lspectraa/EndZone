import { MomentList, type MomentActions } from '../components/moments/MomentList';
import { momentsNote, MOMENTS_TEXT as TEXT } from '../lib/moments';
import type { Moment } from '../types';
import { Sheet } from './parts';

/** Catch me up on the phone (ez-056): the whole timeline, from Live or from the multiview's Controls. */
export function MomentsSheet({
  moments,
  now,
  actions,
  onClose,
}: {
  moments: readonly Moment[];
  now: number;
  actions: MomentActions;
  onClose: () => void;
}) {
  return (
    <Sheet
      id="m-moments"
      title={TEXT.title}
      kicker={moments.length > 0 ? momentsNote(moments, now) : TEXT.open}
      onClose={onClose}
    >
      {moments.length > 0 ? (
        <MomentList moments={moments} actions={actions} />
      ) : (
        <p className="mo-none">{TEXT.empty}</p>
      )}
    </Sheet>
  );
}
