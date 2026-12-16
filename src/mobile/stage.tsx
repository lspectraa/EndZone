import type { CSSProperties, ReactNode } from 'react';
import { TeamLogo } from '../components/TeamLogo';
import type { PictureMode } from '../lib/picture';
import type { GameView, SlotGuard, TileScore, TileView, UiSnapshot } from '../types';
import { MobileTile, type TileHandlers, type TileRole } from './MobileTile';
import { Icon, Meter, type IconName } from './parts';
import { gameFor, isCommercial, meterPct, scoreLine, statusLine, tileName } from './lib/view';

export type Tab = 'home' | 'multiview' | 'news';

// ---------------------------------------------------------------------------------------------
// Wall: every shown tile, always mounted in tile order. Screens only change roles and CSS order,
// so switching Multiview ⇄ Player ⇄ PiP never restarts a stream.
// ---------------------------------------------------------------------------------------------

export interface WallTile {
  tile: TileView;
  game: GameView | undefined;
  role: TileRole;
  position: number;
  pinned: boolean;
  promoted: boolean;
  /** Picture menu choice, or null when the tile has no picture to scale. */
  crop: PictureMode | null;
}

export function Wall({
  items,
  view,
  children,
  common,
}: {
  items: WallTile[];
  view: string;
  children?: ReactNode;
  common: TileHandlers & {
    listening: number | null;
    now: number;
    masterVolume: number;
    masterMuted: boolean;
    sampleMs: (role: TileRole, tile: TileView) => number | null;
    maxHeight: number | null;
    directorOn: boolean;
    captions: boolean;
    /** The break band's "Listen to …" game for this tile. */
    listenTo: (tile: number) => { tile: number; label: string } | null;
  };
}) {
  const sorted = [...items].sort((a, b) => a.tile.index - b.tile.index);
  const bare = view === 'single' || view === 'player';
  return (
    <div className="m-wall" data-view={view}>
      {sorted.map((w) => (
        <MobileTile
          key={w.tile.index}
          bare={bare}
          tile={w.tile}
          game={w.game}
          role={w.role}
          position={w.position * 10}
          listening={common.listening === w.tile.index}
          now={common.now}
          masterVolume={common.masterVolume}
          masterMuted={common.masterMuted}
          sampleMs={common.sampleMs(w.role, w.tile)}
          maxHeight={common.maxHeight}
          pinned={w.pinned}
          promoted={w.promoted}
          crop={w.crop}
          directorOn={common.directorOn}
          captions={common.captions}
          listenTo={common.listenTo(w.tile.index)}
          onTap={common.onTap}
          onLongPress={common.onLongPress}
          onItsBack={common.onItsBack}
          onKeep={common.onKeep}
          onSwapLive={common.onSwapLive}
          onRemove={common.onRemove}
          onNotBreak={common.onNotBreak}
          onAudio={common.onAudio}
          onListen={common.onListen}
          onSources={common.onSources}
          onFrame={common.onFrame}
          onPlaybackFailed={common.onPlaybackFailed}
          onStreamError={common.onStreamError}
        />
      ))}
      {children}
    </div>
  );
}

/** Guard tags under a bench row ("Pinned", "Break grace", "Just back"). */
const GUARD_TEXT: Partial<Record<SlotGuard, string>> = {
  pinned: 'Pinned',
  break: 'Break grace',
  returning: 'Just back',
  kept: 'Kept',
};

export interface RowActions {
  onMenu: (tile: number) => void;
  onKeep: (tile: number) => void;
  onSwapLive: (tile: number) => void;
  onRemove: (tile: number) => void;
  onListen: (tile: number) => void;
}

