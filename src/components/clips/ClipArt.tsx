import { useState } from 'react';
import { CLIP_TEXT, clipLength } from '../../lib/clips';
import { localImage } from '../../lib/newsFormat';
import { paintNews } from '../../lib/thumb/newsArt';
import { sideFromTeam } from '../../lib/thumb/paint';
import type { Clip, GameView } from '../../types';
import { NewsThumbArt } from '../news/NewsThumb';

/**
 * A clip's picture: the video's own thumbnail from the shell's cache (ez-036), cropped to 16:9.
 * Until it has loaded, and when there is none or it fails, the app's own generated art shows (the
 * news thumbnail's painter), with the two teams when the clip names a game on the board.
 * Decorative: the title beside it carries the clip.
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
  const src = localImage(clip.image);
  // How the last picture to finish turned out. Another address starts over.
  const [seen, setSeen] = useState<{ src: string; ok: boolean } | null>(null);
  const ok = seen != null && seen.src === src ? seen.ok : null;
  return (
    <div className="clip-art" data-pic={ok ? 'on' : undefined} aria-hidden="true">
      <NewsThumbArt
        // The painter's result is shared (memoized), so the clip's word goes on a copy.
        paint={{
          ...paint,
          category: { ...paint.category, word: CLIP_TEXT.word, color: 'var(--amber)' },
          sportTag: game?.sport ? paint.sportTag : '',
        }}
      />
      {src && ok !== false ? (
        <img
          key={src}
          className="clip-pic"
          src={src}
          alt=""
          decoding="async"
          draggable={false}
          onLoad={() => setSeen({ src, ok: true })}
          onError={() => setSeen({ src, ok: false })}
        />
      ) : null}
      <span className="clip-go">
        <svg viewBox="0 0 24 24" focusable="false">
          <path d="M8 5l11 7-11 7z" fill="currentColor" />
        </svg>
        {length ? <span className="clip-len">{length}</span> : null}
      </span>
    </div>
  );
}
