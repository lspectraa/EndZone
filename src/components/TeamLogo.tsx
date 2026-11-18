import { useState, type CSSProperties } from 'react';
import type { Team } from '../types';
import { monogram, monogramInk, safeLogoSrc } from '../lib/teamLogo';

interface Props {
  /** The team; its feed `logo` (a local cache URL from the shell) is used when present. */
  team: Pick<Team, 'abbr' | 'color'> & { logo?: string | null };
  /** Box size in px (20, 26, 30, 34, 38, 46, 62, 104 in the Floodlight layout). */
  size?: number;
  /** Overrides the team's logo (tests, previews). */
  src?: string | null;
  /** Paper outline (the featured-game hero). */
  sticker?: boolean;
  className?: string;
}

/**
 * Team mark. Team logos are on by default (ADR-003 amendment, 2026-11-17): the logo image shows
 * whenever the team has one. The slanted team-colour monogram is the fallback, drawn only when
 * there is no logo or the image fails to load.
 */
export function TeamLogo({ team, size = 28, src, sticker = false, className = '' }: Props) {
  const url = safeLogoSrc(src !== undefined ? src : team.logo);
  const [broken, setBroken] = useState<string | null>(null);
  const text = monogram(team.abbr);
  const style = {
    ['--s' as string]: `${size}px`,
    ['--c' as string]: team.color,
    ['--mfs' as string]: text.length > 3 ? '0.27' : '0.34',
    ...(monogramInk(team.color) === 'dark' ? { ['--monogram-ink' as string]: 'var(--on-paper)' } : {}),
  } as CSSProperties;
  const showImg = url != null && broken !== url;
  const cls = ['lg', sticker ? 'sticker' : '', showImg ? 'has' : '', className].filter(Boolean).join(' ');
  return (
    <span className={cls} style={style} aria-hidden="true" data-mark={showImg ? 'logo' : 'monogram'}>
      <b>{text}</b>
      {showImg ? <img src={url} alt="" decoding="async" onError={() => setBroken(url)} /> : null}
    </span>
  );
}
