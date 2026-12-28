import { memo, useEffect, useState, type CSSProperties } from 'react';
import type { Team } from '../types';
import { measureTone, type LogoTone } from '../lib/logoTone';
import { monogram, monogramInk, safeLogoSrc } from '../lib/teamLogo';
import { shallowEqual } from '../lib/useStable';

interface Props {
  /** The team; its feed `logo` (a local cache URL from the shell) is used when present. */
  team: Pick<Team, 'abbr' | 'color'> & { logo?: string | null };
  /** Box size in px (20, 26, 30, 34, 38, 46, 62, 104 in the Floodlight layout). */
  size?: number;
  /** Overrides the team's logo (tests, previews). */
  src?: string | null;
  /**
   * Large mark on a photographed or coloured surface (hero, phone hero, game sheet, multiview
   * bug): stronger dark shadow; dark marks get a soft lift behind them. No outline.
   */
  sticker?: boolean;
  /** Skip measurement (tests and previews). A monogram never takes a tone class. */
  tone?: LogoTone;
  className?: string;
}

function useLogoTone(url: string | null): LogoTone | null {
  const [tone, setTone] = useState<LogoTone | null>(null);
  useEffect(() => {
    if (!url) {
      setTone(null);
      return;
    }
    let stop = false;
    void measureTone(url).then((t) => {
      if (!stop) setTone(t);
    });
    return () => {
      stop = true;
    };
  }, [url]);
  return tone;
}

/** A new score brings a new team object. The mark needs three of its fields (ez-039). */
function sameMark({ team: a, ...before }: Props, { team: b, ...after }: Props): boolean {
  return a.abbr === b.abbr && a.color === b.color && a.logo === b.logo && shallowEqual(before, after);
}

/**
 * Team mark. Team logos are on by default (ADR-003 amendment, 2026-11-17): the logo image shows
 * whenever the team has one. The slanted team-colour monogram is the fallback, drawn only when
 * there is no logo or the image fails to load.
 */
export const TeamLogo = memo(function TeamLogo({
  team,
  size = 28,
  src,
  sticker = false,
  tone,
  className = '',
}: Props) {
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
  const measured = useLogoTone(tone || !showImg ? null : url);
  const resolved = showImg ? (tone ?? measured) : null;
  const cls = [
    'lg',
    sticker ? 'sticker' : '',
    showImg ? 'has' : '',
    resolved ? `tone-${resolved}` : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <span className={cls} style={style} aria-hidden="true" data-mark={showImg ? 'logo' : 'monogram'}>
      <b>{text}</b>
      {showImg ? <img src={url} alt="" decoding="async" onError={() => setBroken(url)} /> : null}
    </span>
  );
}, sameMark);
