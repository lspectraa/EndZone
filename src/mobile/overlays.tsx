import { useEffect, useRef } from 'react';
import { beforeStart, startsText } from '../lib/beforeStart';
import { FOLLOW_TEXT, sameScope, type ListScope } from '../lib/followList';
import { momentsNote, MOMENTS_TEXT, NO_MOMENTS } from '../lib/moments';
import { QUALITIES, type Quality } from '../lib/multiview';
import { PICTURE_MODES, PICTURE_TEXT, pictureHint, pictureLabel, type PictureMode } from '../lib/picture';
import type { ListFollow } from '../lib/useFollowList';
import type { GameView, Settings, SlotsView, TileView, UiSnapshot } from '../types';
import { Icon, Marks, Meter, Segmented, Sheet, Switch, type IconName } from './parts';
import type { NativeView } from './lib/useNativeMedia';
import {
  layoutChoices,
  MAX_MOBILE_TILES,
  ORIENTATION_TEXT,
  type LayoutChoice,
  type Orientation,
} from './lib/tileSlots';
import { gameFor, playableHere, scoreLine, statusLine, tileName } from './lib/view';

/**
 * Control deck: the followed list, EndZone volume (over the phone's media volume), audio, score sync,
 * director, layout, view.
 */
export function ControlsSheet({
  snap,
  settings,
  listening,
  syncTile = null,
  captions,
  layout,
  orientation,
  quality,
  native,
  onClose,
  onVolume,
  onMute,
  onDirector,
  onNudge,
  onFollow,
  onLayout,
  onQuality,
  onCaptions,
  follow = null,
  onList,
  onMoments,
}: {
  snap: UiSnapshot;
  settings: Settings;
  listening: number | null;
  /** Score sync for this tile (the tile menu's Score sync); else the listening tile. */
  syncTile?: number | null;
  captions: boolean;
  /** The layout of the way the phone is held. */
  layout: LayoutChoice;
  orientation: Orientation;
  quality: Quality;
  native: NativeView;
  onClose: () => void;
  onVolume: (v: number) => void;
  onMute: () => void;
  onDirector: (on: boolean) => void;
  onNudge: (tile: number, deltaMs: number) => void;
  onFollow: (tile: number, on: boolean) => void;
  onLayout: (l: LayoutChoice) => void;
  onQuality: (q: Quality) => void;
  onCaptions: (on: boolean) => void;
  /**
   * Watch a Recommended today list (ez-027). `onList` opens the picker. The multiview shows nothing
   * else for it, so this card comes first (ez-031).
   */
  follow?: ListFollow | null;
  onList?: () => void;
  /** Catch me up: the Moments timeline (ez-056). */
  onMoments?: () => void;
}) {
  const moments = snap.moments ?? NO_MOMENTS;
  const pickList = useRef<HTMLButtonElement>(null);
  const lt = snap.tiles.find((t) => t.index === listening);
  const lg = gameFor(snap, lt);
  // After Mute (`clear_audio`) the listening tile is silent but not auto-muted: nothing is heard.
  const name = lt && (lt.audible || lt.brk.muted) ? tileName(lt, lg) : 'nothing';
  const st = snap.tiles.find((t) => t.index === (syncTile ?? listening ?? snap.featured));
  const sync = st ? (
    <div className="m-card" data-card="sync">
      <div className="m-card-h">
        <b>Score sync · {tileName(st, gameFor(snap, st))}</b>
        <small>{st.delayLocked ? 'set by you' : 'auto'}</small>
      </div>
      <div className="m-sync">
        <button
          type="button"
          className="m-ib"
          aria-label={`Scores half a second earlier, tile ${st.index + 1}`}
          onClick={() => onNudge(st.index, -500)}
        >
          <Icon name="minus" />
        </button>
        <span className="m-plate wide">
          {st.delayMs >= 0 ? '+' : ''}
          {(st.delayMs / 1000).toFixed(1)}s
        </span>
        <button
          type="button"
          className="m-ib"
          aria-label={`Scores half a second later, tile ${st.index + 1}`}
          onClick={() => onNudge(st.index, 500)}
        >
          <Icon name="plus" />
        </button>
        <button
          type="button"
          className="m-btn xs"
          onClick={() => onFollow(st.index, true)}
          disabled={!st.delayLocked}
        >
          Auto
        </button>
      </div>
    </div>
  ) : null;
  const followed = follow?.followed ?? null;
  const sys =
    native.systemVolume != null && native.systemMax
      ? Math.round((native.systemVolume / native.systemMax) * 100)
      : null;
  return (
    <Sheet
      id="m-ctl"
      title="Controls"
      kicker={lt ? `Audio · ${tileName(lt, lg)}` : 'Control room'}
      onClose={onClose}
    >
      {syncTile != null && sync}
      {follow && (
        <div className="m-card" data-card="list">
          <div className="m-card-h">
            <b>{FOLLOW_TEXT.title}</b>
            <small>{followed ? FOLLOW_TEXT.kicker : FOLLOW_TEXT.none}</small>
          </div>
          {followed && (
            <>
              <p className="m-listname">{followed.label}</p>
              <p className="m-liststat">{followed.status}</p>
            </>
          )}
          <div className="m-row2">
            <button ref={pickList} type="button" className="m-btn sm" onClick={onList}>
              {followed ? FOLLOW_TEXT.switch : FOLLOW_TEXT.choose}
            </button>
            {followed && (
              <button
                type="button"
                className="m-btn sm"
                aria-label={`${FOLLOW_TEXT.stop} following ${followed.label}`}
                onClick={() => {
                  // Stop goes away with the list, so focus moves to the button that stays.
                  pickList.current?.focus();
                  follow.stop();
                }}
              >
                {FOLLOW_TEXT.stop}
              </button>
            )}
          </div>
        </div>
      )}
      {onMoments && (
        <div className="m-card" data-card="moments">
          <div className="m-card-h">
            <b>{MOMENTS_TEXT.title}</b>
            <small>{momentsNote(moments, snap.now)}</small>
          </div>
          {moments.length === 0 ? <p className="m-hint">{MOMENTS_TEXT.emptyShort}</p> : null}
          <div className="m-row2">
            <button type="button" className="m-btn sm" onClick={onMoments}>
              {MOMENTS_TEXT.open}
            </button>
          </div>
        </div>
      )}
      <div className="m-card">
        <div className="m-card-h">
          <b>EndZone volume</b>
          <small>all streams · over phone media</small>
        </div>
        <div className="m-volrow">
          <button
            type="button"
            className={`m-ib${settings.masterMuted ? ' on' : ''}`}
            aria-pressed={settings.masterMuted}
            aria-label={settings.masterMuted ? 'Unmute all streams' : 'Mute all streams'}
            onClick={onMute}
          >
            <Icon name={settings.masterMuted ? 'muted' : 'speaker'} />
          </button>
          <Meter
            label="EndZone volume"
            value={settings.masterVolume}
            onChange={onVolume}
            muted={settings.masterMuted}
          />
          <span className="m-plate">{settings.masterVolume}</span>
        </div>
        <div className="m-readout">
          <span>
            <b>EndZone {settings.masterMuted ? 'muted' : settings.masterVolume}</b>
            <small>this app</small>
          </span>
          <span>
            <b>Phone media {sys == null ? '—' : `${sys}%`}</b>
            <small>side keys · Bluetooth</small>
          </span>
        </div>
      </div>
      <div className="m-card">
        <div className="m-card-h">
          <b>Audio</b>
          <small>{snap.directorOn ? 'follows the director' : 'your pick'}</small>
        </div>
        <p className="m-hint">
          Hearing <b>{name}</b>. Breaks and finals auto-mute; the sound comes back on its own.
        </p>
        <Switch
          checked={snap.directorOn}
          onChange={onDirector}
          label="Director"
          sub={snap.directorOn ? 'Cutting · audio follows the program' : 'Off · listen from the tile menu'}
        />
        <Switch
          checked={captions}
          onChange={onCaptions}
          label="Captions"
          sub="Closed captions on the game you hear, when its stream has them"
        />
      </div>
      {syncTile == null && sync}
      <LayoutCard slots={snap.slots ?? null} layout={layout} orientation={orientation} onLayout={onLayout} />
      <div className="m-card">
        <div className="m-card-h">
          <b>View</b>
          <small>quality cap</small>
        </div>
        <Segmented
          label="Quality"
          value={quality}
          onChange={onQuality}
          options={QUALITIES.map((q) => ({ value: q.id, label: q.short[0], sub: q.short[1] }))}
        />
        {native.available && native.pipSupported && (
          <div className="m-row2">
            <button type="button" className="m-btn sm" onClick={native.enterPip}>
              <Icon name="pip" />
              PiP
            </button>
          </div>
        )}
      </div>
    </Sheet>
  );
}

