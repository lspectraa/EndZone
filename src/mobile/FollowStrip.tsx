import { FOLLOW_TEXT } from '../lib/followList';

/** The line over the phone's multiview while it follows a Recommended today list (ez-027). */
export function FollowStrip({
  label,
  status,
  onSwitch,
  onStop,
}: {
  label: string;
  status: string;
  onSwitch: () => void;
  onStop: () => void;
}) {
  return (
    <section className="m-follow" aria-label={FOLLOW_TEXT.title}>
      <div className="m-follow-t">
        <p>
          <span>{FOLLOW_TEXT.kicker}</span> <b>{label}</b>
        </p>
        <small>{status}</small>
      </div>
      <button type="button" className="m-btn xs" onClick={onSwitch}>
        {FOLLOW_TEXT.switch}
      </button>
      <button
        type="button"
        className="m-btn xs"
        aria-label={`${FOLLOW_TEXT.stop} following ${label}`}
        onClick={onStop}
      >
        {FOLLOW_TEXT.stop}
      </button>
    </section>
  );
}
