import { useEffect, useState } from 'react';
import type { GameView } from '../types';
import { storyFor } from '../lib/story';

const FACES = ['Score', 'Situation', 'Key numbers'] as const;
/** An MMA card's (ez-038). It has no score. */
const CARD_FACES = ['Bout', 'Card', 'Last result'] as const;

/** One story card with three faces. It does not advance when motion is reduced or the card is held. */
export function StoryRotator({ game }: { game: GameView }) {
  const [face, setFace] = useState(0);
  const [held, setHeld] = useState(false);
  const reduced =
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const story = storyFor(game);
  const bodies = [story.head, story.line, story.stat ?? story.line];
  useEffect(() => {
    if (reduced || held) return;
    const id = window.setInterval(() => setFace((n) => (n + 1) % FACES.length), 6000);
    return () => window.clearInterval(id);
  }, [reduced, held, game.id]);
  return (
    <section
      className="m-story"
      aria-label="The story right now"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      onPointerDown={() => setHeld(true)}
      onPointerUp={() => setHeld(false)}
      // A scroll that starts here ends the press without a release.
      onPointerCancel={() => setHeld(false)}
    >
      <p>{bodies[face]}</p>
      <div role="tablist" aria-label="Story faces">
        {(game.fightCard ? CARD_FACES : FACES).map((label, i) => (
          <button key={label} type="button" role="tab" aria-selected={i === face} onClick={() => setFace(i)}>
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}