/**
 * The multiview's layout for one way of holding the phone: in Controls the way it is held now, in
 * Settings › Multiview both (ez-040).
 */
export function LayoutCard({
  slots,
  layout,
  orientation,
  onLayout,
}: {
  slots: SlotsView | null;
  layout: LayoutChoice;
  orientation: Orientation;
  onLayout: (l: LayoutChoice) => void;
}) {
  return (
    <div className="m-card">
      <div className="m-card-h">
        <b>Layout · {ORIENTATION_TEXT[orientation].toLowerCase()}</b>
        <small>
          {slots
            ? `${slots.order.length} of ${MAX_MOBILE_TILES} games · `
            : `Up to ${MAX_MOBILE_TILES} games · `}
          Auto follows how many games are on
        </small>
      </div>
      <Segmented
        label={`Layout ${ORIENTATION_TEXT[orientation].toLowerCase()}`}
        className="compact"
        value={layout}
        onChange={onLayout}
        options={layoutChoices(orientation)}
      />
    </div>
  );
}

export interface SlabItem {
  id: string;
  label: string;
  sub: string;
  icon: IconName;
  run: () => void;
  disabled?: boolean;
  /** Starts the leave group (Remove, Sources), as the desktop menu's rule does. */
  sep?: boolean;
  danger?: boolean;
}

