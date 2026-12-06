import type { GameView } from '../../types';
import { sportLabel } from '../../lib/format';
import { storyFor } from '../../lib/story';
import { KickerLine } from '../Heading';

/** The story beside the hero. Catch me up is wired when the digest exists. */
export function StoryCard({ game, spoilerFree }: { game: GameView; spoilerFree: boolean }) {
  const story = storyFor(game, { spoilerFree });
  return (
    <section className="st-lead card" aria-label="The story right now">
      <KickerLine label="The story right now" stat={sportLabel(game.sport)} />
      <h2 className="st-h">{story.head}</h2>
      <p className="st-p">{story.line}</p>
      {story.stat ? <p className="st-stat">{story.stat}</p> : null}
    </section>
  );
}
