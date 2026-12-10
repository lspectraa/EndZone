import { useEffect, useState } from 'react';
import type { Caption as CaptionT, DwellView } from '../types';
import { contentTag, reasonFamily } from '../lib/reasons';
import { ReasonIcon } from './icons';

const CARD_MS = 6_000;

/**
 * "Why we're here" caption: reason chip + kicker, headline, context, and the switch-pressure
 * meter (how close the best challenger is to clearing the stickiness + margin). A highlight or
 * replay is tagged, since the director discounts it. In spoiler-free mode a caption that
 * carries a spoiler-safe wording (no scores, margins or win probability) shows that instead.
 */
export function Caption({
  caption,
  dwell,
  delayed,
  spoilerFree = false,
}: {
  caption: CaptionT;
  dwell: DwellView | null;
  delayed: boolean;
  spoilerFree?: boolean;
}) {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    setShown(true);
    const id = window.setTimeout(() => setShown(false), CARD_MS);
    return () => window.clearTimeout(id);
  }, [caption.reason]);
  if (!shown) return null;
  const text = (spoilerFree && caption.spoilerSafe) || caption;
  const tag = contentTag(caption.content);
  return (
    <div
      className={`caption r-${reasonFamily(caption.reason)}`}
      aria-live="polite"
      style={delayed ? { animationDelay: '520ms' } : undefined}
    >
      <div className="cap-k">
        <ReasonIcon reason={caption.reason} />
        <span>{text.reasonLabel}</span>
        <span className="cap-why">{caption.kicker}</span>
        {tag && <span className="cap-tag">{tag}</span>}
      </div>
      <div className="cap-m">{text.headline}</div>
      <div className="cap-s">{text.context}</div>
      {dwell && (
        <div className="cap-dwell">
          <span
            className="meter"
            role="progressbar"
            aria-label="Switch pressure"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(dwell.pressurePermille / 10)}
          >
            <i style={{ width: `${dwell.pressurePermille / 10}%` }} />
          </span>
          <span>{dwell.label}</span>
        </div>
      )}
    </div>
  );
}