/** 1+3 bench row info (next to its tile, same CSS order). */
export function BenchInfo({
  t,
  snap,
  score,
  position,
  guard,
  listening,
  a,
}: {
  t: TileView;
  snap: UiSnapshot;
  score: number;
  position: number;
  guard: SlotGuard | null;
  listening: boolean;
  a: RowActions;
}) {
  const g = gameFor(snap, t);
  const fin = t.brk.state === 'final';
  return (
    <div className="m-binfo" style={{ order: position * 10 + 1 } as CSSProperties}>
      <div className="m-binfo-t">
        <b className="m-mu">{g ? scoreLine(g) : tileName(t, g)}</b>
        <span className="m-st">{statusLine(g, t, snap.now)}</span>
        {fin ? (
          <span className="m-binfo-fin">
            {!t.kept && (
              <button type="button" className="m-btn xs pri" onClick={() => a.onKeep(t.index)}>
                Keep watching
              </button>
            )}
            <button type="button" className="m-btn xs" onClick={() => a.onSwapLive(t.index)}>
              Swap in live
            </button>
          </span>
        ) : (
          <span className="m-scoreline">
            <ScoreBar score={score} />
            <b>{score.toFixed(1)}</b>
            {listening && <span className="m-tag am">Audio</span>}
            {guard && GUARD_TEXT[guard] && <span className="m-tag ghost">{GUARD_TEXT[guard]}</span>}
          </span>
        )}
      </div>
      <button
        type="button"
        className="m-ib bare"
        aria-label={`More for tile ${t.index + 1}, ${tileName(t, g)}`}
        onClick={() => a.onMenu(t.index)}
      >
        <Icon name="kebab" />
      </button>
    </div>
  );
}

