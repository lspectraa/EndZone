import type { CSSProperties, ReactNode } from 'react';
import { TeamLogo } from '../components/TeamLogo';
import type { PictureMode } from '../lib/picture';
import type { GameView, TileScore, TileView, UiSnapshot } from '../types';
import { MobileTile, type TileHandlers, type TileRole } from './MobileTile';
import { SectionHead } from './chrome';
import { Icon } from './parts';
import { NAV, type Tab } from './lib/nav';
import { LAYOUT_TEXT, nextLayout, type Layout } from './lib/tileSlots';
import { gameFor, reasonFor, scoreLine, statusLine } from './lib/view';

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
    landscape: boolean;
    listening: number | null;
    now: number;
    masterVolume: number;
    masterMuted: boolean;
    sampleMs: (role: TileRole, tile: TileView) => number | null;
    maxHeight: number | null;
    directorOn: boolean;
    /** The score and the clock on the pictures (Settings). */
    scorebug?: boolean;
    captions: boolean;
    /** The break band's "Listen to …" game for this tile. */
    listenTo: (tile: number) => { tile: number; label: string } | null;
  };
}) {
  const sorted = [...items].sort((a, b) => a.tile.index - b.tile.index);
  const bare = view === 'single' || view === 'player';
  const plain = view === 'player' && !common.landscape;
  /** Upright 1+3 is a grid of six: the games beside the program share one row of it. */
  const small = Math.min(3, Math.max(1, items.filter((w) => w.role === 'bench').length));
  return (
    <div className="m-wall" data-view={view} style={{ ['--m-span' as string]: 6 / small } as CSSProperties}>
      {sorted.map((w) => (
        <MobileTile
          key={w.tile.index}
          bare={bare}
          plain={plain}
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
          scorebug={common.scorebug}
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
          onPicture={common.onPicture}
          onFrame={common.onFrame}
          onPlaybackFailed={common.onPlaybackFailed}
          onStreamError={common.onStreamError}
        />
      ))}
      {children}
    </div>
  );
}

/** Director's queue: games in director order, each a card with its reason in words (ez-033). */
export function DirectorQueue({
  snap,
  rows,
  shown,
  slotScores,
  onPick,
}: {
  snap: UiSnapshot;
  rows: TileScore[];
  shown: number[];
  /** Slot scores from the core. The queue is ordered by them, highest first. */
  slotScores: Map<number, number>;
  onPick: (tile: number) => void;
}) {
  const list = rows
    .filter((r) => !r.excluded && r.tile !== snap.featured)
    .sort((a, b) => (slotScores.get(b.tile) ?? 0) - (slotScores.get(a.tile) ?? 0));
  return (
    <section className="m-queue" aria-labelledby="m-queue-h">
      <SectionHead
        id="m-queue-h"
        title="Director’s queue"
        count={
          list.length > 0 && (
            <>
              <span className="sr-only">next up, in order: </span>
              {list.length} {list.length === 1 ? 'game' : 'games'}
            </>
          )
        }
      />
      {list.length === 0 && <p className="m-empty">No other live game right now.</p>}
      <ul>
        {list.map((r, i) => {
          const t = snap.tiles.find((x) => x.index === r.tile);
          const g = gameFor(snap, t);
          const on = shown.includes(r.tile);
          return (
            <li key={r.tile} style={{ ['--qc' as string]: g?.home.color } as CSSProperties}>
              <button type="button" onClick={() => onPick(r.tile)}>
                <span className="m-queue-rk" aria-hidden="true">
                  {i + 1}
                </span>
                {g ? (
                  <span className="lgs" aria-hidden="true">
                    <TeamLogo team={g.away} size={24} />
                    <TeamLogo team={g.home} size={24} />
                  </span>
                ) : null}
                <span className="m-queue-t">
                  <b>{g ? scoreLine(g) : r.matchup}</b>
                  <span className="m-st">
                    {statusLine(g, t, snap.now)}
                    {on ? '' : ' · off screen'}
                  </span>
                </span>
                <span className="m-queue-why">{reasonFor(snap, r.tile)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Chrome: dock, nav bar, toast lane
// ---------------------------------------------------------------------------------------------

/**
 * The quick controls under the thumb (ez-033): the layout, the director, the sound and the Controls
 * sheet, which has the volume. In the player sideways the first one goes back to the multiview.
 */
export function Dock({
  layout,
  onLayout,
  back = null,
  directorOn,
  onDirector,
  heard,
  volume,
  muted,
  onMute,
  onControls,
  onUse,
  hidden,
}: {
  layout: Layout;
  onLayout: (next: Layout) => void;
  /** The player: back to where it was opened from ("Live", "multiview"), in the place of Layout. */
  back?: { to: string; run: () => void } | null;
  directorOn: boolean;
  onDirector: (on: boolean) => void;
  /** What is heard: "PGM", "T3", or "None". */
  heard: string;
  volume: number;
  muted: boolean;
  onMute: () => void;
  onControls: () => void;
  /** Any touch or key on the bar: it stays while it is used. */
  onUse: () => void;
  hidden: boolean;
}) {
  const next = nextLayout(layout);
  const sound = muted ? 'Muted' : `${heard} · ${volume}%`;
  return (
    <div
      className="m-dock"
      role="group"
      aria-label="Quick controls"
      data-hidden={hidden ? '1' : undefined}
      inert={hidden ? true : undefined}
      onPointerDown={onUse}
      onPointerMove={onUse}
      onPointerUp={onUse}
      onKeyDown={onUse}
    >
      {back ? (
        <button type="button" className="m-dockb" aria-label={`Back to ${back.to}`} onClick={back.run}>
          <b>
            <Icon name="back" />
            Back
          </b>
          <small>{back.to}</small>
        </button>
      ) : (
        <button
          type="button"
          className="m-dockb"
          aria-label={`Layout ${LAYOUT_TEXT[layout]}. Switch to ${LAYOUT_TEXT[next]}`}
          onClick={() => onLayout(next)}
        >
          <b>
            <Icon name="grid" />
            {LAYOUT_TEXT[layout]}
          </b>
          <small>Layout</small>
        </button>
      )}
      <button
        type="button"
        className={`m-dockb${directorOn ? ' on' : ''}`}
        aria-pressed={directorOn}
        onClick={() => onDirector(!directorOn)}
      >
        <b>Director</b> <small>{directorOn ? 'On' : 'Off'}</small>
      </button>
      <button
        type="button"
        className="m-dockb"
        aria-label={`Audio, ${sound}. ${muted ? 'Unmute' : 'Mute'} all streams`}
        onClick={onMute}
      >
        <b>
          <Icon name={muted ? 'muted' : 'speaker'} />
          Audio
        </b>
        <small>{sound}</small>
      </button>
      <button type="button" className="m-dockb pri" onClick={onControls}>
        <b>
          <Icon name="sliders" />
        </b>
        <small>Controls</small>
      </button>
    </div>
  );
}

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
          <Icon name={n.icon} />
          <span className="m-nav-l">{n.label}</span>
          {n.id === 'multiview' && playing > 0 ? (
            <em>
              {playing}
              <span className="sr-only"> playing</span>
            </em>
          ) : null}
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
 * toast shows, so a toast never covers a tile, a final card or the dock. `over`: a sheet, a menu
 * or Settings is open, and the lane sits on top of it.
 */
export function ToastLane({ toast, over }: { toast: LaneToast | null; over: boolean }) {
  return (
    <div
      className="m-lane"
      aria-live="polite"
      data-on={toast ? '1' : undefined}
      data-over={over ? '1' : undefined}
    >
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