/** Long-press menu: Persona-style slabs, keyboard navigable. */
export function SlabMenu({
  tile,
  game,
  items,
  onClose,
}: {
  tile: TileView;
  game: GameView | undefined;
  items: SlabItem[];
  onClose: () => void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  const prev = useRef<HTMLElement | null>(null);
  useEffect(() => {
    prev.current = document.activeElement as HTMLElement | null;
    first.current?.focus();
    return () => prev.current?.focus?.();
  }, []);
  const name = tileName(tile, game);
  return (
    <div
      className="m-slab"
      data-dense={items.length > 8 ? '1' : undefined}
      role="dialog"
      aria-modal="true"
      aria-labelledby="m-slab-t"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const bs = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>('.m-slab-i:not(:disabled)'),
          );
          const i = bs.indexOf(document.activeElement as HTMLButtonElement);
          bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length]?.focus();
        }
      }}
    >
      <div className="m-slab-scrim" onClick={onClose} aria-hidden="true" />
      <div className="m-slab-body">
        <p className="kick" aria-hidden="true">
          <span className="m">{name}</span>
        </p>
        <h2 id="m-slab-t" className="sr-only">
          Tile {tile.index + 1}, {name}
        </h2>
        <ol>
          {items.map((it, i) => (
            <li key={it.id} style={{ ['--i' as string]: i }} className={it.sep ? 'sep' : undefined}>
              <button
                ref={i === 0 ? first : undefined}
                type="button"
                className={`m-slab-i${it.danger ? ' danger' : ''}`}
                data-item={it.id}
                disabled={it.disabled}
                onClick={() => {
                  it.run();
                  onClose();
                }}
              >
                <span className="n" aria-hidden="true">
                  {i + 1}
                </span>
                <Icon name={it.icon} />
                <span className="t">
                  <b>{it.label}</b>
                  <small>{it.sub}</small>
                </span>
              </button>
            </li>
          ))}
        </ol>
        <button type="button" className="m-btn ghost m-slab-back" onClick={onClose}>
          <Icon name="close" />
          Back
        </button>
      </div>
    </div>
  );
}