/** 2×2 compact rows under the grid. */
export function GridRows({
  order,
  snap,
  scores,
  listening,
  a,
}: {
  order: number[];
  snap: UiSnapshot;
  scores: Map<number, number>;
  listening: number | null;
  a: RowActions;
}) {
  return (
    <ol className="m-grows" style={{ order: 100 } as CSSProperties} aria-label="On screen">
      {order.map((i) => {
        const t = snap.tiles.find((x) => x.index === i);
        if (!t) return null;
        const g = gameFor(snap, t);
        const on = listening === i;
        return (
          <li key={i} className={t.featured ? 'pgm' : undefined}>
            <span className="n">{i + 1}</span>
            <span className="m-grows-t">
              <b className="m-mu">{g ? scoreLine(g) : tileName(t, g)}</b>
              <span className="m-st">
                {statusLine(g, t, snap.now)}
                {t.brk.state !== 'final' && <> · {(scores.get(i) ?? 0).toFixed(1)}</>}
              </span>
            </span>
            <button
              type="button"
              className={`m-ib${on ? ' on' : ''}`}
              aria-pressed={on}
              aria-label={on ? `Hearing tile ${i + 1}` : `Listen to tile ${i + 1}`}
              onClick={() => a.onListen(i)}
            >
              <Icon name={on && !t.brk.muted ? 'speaker' : 'muted'} />
            </button>
            <button
              type="button"
              className="m-ib bare"
              aria-label={`More for tile ${i + 1}`}
              onClick={() => a.onMenu(i)}
            >
              <Icon name="kebab" />
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export function ScoreBar({ score }: { score: number }) {
  return (
    <span className="m-sbar" aria-hidden="true">
      <i style={{ width: `${meterPct(score)}%` }} />
    </span>
  );
}

/** Director's queue: games in director order, with the score the director is using. */
export function DirectorQueue({
  snap,
  rows,
  shown,
  slotScores,
  cutLine = null,
  onPick,
}: {
  snap: UiSnapshot;
  rows: TileScore[];
  shown: number[];
  slotScores: Map<number, number>;
  /** Score an off-screen game needs to come on (core slot insight), or null. */
  cutLine?: number | null;
  onPick: (tile: number) => void;
}) {
  const list = rows
    .filter((r) => !r.excluded && r.tile !== snap.featured)
    .sort((a, b) => (slotScores.get(b.tile) ?? 0) - (slotScores.get(a.tile) ?? 0));
  return (
    <section className="m-queue" aria-labelledby="m-queue-h">
      <div className="m-queue-h">
        <h2 id="m-queue-h">Director’s queue</h2>
        <small>
          {cutLine != null
            ? `off-screen games need ${cutLine.toFixed(1)}`
            : 'feature score now · tap to switch'}
        </small>
      </div>
      {list.length === 0 && <p className="m-empty">No other live game right now.</p>}
      <ul>
        {list.map((r) => {
          const t = snap.tiles.find((x) => x.index === r.tile);
          const g = gameFor(snap, t);
          const on = shown.includes(r.tile);
          const s = slotScores.get(r.tile) ?? r.score;
          return (
            <li key={r.tile}>
              <button type="button" onClick={() => onPick(r.tile)}>
                {g ? (
                  <span className="lgs" aria-hidden="true">
                    <TeamLogo team={g.away} size={22} />
                    <TeamLogo team={g.home} size={22} />
                  </span>
                ) : null}
                <span className="m-queue-t">
                  <b>{g ? scoreLine(g) : r.matchup}</b>
                  <span className="m-st">
                    {statusLine(g, t, snap.now)}
                    {on ? '' : ' · off screen'}
                  </span>
                </span>
                <ScoreBar score={s} />
                <b className="m-queue-n">{s.toFixed(1)}</b>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The program's commercial: auto-muted, sound back on its own; It's back. */
export function BreakCard({
  t,
  snap,
  onBack,
}: {
  t: TileView;
  snap: UiSnapshot;
  onBack: (tile: number) => void;
}) {
  if (!isCommercial(t)) return null;
  const g = gameFor(snap, t);
  return (
    <section className="m-brkcard" aria-label="Commercial break">
      <p className="m-brkcard-k">Commercial break · auto-muted</p>
      <p className="m-brkcard-t">
        <b>{g ? tileName(t, g) : `Tile ${t.index + 1}`}</b> · sound comes back on its own
      </p>
      <div className="m-brkcard-a">
        <button type="button" className="m-btn pri sm" onClick={() => onBack(t.index)}>
          It’s back
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Chrome: dock, nav bar, toast lane
// ---------------------------------------------------------------------------------------------

export function Dock({
  volume,
  muted,
  onMute,
  onVolume,
  onControls,
  hidden,
}: {
  volume: number;
  muted: boolean;
  onMute: () => void;
  onVolume: (v: number) => void;
  onControls: () => void;
  hidden: boolean;
}) {
  return (
    <div className="m-dock" data-hidden={hidden ? '1' : undefined} inert={hidden ? true : undefined}>
      <button
        type="button"
        className={`m-ib${muted ? ' on' : ''}`}
        aria-pressed={muted}
        aria-label={muted ? 'Unmute all streams' : 'Mute all streams'}
        onClick={onMute}
      >
        <Icon name={muted ? 'muted' : 'speaker'} />
      </button>
      <Meter label="EndZone volume, all streams" value={volume} onChange={onVolume} muted={muted} />
      <span className="m-plate" aria-hidden="true">
        {volume}
      </span>
      <button type="button" className="m-btn pri" onClick={onControls}>
        <Icon name="sliders" />
        Controls
      </button>
    </div>
  );
}

const NAV: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'home', label: 'Live', icon: 'goal' },
  { id: 'multiview', label: 'Multiview', icon: 'grid' },
  { id: 'news', label: 'News', icon: 'list' },
];

export function NavBar({
  tab,
  onTab,
  playing,
  hidden,
}: {
  tab: Tab;
  onTab: (t: Tab) => void;
  playing: number;
  hidden: boolean;
}) {
  return (
    <nav
      className="m-nav"
      aria-label="Main"
      data-hidden={hidden ? '1' : undefined}
      inert={hidden ? true : undefined}
    >
      {NAV.map((n) => (
        <button
          key={n.id}
          type="button"
          className={tab === n.id ? 'on' : undefined}
          aria-current={tab === n.id ? 'page' : undefined}
          onClick={() => onTab(n.id)}
        >
          <span className="m-nav-i">
            <Icon name={n.icon} />
            {n.id === 'multiview' && playing > 0 ? (
              <em aria-label={`${playing} playing`}>{playing}</em>
            ) : null}
          </span>
          <span className="m-nav-l">{n.label}</span>
        </button>
      ))}
    </nav>
  );
}

export interface LaneToast {
  id: string;
  text: string;
  action?: { label: string; run: () => void };
  kind: 'promo' | 'info';
}

/**
 * The toast lane: a reserved band above the dock (or the nav). The stage ends above it while a
 * toast shows, so a toast never covers a tile, a final card or the dock.
 */
export function ToastLane({ toast }: { toast: LaneToast | null }) {
  return (
    <div className="m-lane" aria-live="polite" data-on={toast ? '1' : undefined}>
      {toast && (
        <div className={`m-toast ${toast.kind}`} key={toast.id}>
          <span>{toast.text}</span>
          {toast.action && (
            <button type="button" onClick={toast.action.run}>
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
