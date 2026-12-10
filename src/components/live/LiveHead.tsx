import type { EngineMode } from '../../types';
import { Heading } from '../Heading';

/** Page title and the slate counts. Status chips do not change these numbers. */
export function LiveHead({
  live,
  later,
  onMultiview,
  extra,
  mode,
  animate,
}: {
  live: number;
  later: number;
  onMultiview: number;
  /** Finals and upcoming, joined onto the same line the old head used. */
  extra: string;
  mode: EngineMode;
  animate: boolean;
}) {
  const slate = mode === 'live' ? 'live slate' : mode === 'replay' ? 'replay' : 'demo slate';
  const lead = live === 0 ? 'None live' : `${live} live`;
  const line = `${lead} · ${later} later · ${onMultiview} on your multiview`;
  return (
    <div className="title rise">
      <Heading
        as="h1"
        lines={['Live']}
        label="Live"
        tone="amber"
        run={60}
        animate={animate}
        kicker={{ label: 'Scoreboard', stat: slate }}
      />
      <p className="hcount">
        <b aria-hidden="true">{live}</b>
        <span>
          {line}
          {extra ? (
            <>
              <br />
              {extra}
            </>
          ) : null}
        </span>
      </p>
    </div>
  );
}
