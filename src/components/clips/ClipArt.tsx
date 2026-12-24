import { CLIP_TEXT, clipLength } from '../../lib/clips';
import { paintNews } from '../../lib/thumb/newsArt';
import { sideFromTeam } from '../../lib/thumb/paint';
import type { Clip, GameView } from '../../types';
import { NewsThumbArt } from '../news/NewsThumb';

/**
 * A clip's picture: the app's own generated art (the news thumbnail's painter), with the two teams
 * when the clip names a game on the board. The video's real thumbnail would be a remote image,
 * which the content policy blocks. Decorative: the title beside it carries the clip.
 */
export function ClipArt({
  clip,
  game,
  width,
  look,
}: {
  clip: Clip;
  game: GameView | undefined;
  width: number;
  look?: number;
}) {
  const paint = paintNews({
    id: clip.id,
    headline: clip.title,
    sport: game?.sport ?? null,
    category: 'recap',
    teams: game ? [sideFromTeam(game.away), sideFromTeam(game.home)] : [],
    leagueMark: null,
    width,
    look,
  });
  const length = clipLength(clip.durationSecs);
  return (
    <div className="clip-art" aria-hidden="true">
      <NewsThumbArt
        // The painter's result is shared (memoized), so the clip's word goes on a copy.
        paint={{
          ...paint,
          category: { ...paint.category, word: CLIP_TEXT.word, color: 'var(--amber)' },
          sportTag: game?.sport ? paint.sportTag : '',
        }}
      />
      <span className="clip-go">
        <svg viewBox="0 0 24 24" focusable="false">
          <path d="M8 5l11 7-11 7z" fill="currentColor" />
        </svg>
        {length ? <span className="clip-len">{length}</span> : null}
      </span>
    </div>
  );
}
