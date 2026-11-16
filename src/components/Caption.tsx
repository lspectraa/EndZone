import { useEffect, useState } from 'react';
import type { Caption as CaptionT, DwellView } from '../types';
import { ReasonIcon } from './icons';

const CARD_MS = 6_000;

/** "Why we're here" caption: reason chip + kicker, headline, context, dwell meter. */
export function Caption({
  caption,
  dwell,
  delayed,
}: {
  caption: CaptionT;
  dwell: DwellView | null;
  delayed: boolean;
}) {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    setShown(true);
    const id = window.setTimeout(() => setShown(false), CARD_MS);
    return () => window.clearTimeout(id);
  }, [caption.reason]);
  if (!shown) return null;
  return (
    <div
      className={`caption r-${caption.reason}`}
      aria-live="polite"
      style={delayed ? { animationDelay: '520ms' } : undefined}
    >
      <div className="cap-k">
        <ReasonIcon reason={caption.reason} />
        <span>{caption.reasonLabel}</span>
        <span className="cap-why">{caption.kicker}</span>
      </div>
      <div className="cap-m">{caption.headline}</div>
      <div className="cap-s">{caption.context}</div>
      {dwell && (
        <div className="cap-dwell">
          <span
            className="meter"
            role="progressbar"
            aria-label="Minimum dwell"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(dwell.progressPermille / 10)}
          >
            <i style={{ width: `${dwell.progressPermille / 10}%` }} />
          </span>
          <span>{dwell.label}</span>
        </div>
      )}
    </div>
  );
}
