import {
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { QUALITIES, type Quality } from '../lib/multiview';
import { LAYOUT_GROUPS, layoutInfo, type NamedLayout } from '../lib/slots';
import { KickerLine } from './Heading';
import { CaptionsIcon, ChevronIcon, FullscreenIcon, MuteIcon, PopOutIcon, SpeakerIcon } from './icons';

export type DockMenu = 'layout' | 'quality' | null;

/** "Audio on T#" read-out (NOTES "How the mockup shows these rules": bar and strip). */
export interface AudioReadout {
  /** "T3", or "none". */
  tile: string;
  /** "CWT–IWS", or "Nothing on air". */
  who: string;
  /** "Follows director" / "Stays on this tile" / "Auto-muted · commercial" / "Pick a tile or press A". */
  why: string;
  /** The audio tile's game is off, so R2 holds it muted. */
  autoMuted: boolean;
}

export interface DockProps {
  /** The full bar is showing; otherwise the slim strip. */
  up: boolean;
  collapsed: boolean;
  onCollapse: (collapsed: boolean) => void;
  dockRef: React.RefObject<HTMLDivElement | null>;
  /** Score sync target: tile number (1-based), delay and whether it follows the picture. */
  sync: { tile: number; delayMs: number; auto: boolean } | null;
  onNudge: (deltaMs: number) => void;
  onSyncAuto: (follow: boolean) => void;
  volume: number;
  muted: boolean;
  onVolume: (v: number) => void;
  onMute: () => void;
  audio: AudioReadout;
  audioFollow: boolean;
  onFollow: () => void;
  layout: NamedLayout;
  /** No saved pick: the layout follows how many games have a stream. */
  layoutAuto: boolean;
  onLayout: (id: NamedLayout | 'auto') => void;
  menu: DockMenu;
  onMenu: (m: DockMenu) => void;
  directorOn: boolean;
  onDirector: () => void;
  quality: Quality;
  onQuality: (q: Quality) => void;
  /** Resolution of the selected tile, for the quality menu kicker. */
  qualityTile: number | null;
  cc: boolean;
  onCaptions: () => void;
  popOut: boolean;
  onPopOut: () => void;
  fullscreen: boolean;
  onFullscreen: () => void;
  onShortcuts: () => void;
}

/** Layout glyph: one cell per tile, the first (main) cell solid. */
export function LayoutGlyph({ id, className = '' }: { id: NamedLayout; className?: string }) {
  return (
    <span className={`gly g-${id} ${className}`.trim()} aria-hidden="true">
      {Array.from({ length: layoutInfo(id).tiles }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}

function Tip({ text, k }: { text: string; k?: string }) {
  return (
    <span className="tip" aria-hidden="true">
      {text}
      {k ? <kbd>{k}</kbd> : null}
    </span>
  );
}

/** Roving focus inside a radiogroup: arrows move focus, Enter/Space/click picks. */
function onRadioKeys(e: ReactKeyboardEvent<HTMLElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
  const group = e.currentTarget;
  const items = [...group.querySelectorAll<HTMLElement>('[role="radio"]')];
  const at = items.indexOf(document.activeElement as HTMLElement);
  let next = at;
  if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = items.length - 1;
  else next = (at + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
  e.preventDefault();
  e.stopPropagation();
  items.forEach((b, j) => (b.tabIndex = j === next ? 0 : -1));
  items[next]?.focus();
}

export function LayoutMenu({
  layout,
  auto,
  onPick,
}: {
  layout: NamedLayout;
  auto: boolean;
  onPick: (id: NamedLayout | 'auto') => void;
}) {
  return (
    <div className="pop lmenu" role="dialog" aria-label="Layouts" id="lmenu">
      <KickerLine label="Layout" stat="up to 8 tiles · all 16:9" decorative />
      <div role="radiogroup" aria-label="Layout" className="lrows" onKeyDown={onRadioKeys}>
        <div className="lrow">
          <span className="ln" aria-hidden="true">
            A
          </span>
          <button
            type="button"
            className="lopt"
            role="radio"
            aria-checked={auto}
            tabIndex={auto ? 0 : -1}
            onClick={() => onPick('auto')}
          >
            <span className="t">
              <b>Auto</b>
              <small>follows the games on</small>
            </span>
          </button>
        </div>
        {LAYOUT_GROUPS.map(([n, ids]) => (
          <div className="lrow" key={n}>
            <span className="ln" aria-hidden="true">
              {n}
            </span>
            {ids.map((id) => {
              const info = layoutInfo(id);
              return (
                <button
                  key={id}
                  type="button"
                  className="lopt"
                  role="radio"
                  aria-checked={!auto && layout === id}
                  tabIndex={!auto && layout === id ? 0 : -1}
                  data-layout={id}
                  onClick={() => onPick(id)}
                >
                  <LayoutGlyph id={id} />
                  <span className="t">
                    <b>{info.label}</b>
                    <small>{info.desc}</small>
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <p className="pnote">
        Auto follows how many games are on and keeps a main tile plus the rest. <kbd>G</kbd> steps
        through.
      </p>
    </div>
  );
}

export function QualityMenu({
  quality,
  tile,
  onPick,
}: {
  quality: Quality;
  tile: number | null;
  onPick: (q: Quality) => void;
}) {
  return (
    <div className="pop qmenu" role="dialog" aria-label="Quality" id="qmenu">
      <KickerLine label="Quality" stat={tile != null ? `tile ${tile}` : 'all tiles'} decorative />
      <div role="radiogroup" aria-label="Quality" onKeyDown={onRadioKeys}>
        {QUALITIES.map((q) => (
          <button
            key={q.id}
            type="button"
            className="qopt"
            role="radio"
            aria-checked={quality === q.id}
            tabIndex={quality === q.id ? 0 : -1}
            onClick={() => onPick(q.id)}
          >
            <b>{q.label}</b>
            <small>{q.sub}</small>
            <span>{q.rate}</span>
          </button>
        ))}
      </div>
      <p className="pnote">Small tiles ask for ≈720p on Auto; the main tile gets full quality.</p>
    </div>
  );
}

/** One volume for every stream: drag, arrows, PgUp/PgDn, Home/End. */
function MasterVolume({
  volume,
  muted,
  onVolume,
}: {
  volume: number;
  muted: boolean;
  onVolume: (v: number) => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const at = (e: ReactPointerEvent) => {
    const r = rail.current?.getBoundingClientRect();
    if (!r || !r.width) return;
    onVolume(Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * 100));
  };
  return (
    <div
      className={`vtrk${muted ? ' muted' : ''}`}
      role="slider"
      tabIndex={0}
      aria-label="Volume, all streams"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={volume}
      aria-valuetext={muted ? `${volume} percent, muted` : `${volume} percent`}
      onPointerDown={(e) => {
        dragging.current = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        e.currentTarget.classList.add('drag');
        at(e);
      }}
      onPointerMove={(e) => dragging.current && at(e)}
      onPointerUp={(e) => {
        dragging.current = false;
        e.currentTarget.classList.remove('drag');
      }}
      onKeyDown={(e) => {
        const step: Record<string, number> = {
          ArrowRight: 5,
          ArrowUp: 5,
          ArrowLeft: -5,
          ArrowDown: -5,
          PageUp: 10,
          PageDown: -10,
        };
        let next: number | null = null;
        if (e.key in step) next = volume + step[e.key]!;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = 100;
        if (next == null) return;
        e.preventDefault();
        e.stopPropagation();
        onVolume(Math.max(0, Math.min(100, next)));
      }}
    >
      <div className="vrail" ref={rail}>
        <div className="fill" style={{ width: `${volume}%` }} />
      </div>
      <div className="thumb" style={{ left: `${volume}%` }} />
      <div className="vtk" aria-hidden="true">
        <span>0</span>
        <span>25</span>
        <span>50</span>
        <span>75</span>
        <span>100</span>
      </div>
    </div>
  );
}

const fmtSync = (ms: number) => {
  const s = ms / 1000;
  return `${s > 0 ? '+' : ''}${s.toFixed(1)}s`;
};

/**
 * The player control bar (multiview v3): score sync, one master volume, the audio tile, layout,
 * director and view controls. No play/pause, no Go live, no LIVE indicator.
 */
export function Dock(p: DockProps) {
  const info = layoutInfo(p.layout);
  const q = QUALITIES.find((x) => x.id === p.quality) ?? QUALITIES[0]!;
  return (
    <div
      ref={p.dockRef}
      className={`dock${p.up ? '' : ' hide'}`}
      role="region"
      aria-label="Player controls"
      id="dock"
      inert={!p.up}
      data-up={p.up}
    >
      <button
        type="button"
        className="dhandle"
        aria-expanded={!p.collapsed}
        aria-controls="dock"
        onClick={() => p.onCollapse(true)}
      >
        <ChevronIcon />
        Collapse <kbd>H</kbd>
      </button>
      <div className="grp">
        <span className="gl">Score sync {p.sync ? `T${p.sync.tile}` : '—'}</span>
        <div className="sync">
          <button
            type="button"
            className="db"
            aria-label="Score sync: half a second earlier"
            disabled={!p.sync}
            onClick={() => p.onNudge(-500)}
          >
            −<Tip text="Earlier 0.5s" k="," />
          </button>
          <button
            type="button"
            className="db sro"
            aria-pressed={p.sync?.auto ?? false}
            disabled={!p.sync}
            onClick={() => p.sync && p.onSyncAuto(!p.sync.auto)}
          >
            <span className="sr-only">Score sync </span>
            <b>{p.sync ? fmtSync(p.sync.delayMs) : '—'}</b>
            <small>{p.sync?.auto === false ? 'MANUAL' : 'AUTO'}</small>
            <Tip text="Auto = follow picture clock" />
          </button>
          <button
            type="button"
            className="db"
            aria-label="Score sync: half a second later"
            disabled={!p.sync}
            onClick={() => p.onNudge(500)}
          >
            +<Tip text="Later 0.5s" k="." />
          </button>
        </div>
      </div>
      <div className="grp">
        <span className="gl">Volume · all streams</span>
        <div className="vol">
          <button
            type="button"
            className="db mute"
            aria-pressed={p.muted}
            aria-label={p.muted ? 'Unmute all' : 'Mute all'}
            onClick={p.onMute}
          >
            {p.muted ? <MuteIcon /> : <SpeakerIcon />}
            <Tip text="Mute all" k="M" />
          </button>
          <MasterVolume volume={p.volume} muted={p.muted} onVolume={p.onVolume} />
          <div className={`vread${p.muted ? ' mu' : ''}`} aria-hidden="true">
            {p.muted ? 'MUTE' : p.volume}
          </div>
        </div>
      </div>
      <div className="grp">
        <span className="gl">Audio on {p.audio.tile}</span>
        <button
          type="button"
          className="dsw afw has-tip"
          role="switch"
          aria-checked={p.audioFollow}
          aria-label={`Audio follows the director. Audio on ${p.audio.tile}, ${p.audio.who}, ${p.audio.why}`}
          onClick={p.onFollow}
        >
          <span className="bigsw" aria-hidden="true" />
          <span className="lb" aria-hidden="true">
            <span>{p.audio.who}</span>
            <small>{p.audio.why}</small>
          </span>
          <Tip text="Audio follows director" k="A" />
        </button>
      </div>
      <div className="grp lgrp">
        <span className="gl">{p.layoutAuto ? 'Layout · Auto' : `Layout · ${info.tiles} tiles`}</span>
        <button
          type="button"
          className="db laybtn"
          aria-expanded={p.menu === 'layout'}
          aria-controls="lmenu"
          aria-haspopup="dialog"
          aria-label={p.layoutAuto ? `Layout: Auto, ${info.label}` : `Layout: ${info.label}`}
          onClick={() => p.onMenu(p.menu === 'layout' ? null : 'layout')}
        >
          <LayoutGlyph id={p.layout} />
          <span>{p.layoutAuto ? 'Auto' : info.label}</span>
          <span className="car" aria-hidden="true">
            ▾
          </span>
          <Tip text="Layouts" k="G" />
        </button>
        {p.menu === 'layout' && (
          <LayoutMenu layout={p.layout} auto={p.layoutAuto} onPick={p.onLayout} />
        )}
      </div>
      <div className="grp">
        <span className="gl">Director</span>
        <button
          type="button"
          className="dsw has-tip"
          role="switch"
          aria-checked={p.directorOn}
          aria-label="Director auto-switch"
          onClick={p.onDirector}
        >
          <span className="bigsw" aria-hidden="true" />
          <Tip text="Auto-switch" k="D" />
        </button>
      </div>
      <div className="grp qgrp">
        <span className="gl">View</span>
        <div className="rowc">
          <button
            type="button"
            className="db qbtn"
            aria-expanded={p.menu === 'quality'}
            aria-controls="qmenu"
            aria-haspopup="dialog"
            onClick={() => p.onMenu(p.menu === 'quality' ? null : 'quality')}
          >
            <span className="sr-only">Quality </span>
            <span>{q.short[0]}</span>
            <small>{q.short[1]}</small>
            <Tip text="Quality" k="Q" />
          </button>
          <button
            type="button"
            className="db"
            aria-pressed={p.cc}
            aria-label="Closed captions"
            onClick={p.onCaptions}
          >
            <CaptionsIcon />
            <Tip text="Captions" k="C" />
          </button>
          <button
            type="button"
            className="db"
            aria-pressed={p.popOut}
            aria-label="Pop out audio tile"
            onClick={p.onPopOut}
          >
            <PopOutIcon />
            <Tip text="Pop out" k="P" />
          </button>
          <button
            type="button"
            className="db"
            aria-pressed={p.fullscreen}
            aria-label="Fullscreen"
            onClick={p.onFullscreen}
          >
            <FullscreenIcon />
            <Tip text="Fullscreen" k="F" />
          </button>
        </div>
        {p.menu === 'quality' && (
          <QualityMenu quality={p.quality} tile={p.qualityTile} onPick={p.onQuality} />
        )}
      </div>
    </div>
  );
}

/** The slim strip: collapsed controls, and where the idle bar drops to. */
export function DockStrip(p: DockProps) {
  return (
    <div
      className={`strip${p.up ? ' hide' : ''}${p.collapsed ? ' pinned' : ''}`}
      role="region"
      aria-label="Player controls, collapsed"
      inert={p.up}
      data-up={!p.up}
    >
      <button
        type="button"
        className="sx"
        aria-expanded={!p.collapsed}
        aria-controls="dock"
        onClick={() => p.onCollapse(false)}
      >
        <ChevronIcon up />
        Controls <kbd>H</kbd>
      </button>
      <button
        type="button"
        className="sm-b"
        aria-pressed={p.muted}
        aria-label={p.muted ? 'Unmute all' : 'Mute all'}
        onClick={p.onMute}
      >
        {p.muted ? <MuteIcon /> : <SpeakerIcon />}
      </button>
      <span className={`svol${p.muted ? ' mu' : ''}`}>
        <span className="bar" aria-hidden="true">
          <i style={{ width: `${p.volume}%` }} />
        </span>
        <b>{p.muted ? 'MUTE' : p.volume}</b>
        <span className="sr-only"> percent volume</span>
      </span>
      <span className="sa">
        <span className="k">Audio</span>
        <b>{p.audio.tile}</b>
        {p.audio.autoMuted ? <em className="amu">auto-muted</em> : p.audioFollow ? <em>auto</em> : null}
      </span>
      <span className="sl">
        <LayoutGlyph id={p.layout} />
        <b>{layoutInfo(p.layout).tiles}</b>
        <span className="sr-only"> on screen, {layoutInfo(p.layout).label}</span>
      </span>
      <button type="button" className="sm-b" aria-label="Shortcuts" onClick={p.onShortcuts}>
        <kbd aria-hidden="true">?</kbd>
      </button>
    </div>
  );
}
