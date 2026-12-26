import type { CSSProperties } from 'react';
import type { PictureMode } from '../lib/picture';
import type { GameView, TileScore, TileView, UiSnapshot } from '../types';
import { MobileTile, type TileHandlers, type TileRole } from './MobileTile';
import { SectionHead } from './chrome';
import { Icon, Marks } from './parts';
import { NAV, type Tab } from './lib/nav';
import { choiceText, nextChoice, type LayoutChoice } from './lib/tileSlots';
import { gameFor, reasonFor, scoreLine, statusLine } from './lib/view';

// ---------------------------------------------------------------------------------------------
// Wall: every shown tile, always mounted in tile order. Screens only change roles and CSS order,
// so another layout, a turn of the phone and PiP never restart a stream.
// ---------------------------------------------------------------------------------------------

export interface WallTile {
  tile: TileView;
  game: GameView | undefined;
  role: TileRole;
  position: number;
  pinned: boolean;
  promoted: boolean;
  /** "Keep MICH": the game this one replaced can come back. On the tile for a few seconds. */
  keep?: string | null;
  /** Picture menu choice, or null when the tile has no picture to scale. */
  crop: PictureMode | null;
}

export function Wall({
  items,
  view,
  common,
}: {
  items: WallTile[];
  view: string;
  common: TileHandlers & {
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
  const bare = view === 'single';
  /**
   * The games beside the program share one row of six columns upright, and one column sideways: as many
   * rows as there are of them.
   */
  const small = Math.min(3, Math.max(1, items.filter((w) => w.role === 'bench').length));
  return (
    <div
      className="m-wall"
      data-view={view}
      style={{ ['--m-span' as string]: 6 / small, ['--m-rows' as string]: small } as CSSProperties}
    >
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
          keep={w.keep}
          crop={w.crop}
          directorOn={common.directorOn}
          scorebug={common.scorebug}
          captions={common.captions}
          listenTo={common.listenTo(w.tile.index)}
          onTap={common.onTap}
          onLongPress={common.onLongPress}
          onItsBack={common.onItsBack}
          onKeep={common.onKeep}
          onKeepOut={common.onKeepOut}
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
                {g ? <Marks g={g} size={24} /> : null}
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
// Chrome: dock, nav bar, error lane
// ---------------------------------------------------------------------------------------------

/**
 * The quick controls under the thumb (ez-033): the layout for the way the phone is held, the director,
 * the sound and the Controls sheet, which has the volume.
 */
export function Dock({
  layout,
  onLayout,
  one = null,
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
  /** The saved choice. */
  layout: LayoutChoice;
  onLayout: (next: LayoutChoice) => void;
  /** One game was picked out of several: the button brings the others back. */
  one?: (() => void) | null;
  directorOn: boolean;
  onDirector: (on: boolean) => void;
  /** What is heard: "PGM", "BOS–LAL", or "None". */
  heard: string;
  volume: number;
  muted: boolean;
  onMute: () => void;
  onControls: () => void;
  /** Any touch or key on the bar: it stays while it is used. */
  onUse: () => void;
  hidden: boolean;
}) {
  const next = nextChoice(layout);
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
      {one ? (
        <button type="button" className="m-dockb" aria-label="Show all games" onClick={one}>
          <b>
            <Icon name="grid" />
            All
          </b>
          <small>Games</small>
        </button>
      ) : (
        <button
          type="button"
          className="m-dockb"
          aria-label={`Layout: ${choiceText(layout).aria}. Switch to ${choiceText(next).aria}`}
          onClick={() => onLayout(next)}
        >
          <b>
            <Icon name="grid" />
            {choiceText(layout).label}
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

/** Multiview with nothing on screen: Live is where a game is picked. */
export function EmptyMultiview({ onLive }: { onLive: () => void }) {
  return (
    <div className="m-empty-card">
      <b>No games on screen</b>
      <p>Watch a game on Live, or add one to the multiview.</p>
      <button type="button" className="m-btn sm" onClick={onLive}>
        Live
      </button>
    </div>
  );
}

/** Something went wrong, or was refused. */
export interface LaneError {
  id: string;
  text: string;
}

/**
 * The lane above the dock (or the nav), for errors only (ez-040). Everything else is only read out
 * (`say` in MobileApp): the screen itself shows what a tap did. The page ends above the lane while an
 * error shows, so it never covers a game or the dock. `over`: a sheet, a menu or Settings is open, and
 * the lane sits on top of it.
 */
export function ErrorLane({ error, over }: { error: LaneError | null; over: boolean }) {
  return (
    <div
      className="m-lane"
      aria-live="polite"
      data-on={error ? '1' : undefined}
      data-over={over ? '1' : undefined}
    >
      {error && (
        <div className="m-toast error" key={error.id}>
          <Icon name="alert" />
          <span>{error.text}</span>
        </div>
      )}
    </div>
  );
}
