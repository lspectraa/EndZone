import { useEffect, useRef } from 'react';
import { TeamLogo } from '../components/TeamLogo';
import { QUALITIES, type Quality } from '../lib/multiview';
import type { GameView, Settings, TileView, UiSnapshot } from '../types';
import { Icon, Meter, Segmented, Sheet, Switch, type IconName } from './parts';
import type { NativeView } from './lib/useNativeMedia';
import type { LayoutChoice } from './lib/tileSlots';
import { gameFor, playableHere, scoreLine, statusLine, tileName } from './lib/view';

/** Control deck: EndZone volume (over the phone's media volume), audio, score sync, director, layout, view. */
export function ControlsSheet({
  snap,
  settings,
  listening,
  layout,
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
}: {
  snap: UiSnapshot;
  settings: Settings;
  listening: number | null;
  layout: LayoutChoice;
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
}) {
  const lt = snap.tiles.find((t) => t.index === listening);
  const lg = gameFor(snap, lt);
  const name = lt ? tileName(lt, lg) : 'nothing';
  const sys =
    native.systemVolume != null && native.systemMax
      ? Math.round((native.systemVolume / native.systemMax) * 100)
      : null;
  return (
    <Sheet
      id="m-ctl"
      title="Controls"
      kicker={lt ? `Audio · T${lt.index + 1} ${name}` : 'Control room'}
      onClose={onClose}
    >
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
          <b>Audio{lt ? ` on T${lt.index + 1}` : ''}</b>
          <small>{snap.directorOn ? 'follows the director' : 'your pick'}</small>
        </div>
        <p className="m-hint">
          Hearing <b>{name}</b>. Breaks and finals auto-mute; the sound comes back on its own.
        </p>
        <Switch
          checked={snap.directorOn}
          onChange={onDirector}
          label="Director"
          sub={
            snap.directorOn ? 'Cutting · audio follows the program' : 'Off · tap a tile’s speaker to listen'
          }
        />
      </div>
      {lt && (
        <div className="m-card">
          <div className="m-card-h">
            <b>Score sync · T{lt.index + 1}</b>
            <small>{lt.delayLocked ? 'set by you' : 'auto'}</small>
          </div>
          <div className="m-sync">
            <button
              type="button"
              className="m-ib"
              aria-label="Scores half a second earlier"
              onClick={() => onNudge(lt.index, -500)}
            >
              <Icon name="minus" />
            </button>
            <span className="m-plate wide">
              {lt.delayMs >= 0 ? '+' : ''}
              {(lt.delayMs / 1000).toFixed(1)}s
            </span>
            <button
              type="button"
              className="m-ib"
              aria-label="Scores half a second later"
              onClick={() => onNudge(lt.index, 500)}
            >
              <Icon name="plus" />
            </button>
            <button
              type="button"
              className="m-btn xs"
              onClick={() => onFollow(lt.index, true)}
              disabled={!lt.delayLocked}
            >
              Auto
            </button>
          </div>
        </div>
      )}
      <div className="m-card">
        <div className="m-card-h">
          <b>Layout</b>
          <small>Auto follows rotation and how many games are on</small>
        </div>
        <Segmented
          label="Layout"
          className="compact"
          value={layout}
          onChange={onLayout}
          options={[
            { value: 'auto', label: 'Auto', aria: 'Auto layout' },
            { value: 'single', label: '1', aria: 'Single game' },
            { value: 'one_plus_three', label: '1+3', aria: 'One plus three' },
            { value: 'grid', label: '2×2', aria: 'Two by two' },
          ]}
        />
      </div>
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

export interface SlabItem {
  id: string;
  label: string;
  sub: string;
  icon: IconName;
  run: () => void;
  disabled?: boolean;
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
          Tile {tile.index + 1}
          <span className="hash" />
          <span className="m">{name}</span>
        </p>
        <h2 id="m-slab-t" className="sr-only">
          Tile {tile.index + 1}, {name}
        </h2>
        <ol>
          {items.map((it, i) => (
            <li key={it.id} style={{ ['--i' as string]: i }}>
              <button
                ref={i === 0 ? first : undefined}
                type="button"
                className="m-slab-i"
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

/** Swap game: what can take this screen (streams off screen, then games to find a stream for). */
export function SwapSheet({
  snap,
  tile,
  shown,
  liveOnly,
  spoilerFree,
  onPick,
  onFind,
  onClose,
}: {
  snap: UiSnapshot;
  tile: number | null;
  shown: number[];
  liveOnly: boolean;
  spoilerFree: boolean;
  onPick: (incoming: number) => void;
  onFind: (g: GameView) => void;
  onClose: () => void;
}) {
  const off = snap.tiles.filter(
    (t) => playableHere(t) && !shown.includes(t.index) && (!liveOnly || t.brk.state !== 'final'),
  );
  const streamless = snap.games.filter(
    (g) =>
      !snap.tiles.some((t) => t.gameId === g.id && t.source) &&
      (g.status === 'in_progress' || g.status === 'halftime' || (!liveOnly && g.status === 'scheduled')),
  );
  return (
    <Sheet
      id="m-swap"
      title={tile == null ? 'Add a game' : `Swap tile ${tile + 1}`}
      kicker="Pick a game"
      onClose={onClose}
    >
      {off.length === 0 && streamless.length === 0 && <p className="m-empty">No other game to put on.</p>}
      {off.length > 0 && (
        <ul className="m-picks" aria-label="Streams off screen">
          {off.map((t) => {
            const g = gameFor(snap, t);
            return (
              <li key={t.index}>
                <button type="button" onClick={() => onPick(t.index)}>
                  {g && (
                    <span className="lgs" aria-hidden="true">
                      <TeamLogo team={g.away} size={22} />
                      <TeamLogo team={g.home} size={22} />
                    </span>
                  )}
                  <span>
                    <b>{g ? scoreLine(g, spoilerFree) : tileName(t, g)}</b>
                    <small>{statusLine(g, t, snap.now)}</small>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {streamless.length > 0 && (
        <ul className="m-picks" aria-label="Find a stream">
          {streamless.map((g) => (
            <li key={g.id}>
              <button type="button" onClick={() => onFind(g)}>
                <span className="lgs" aria-hidden="true">
                  <TeamLogo team={g.away} size={22} />
                  <TeamLogo team={g.home} size={22} />
                </span>
                <span>
                  <b>{scoreLine(g, spoilerFree)}</b>
                  <small>Find a stream</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
