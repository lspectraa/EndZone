import type { EngineMode } from '../../types';

/**
 * The page's title and its slate counts, for a screen reader (ez-067). To the eye the Live tab names the
 * page and the status chips have the counts. Status chips do not change these numbers.
 */
export function LiveHead({
  live,
  later,
  onMultiview,
  extra,
  mode,
}: {
  live: number;
  later: number;
  onMultiview: number;
  /** Finals and upcoming, joined onto the same line the old head used. */
  extra: string;
  mode: EngineMode;
}) {
  const slate = mode === 'live' ? 'Live slate' : mode === 'replay' ? 'Replay' : 'Demo slate';
  const lead = live === 0 ? 'None live' : `${live} live`;
  return (
    <div className="sr-only">
      <h1>Live</h1>
      <p>
        {[slate, lead, `${later} later`, `${onMultiview} on your multiview`, extra]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </div>
  );
}
