import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Team } from '../types';
import type { BarPlace } from '../lib/scorebar';
import type { Rect } from '../lib/slots';
import { slabColor } from '../lib/teamLogo';
import { useStable } from '../lib/useStable';
import { TeamLogo } from './TeamLogo';

/** How large the bar's parts are, by the width of its tile. The phone has two sizes of its own. */
export type BarSize = 'wide' | 'compact' | 'tiny' | 'phone' | 'dense';

const LOGO: Record<BarSize, number> = { wide: 30, compact: 30, tiny: 25, phone: 21, dense: 13 };

/** What can be left out when one line is too long for the tile. */
export type BarPart = 'rank' | 'situation' | 'clock' | 'logo';

export interface BarTeam {
  team: Team;
  /** Null for a fighter, who has none. */
  score: string | number | null;
  rank?: number | null;
  ball?: boolean;
  won?: boolean;
  /** A fighter who lost. A team that trails looks like the one that leads. */
  out?: boolean;
}

interface Props {
  tile: number;
  place: BarPlace;
  size: BarSize;
  away: BarTeam;
  home: BarTeam;
  /** An MMA card: names in capitals, as in the corner. */
  card?: boolean;
  /** Left out one after the other, the first one first, until the line fits. */
  drops: readonly BarPart[];
  /** False when it still does not fit. The bar is then out of sight, and the corner has the score. */
  onFit: (fits: boolean) => void;
  /** Between the teams: the clock (`.clk`) and the situation (`.dd`, `.bb`, `.dh`). */
  children?: ReactNode;
}

/**
 * The scorebug as a bar above or below the picture (ez-083): the away team at the left end, the home team
 * at the right, and the clock between them, as wide as the tile. Nothing in it can be pressed.
 */
export function ScoreBar({ tile, place, size, away, home, card, drops, onFit, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  // Set on the element, not in state: the widths are only known once it is drawn, and this runs before
  // the browser shows it.
  const fit = useStable(() => {
    const el = ref.current;
    if (!el) return;
    let fits = false;
    for (let n = 0; n <= drops.length && !fits; n++) {
      el.dataset.trim = drops.slice(0, n).join(' ');
      fits = el.scrollWidth <= el.clientWidth;
    }
    el.dataset.fit = fits ? 'yes' : 'no';
    onFit(fits);
  });
  useLayoutEffect(fit);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    // Its parts change width too, when the fonts are in.
    const ro = new ResizeObserver(fit);
    for (const part of [el, ...el.children]) ro.observe(part);
    return () => ro.disconnect();
  }, [fit]);
  const slab = (side: 'away' | 'home', t: BarTeam) => (
    <span
      className={`tm ${side}${t.out ? ' out' : ''}`}
      style={{ ['--c' as string]: slabColor(t.team.color) } as CSSProperties}
    >
      <TeamLogo team={t.team} size={LOGO[size]} />
      {t.rank ? <sup>{t.rank}</sup> : null}
      <b className="ab">{t.team.abbr}</b>
      {t.ball ? <i className="pos" /> : null}
      {t.won ? <i className="won">W</i> : null}
      {t.score == null ? null : <s className="sc">{t.score}</s>}
    </span>
  );
  return (
    <div
      ref={ref}
      className={`cbar ${size}`}
      data-tile-bar={tile}
      data-side={place.side}
      data-card={card ? '' : undefined}
      style={{ [place.side === 'top' ? 'bottom' : 'top']: `calc(100% - ${place.inset}px)` }}
      aria-hidden="true"
    >
      {slab('away', away)}
      <span className="mid">{children}</span>
      {slab('home', home)}
    </div>
  );
}

/**
 * A tile cuts off what is outside it, so its bar is drawn in a layer over all the tiles, in a box that is
 * where the tile is and moves with it.
 */
export function BarSlot({
  layer,
  at,
  className = '',
  children,
}: {
  layer: HTMLElement;
  at: Rect;
  className?: string;
  children?: ReactNode;
}) {
  return createPortal(
    <div
      className={`barslot ${className}`.trim()}
      style={{ left: at.x, top: at.y, width: at.w, height: at.h }}
    >
      {children}
    </div>,
    layer,
  );
}
