import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { GameView, TileView } from '../types';
import { sidesNow } from '../lib/fightCard';
import { gameOff, matchup } from '../lib/format';
import { KickerLine } from './Heading';
import { TeamLogo } from './TeamLogo';
import { KEY } from '../lib/keyShortcuts';

export interface SwapChoice {
  /** Another tile: trade slots with it. */
  tile?: number;
  /** A game on no tile: open it in this tile's place. */
  gameId?: string;
}

interface Props {
  tile: TileView;
  game: GameView | undefined;
  tiles: TileView[];
  games: GameView[];
  /** Tiles on screen (for the "Trade" / "off-screen" labels). */
  visible: number[];
  /** Final card's "Swap in a live game": live games only. */
  liveOnly: boolean;
  anchor: DOMRect | null;
  onPick: (choice: SwapChoice) => void;
  onRemove: () => void;
  onSources?: () => void;
  onClose: () => void;
}

const ab = (g: GameView) => (g.fightCard ? matchup(g) : `${g.away.abbr} at ${g.home.abbr}`);
/** Both marks: the two teams, or the two in the bout an MMA card is at. */
function Pair({ g }: { g: GameView }) {
  const { away, home } = sidesNow(g);
  return (
    <span className="pair">
      <TeamLogo team={away} size={26} />
      <TeamLogo team={home} size={26} />
    </span>
  );
}
const liveTile = (t: TileView) => t.brk.state === 'live' || t.brk.state === 'likely_break';
const stateLabel = (t: TileView | undefined, g: GameView) => {
  switch (t?.brk.state) {
    case 'final':
      return 'Final';
    case 'break':
      return t.brk.halftime ? 'Half' : 'Break';
    case 'halftime':
      return 'Half';
    case 'intermission':
      return 'Intermission';
    case 'delay':
      return 'Delay';
    default:
      return g.clockLabel;
  }
};

/** Swap the game on a tile: trade with another tile, or open a game that isn't on one. */
export function SwapPicker(p: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const others = p.tiles
    .filter((t) => t.index !== p.tile.index && (!p.liveOnly || liveTile(t)))
    .map((t) => ({ t, g: p.games.find((g) => g.id === t.gameId) }));
  const onTiles = new Set(p.tiles.map((t) => t.gameId).filter(Boolean));
  const free = p.games.filter(
    (g) => !onTiles.has(g.id) && g.status === 'in_progress' && !gameOff(g.breakState),
  );

  useLayoutEffect(() => {
    const el = ref.current;
    const r = p.anchor;
    if (!el) return;
    const w = el.offsetWidth || 384;
    const h = el.offsetHeight || 300;
    if (!r) {
      setPos({ left: Math.max(12, (window.innerWidth - w) / 2), top: 120 });
      return;
    }
    const left = Math.max(12, Math.min(window.innerWidth - w - 12, r.right - w));
    // Flip above the anchor when there's no room below (it would cover the final card).
    const below = r.bottom + 8;
    const top =
      below + h > window.innerHeight - 12 && r.top - h - 8 > 100
        ? r.top - h - 8
        : Math.max(110, Math.min(window.innerHeight - h - 12, below));
    setPos({ left, top });
  }, [p.anchor]);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('.sg')?.focus();
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) p.onClose();
    };
    window.addEventListener('pointerdown', onPointer);
    return () => window.removeEventListener('pointerdown', onPointer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const title = p.liveOnly ? 'Swap in a live game' : `Swap tile ${p.tile.index + 1}`;
  const score = (g: GameView) => {
    if (g.scorePending) return '';
    if (g.fightCard) return g.situationLabel ? `${g.situationLabel} · ` : '';
    return `${g.awayScore}–${g.homeScore} · `;
  };
  return (
    <div
      ref={ref}
      className="pop swapm"
      role="dialog"
      aria-label={title}
      style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          p.onClose();
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const items = [...(ref.current?.querySelectorAll<HTMLElement>('.sg') ?? [])];
          const at = items.indexOf(document.activeElement as HTMLElement);
          const next = (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
          items[next]?.focus();
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <KickerLine
        label={title}
        stat={`${p.game ? matchup(p.game) : `Tile ${p.tile.index + 1}`}${p.liveOnly ? ' · final' : ''}`}
        decorative
      />
      <div role="menu" aria-label="Games to swap in" className="sgl">
        {others.map(({ t, g }) =>
          g ? (
            <button
              key={`t${t.index}`}
              type="button"
              role="menuitem"
              className="sg"
              onClick={() => p.onPick({ tile: t.index })}
            >
              <Pair g={g} />
              <span>
                <b>{ab(g)}</b>
                <small>
                  {score(g)}
                  {stateLabel(t, g)} · tile {t.index + 1}
                  {p.visible.includes(t.index) ? '' : ' · off-screen'}
                </small>
              </span>
              <span className={`tag sm ${g.redZone && t.brk.state === 'live' ? '' : 'ghost'}`}>
                {g.redZone && t.brk.state === 'live'
                  ? 'Red zone'
                  : p.visible.includes(t.index)
                    ? 'Trade'
                    : 'Live'}
              </span>
            </button>
          ) : null,
        )}
        {free.map((g) => (
          <button
            key={g.id}
            type="button"
            role="menuitem"
            className="sg"
            onClick={() => p.onPick({ gameId: g.id })}
          >
            <Pair g={g} />
            <span>
              <b>{ab(g)}</b>
              <small>
                {score(g)}
                {g.clockLabel} · not on a tile
              </small>
            </span>
            <span className={`tag sm ${g.redZone ? '' : 'ghost'}`}>{g.redZone ? 'Red zone' : 'Live'}</span>
          </button>
        ))}
        {others.length + free.length === 0 && <p className="empty">No live game to swap in.</p>}
      </div>
      <hr />
      <div className="sacts">
        {p.onSources && (
          <button type="button" className="fbtn sm" aria-keyshortcuts={KEY.sources} onClick={p.onSources}>
            Sources
          </button>
        )}
        <button type="button" className="fbtn sm" onClick={p.onRemove}>
          Remove tile
        </button>
      </div>
    </div>
  );
}
