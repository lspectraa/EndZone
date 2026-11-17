import { useState, type CSSProperties } from 'react';
import type { Team } from '../types';
import { monogram, safeLogoSrc } from '../lib/teamLogo';

interface Props {
  team: Pick<Team, 'abbr' | 'color'>;
  /** Box size in px (20, 26, 30, 34, 38, 46, 62, 104 in the Floodlight layout). */
  size?: number;
  /**
   * An image for the mark, resolved by the caller. EndZone ships no marks: today only the feed
   * logo that main already passed through is handed in, and only where it was shown before.
   * A future opt-in local cache plugs in here. The monogram is always drawn behind it.
   */
  src?: string | null;
  /** Paper outline (the featured-game hero). */
  sticker?: boolean;
  className?: string;
}

/** Team mark: a slanted team-colour tile with the abbreviation, plus an optional image on top. */
export function TeamLogo({ team, size = 28, src, sticker = false, className = '' }: Props) {
  const url = safeLogoSrc(src);
  const [state, setState] = useState<{ url: string | null; ok: boolean; broken: boolean }>({
    url,
    ok: false,
    broken: false,
  });
  const cur = state.url === url ? state : { url, ok: false, broken: false };
  const text = monogram(team.abbr);
  const style = {
    ['--s' as string]: `${size}px`,
    ['--c' as string]: team.color,
    ['--mfs' as string]: text.length > 3 ? '0.27' : '0.34',
  } as CSSProperties;
  const showImg = url != null && !cur.broken;
  const cls = ['lg', sticker ? 'sticker' : '', showImg && cur.ok ? 'has' : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <span className={cls} style={style} aria-hidden="true" data-mark={showImg ? 'image' : 'monogram'}>
      <b>{text}</b>
      {showImg ? (
        <img
          src={url}
          alt=""
          onLoad={() => setState({ url, ok: true, broken: false })}
          onError={() => setState({ url, ok: false, broken: true })}
        />
      ) : null}
    </span>
  );
}