/**
 * Swap game: what can take this screen. Another tile on screen trades places with it (as the
 * desktop's "Trade"), then streams off screen, then games to find a stream for. Footer: Sources,
 * Remove tile.
 */
export function SwapSheet({
  snap,
  tile,
  shown,
  liveOnly,
  required,
  onPick,
  onTrade,
  onFind,
  onSources,
  onRemove,
  onClose,
}: {
  snap: UiSnapshot;
  tile: number | null;
  shown: number[];
  liveOnly: boolean;
  /** The tile holds the audio or is the program: a pick hands that role to the new game. */
  required: boolean;
  onPick: (incoming: number) => void;
  onTrade: (other: number) => void;
  onFind: (g: GameView) => void;
  onSources: () => void;
  onRemove: (() => void) | null;
  onClose: () => void;
}) {
  const trade =
    tile == null
      ? []
      : snap.tiles.filter(
          (t) => t.index !== tile && shown.includes(t.index) && (!liveOnly || t.brk.state !== 'final'),
        );
  const off = snap.tiles.filter(
    (t) => playableHere(t) && !shown.includes(t.index) && (!liveOnly || t.brk.state !== 'final'),
  );
  const streamless = snap.games.filter(
    (g) =>
      !snap.tiles.some((t) => t.gameId === g.id && t.source) &&
      (g.status === 'in_progress' || g.status === 'halftime' || (!liveOnly && g.status === 'scheduled')),
  );
  /** Play is on. Halftime, a delay, a commercial or a final is in the row's own line. */
  const live = (t: TileView) => {
    const g = gameFor(snap, t);
    return t.brk.state === 'live' && (!g || g.status === 'in_progress');
  };
  const row = (t: TileView, tag: string | null, run: () => void) => {
    const g = gameFor(snap, t);
    return (
      <li key={t.index}>
        <button type="button" onClick={run}>
          {g && <Marks g={g} />}
          <span className="t">
            <b>{g ? scoreLine(g) : tileName(t, g)}</b>
            <small>{statusLine(g, t, snap.now)}</small>
          </span>
          {tag && <span className="m-tag ghost">{tag}</span>}
        </button>
      </li>
    );
  };
  return (
    <Sheet
      id="m-swap"
      title={tile == null ? 'Add a game' : liveOnly ? 'Swap in a live game' : 'Swap game'}
      kicker="Pick a game"
      onClose={onClose}
    >
      {trade.length + off.length + streamless.length === 0 && (
        <p className="m-empty">No other game to put on.</p>
      )}
      {trade.length > 0 && (
        <>
          <h3 className="m-picks-h">On screen · trade places</h3>
          <ul className="m-picks" aria-label="Trade places with a tile on screen">
            {trade.map((t) => row(t, 'Trade', () => onTrade(t.index)))}
          </ul>
        </>
      )}
      {off.length > 0 && (
        <>
          <h3 className="m-picks-h">Off screen</h3>
          {required && tile != null && (
            <p className="m-hint m-listhint">
              This game has the audio or is the program. The one you pick takes that over.
            </p>
          )}
          <ul className="m-picks" aria-label="Streams off screen">
            {off.map((t) => row(t, live(t) ? 'Live' : null, () => onPick(t.index)))}
          </ul>
        </>
      )}
      {streamless.length > 0 && (
        <>
          <h3 className="m-picks-h">No stream yet</h3>
          <ul className="m-picks" aria-label="Find a stream">
            {streamless.map((g) => (
              <li key={g.id}>
                <button type="button" disabled={beforeStart(g, snap.now)} onClick={() => onFind(g)}>
                  <Marks g={g} />
                  <span>
                    <b>{scoreLine(g)}</b>
                    <small>{beforeStart(g, snap.now) ? startsText(g, snap.now) : 'Find a stream'}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="m-row2 m-swap-foot">
        <button type="button" className="m-btn sm" onClick={onSources}>
          <Icon name="plug" />
          Sources
        </button>
        {onRemove && (
          <button type="button" className="m-btn sm ghost" onClick={onRemove}>
            <Icon name="remove" />
            Remove tile
          </button>
        )}
      </div>
    </Sheet>
  );
}

/** Picture: how this tile scales its stream, the default or its own (the desktop's Picture menu, ez-071). */
export function PictureSheet({
  tile,
  game,
  own,
  base,
  onPick,
  onDefault,
  onClose,
}: {
  tile: TileView;
  game: GameView | undefined;
  /** This tile's own picture, or null while it follows the default. */
  own: PictureMode | null;
  /** The default, for every tile without its own. */
  base: PictureMode;
  /** Null: use the default. */
  onPick: (mode: PictureMode | null) => void;
  onDefault: (mode: PictureMode) => void;
  onClose: () => void;
}) {
  const row = (mode: PictureMode | null, label: string, detail: string) => (
    <button
      key={label}
      type="button"
      role="radio"
      aria-checked={mode === own}
      className={mode === own ? 'on' : undefined}
      onClick={() => onPick(mode)}
    >
      <span className="t">
        <b>{label}</b>
        <small>{detail}</small>
      </span>
      {mode === own && <Icon name="check" />}
    </button>
  );
  return (
    <Sheet id="m-pic" title={PICTURE_TEXT.title} kicker={tileName(tile, game)} onClose={onClose}>
      <div
        className="m-picks m-radio"
        role="radiogroup"
        aria-label={`${PICTURE_TEXT.title}, tile ${tile.index + 1}`}
      >
        {row(null, PICTURE_TEXT.useDefault, pictureLabel(base))}
        {PICTURE_MODES.map((m) => row(m, pictureLabel(m), pictureHint(m)))}
      </div>
      <p className="m-hint m-listhint">{PICTURE_TEXT.hint}</p>
      {own && own !== base && (
        <div className="m-row2 m-swap-foot">
          <button type="button" className="m-btn sm" onClick={() => onDefault(own)}>
            {`${PICTURE_TEXT.setDefault}: ${pictureLabel(own)}`}
          </button>
        </div>
      )}
    </Sheet>
  );
}

/** Which Recommended today list the multiview follows (ez-027): one of the day's lists, or none. */
export function ListSheet({
  follow,
  onPick,
  onClose,
}: {
  follow: ListFollow;
  /** Null stops following. */
  onPick: (scope: ListScope | null) => void;
  onClose: () => void;
}) {
  const now = follow.followed?.scope ?? null;
  const lists = follow.choices();
  const row = (scope: ListScope | null, label: string, detail: string) => {
    const on = scope == null ? now == null : now != null && sameScope(scope, now);
    return (
      <button key={label} type="button" role="radio" aria-checked={on} onClick={() => onPick(scope)}>
        <span className="t">
          <b>{label}</b>
          <small>{detail}</small>
        </span>
        {on && <Icon name="check" />}
      </button>
    );
  };
  return (
    <Sheet id="m-list" title={FOLLOW_TEXT.title} kicker={FOLLOW_TEXT.watch} onClose={onClose}>
      <div className="m-picks m-radio" role="radiogroup" aria-label={FOLLOW_TEXT.title}>
        {row(null, FOLLOW_TEXT.off, FOLLOW_TEXT.offNote)}
        {lists.map((c) => row(c.scope, c.label, c.detail))}
      </div>
      <p className="m-hint m-listhint">{lists.length === 0 ? FOLLOW_TEXT.noLists : FOLLOW_TEXT.hint}</p>
    </Sheet>
  );
}
