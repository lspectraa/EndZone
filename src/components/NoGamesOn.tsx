import { useEffect, useRef, useState } from 'react';
import { SUMMARY_TEXT } from '../lib/daySummary';
import type { NoGamesCause } from '../lib/useNoGamesCause';
import { Heading } from './Heading';

interface Props {
  /** Desktop is the default so the multiview stage stays as it is. */
  variant?: 'desktop' | 'phone' | 'landscape';
  parked: number;
  firstRun: boolean;
  onHome: () => void;
  /** The day is over: opens its summary (ez-065). */
  onSummary?: () => void;
  /** Set when the multiview just emptied while on screen; unset when the user navigated here. */
  cause?: NoGamesCause;
}

/** Text fields and dialogs keep focus; anything else (usually the closed tile) gives it up. */
function holdsFocus(el: Element | null): boolean {
  return !!el?.closest('input, textarea, select, [contenteditable="true"], dialog, [role="dialog"]');
}

/**
 * The multiview when nothing is live and nothing is waiting out a commercial. Phone and
 * landscape keep the same panel, sized for the stage, and the action goes to Live.
 */
export function NoGamesOn({ variant = 'desktop', parked, firstRun, onHome, onSummary, cause }: Props) {
  const home = useRef<HTMLButtonElement>(null);
  const entry = useRef(cause);
  const [said, setSaid] = useState('');
  // Once per entry (§2.6, default a): Go to Home takes focus and one polite line is read. The
  // line is set after mount so the live region already exists when it changes.
  useEffect(() => {
    const why = entry.current;
    if (!why) return;
    if (!holdsFocus(document.activeElement)) home.current?.focus();
    const id = window.setTimeout(
      () =>
        setSaid(why === 'finalClosed' ? 'Final closed. No games on right now.' : 'No games on right now.'),
      100,
    );
    return () => window.clearTimeout(id);
  }, []);
  return (
    <section className={`nogames ${variant}`} aria-labelledby="nogames-title">
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
      <div className="nogames-c">
        <p className="kick">Multiview</p>
        <Heading lines={['No games', 'on right now']} as="h1" id="nogames-title" tone="amber" run={0} />
        <p>
          Nothing is live, and nothing is waiting to close.{' '}
          {variant === 'desktop'
            ? "Go to Home to find something to watch: what's on later, your teams and the headlines."
            : "Go to Live to find something to watch: what's on later, your teams and the headlines."}
        </p>
        {parked > 0 && (
          <p>
            {parked} {parked === 1 ? 'game is' : 'games are'} at halftime. They come back here when play
            resumes.
          </p>
        )}
        <button
          ref={home}
          type="button"
          className={variant === 'desktop' ? 'fbtn pri' : 'm-btn pri'}
          onClick={onHome}
        >
          {variant === 'desktop' ? 'Go to Home' : 'Go to Live'}
        </button>
        {onSummary && (
          <button type="button" className={variant === 'desktop' ? 'fbtn' : 'm-btn'} onClick={onSummary}>
            {SUMMARY_TEXT.title}
          </button>
        )}
        {firstRun && (
          <p className="nogames-n">
            {variant === 'desktop'
              ? 'No sources yet. Press S to add one.'
              : 'No sources yet. Add a source in Settings.'}
          </p>
        )}
      </div>
    </section>
  );
}
