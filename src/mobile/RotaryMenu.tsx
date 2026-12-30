import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { BACK, useBackLayer } from '../lib/backStack';
import { usePrefersReducedMotion } from '../lib/useReducedMotion';
import type { GameView, TileView } from '../types';
import { tick } from './lib/haptics';
import {
  angleAt,
  ARC_R,
  CLOSE_MS,
  DISC_R,
  FLASH_MS,
  HOLD_REMOVE_MS,
  offsetOf,
  opacityAt,
  restingDetent,
  selectedAt,
  SLOT_DEG,
  STILL_MS,
  TAP_SLOP_PX,
  turnBetween,
  type Corner,
  type Point,
  type Sample,
} from './lib/rotary';
import { swallowRelease } from './lib/swallowRelease';
import { tileName } from './lib/view';
import { Icon, type IconName } from './parts';

export interface RotaryItem {
  id: string;
  label: string;
  sub: string;
  icon: IconName;
  run: () => void;
  disabled?: boolean;
  /** Never in the ring: it is the chip that has to be held (Remove tile, Close final). */
  danger?: boolean;
}

const TEXT = {
  back: 'Back',
  actions: 'Actions',
  /** Between two entries. */
  between: 'Halfway · snaps on release',
  hold: 'Hold to remove',
  holding: 'Holding…',
  held: 'Confirmed',
  cancel: 'Cancel',
  remove: 'Remove',
} as const;

/** The last entry of the ring. It only closes the menu. */
const BACK_ENTRY: RotaryItem = {
  id: 'dismiss',
  label: TEXT.back,
  sub: '',
  icon: 'close',
  run: () => undefined,
};

/** Labels longer than this are set smaller, so they fit the readout in one or two lines. */
const LONG_LABEL = 14;
/** The dotted line inside the disc's edge, around the corner. */
const RIM_BOX = [-DISC_R, -DISC_R, 2 * DISC_R, 2 * DISC_R].join(' ');
/** This near a detent the ring is on it; further away it is between two. */
const ON_DETENT = 0.25;

const two = (n: number) => String(n).padStart(2, '0');
const degrees = (offset: number) => ({ ['--a' as string]: `${angleAt(offset)}deg` }) as CSSProperties;
/** A finger, a pen or a mouse. A screen reader's activation comes with pointer events of no type. */
const isPress = (e: PointerEvent) => e.button === 0 && ['touch', 'pen', 'mouse'].includes(e.pointerType);
const at = (e: PointerEvent): Point => ({ x: e.clientX, y: e.clientY });

interface Drag {
  pointer: number;
  from: Point;
  last: Point;
  /** The entry under the finger, for a tap. */
  entry: string | null;
  moved: boolean;
  samples: Sample[];
}

/**
 * A multiview tile's menu (ez-072, R3 Corner Radial): a quarter disc in a bottom corner. Its entries are
 * on a ring that turns with the finger, 18° for each. A tap runs the entry it is on, selected or not. The
 * way to take the tile off is a chip of its own that has to be held.
 *
 * `closing` plays the way out: `onClose` asks for it, and `onClosed` says it is over.
 */
export function RotaryMenu({
  tile,
  game,
  items,
  corner,
  closing,
  onClose,
  onClosed,
}: {
  tile: TileView;
  game: GameView | undefined;
  /** In ring order. Back is added at the end. */
  items: RotaryItem[];
  corner: Corner;
  closing: boolean;
  onClose: () => void;
  onClosed: () => void;
}) {
  const still = usePrefersReducedMotion();
  /** What the menu showed when something ran. Running it may rename it ("Show all games"). */
  const [left, setLeft] = useState<RotaryItem[] | null>(null);
  const shown = left ?? items;
  const ring = [...shown.filter((it) => !it.danger), BACK_ENTRY];
  const danger = shown.find((it) => it.danger);
  const count = ring.length;

  // ---- where the ring stands ----
  const [pos, setPos] = useState(0);
  const posNow = useRef(pos);
  posNow.current = pos;
  /** Which way the finger is turning it, for the names in the readout. */
  const [heading, setHeading] = useState<1 | -1>(1);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<Drag | null>(null);
  // An entry can come or go while the menu is open (a break starts). The selected one stays selected.
  const ids = ring.map((it) => it.id).join(' ');
  const [drawn, setDrawn] = useState(ids);
  if (drawn !== ids) {
    const before = drawn.split(' ');
    const was = selectedAt(pos, before.length);
    const now = ring.findIndex((it) => it.id === before[was]);
    setDrawn(ids);
    setPos((now >= 0 ? now : Math.min(was, count - 1)) + (pos - Math.round(pos)));
  }
  const slot = selectedAt(pos, count);
  const selected = ring[slot] ?? BACK_ENTRY;

  // ---- running an entry ----
  const [flash, setFlash] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [hold, setHold] = useState<'no' | 'on' | 'done'>('no');
  /** Something ran, so the menu is on its way out. */
  const spent = useRef(false);
  const timers = useRef<{ flash?: number; hold?: number }>({});
  const live = () => !closing && !spent.current;
  const run = (it: RotaryItem) => {
    if (!live() || it.disabled) return;
    spent.current = true;
    setLeft(items);
    const neighbour = it.id !== selected.id && !it.danger;
    it.run();
    if (!neighbour) {
      onClose();
      return;
    }
    setFlash(it.id);
    timers.current.flash = window.setTimeout(onClose, still ? STILL_MS : FLASH_MS);
  };
  const latest = useRef({ run, danger, onClose, onClosed });
  latest.current = { run, danger, onClose, onClosed };

  // ---- focus: in on open, back to the tile on close ----
  /** Keys are in use, so the focus shows. A finger opened it otherwise. */
  const [keys, setKeys] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLButtonElement>(null);
  // A disabled entry can't have the focus; the menu itself then takes the keys.
  const focusSlot = useCallback(() => {
    const entry = root.current?.querySelector<HTMLElement>('.m-rot-b[data-on]:not(:disabled)');
    (entry ?? root.current)?.focus({ preventScroll: true });
  }, []);
  const focusBack = useRef<(() => void) | null>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    setKeys(!!before?.matches('.m-tile:focus-visible'));
    focusSlot();
    const pending = timers.current;
    focusBack.current = () => {
      focusBack.current = null;
      const source = document.querySelector<HTMLElement>(
        `.m-tile[data-tile="${tile.index}"]:not([aria-hidden='true'])`,
      );
      (source ?? before)?.focus?.({ preventScroll: true });
    };
    return () => {
      window.clearTimeout(pending.flash);
      window.clearTimeout(pending.hold);
      focusBack.current?.();
    };
  }, [tile.index, focusSlot]);
  useEffect(() => {
    if (!closing) return;
    drag.current = null;
    window.clearTimeout(timers.current.flash);
    window.clearTimeout(timers.current.hold);
    setHold((h) => (h === 'done' ? h : 'no'));
    focusBack.current?.();
    const id = window.setTimeout(() => latest.current.onClosed(), still ? STILL_MS : CLOSE_MS);
    return () => window.clearTimeout(id);
  }, [closing, still]);
  // The keys follow the ring: Enter runs what is in the slot. An entry that went took the focus with it.
  useEffect(() => {
    const el = document.activeElement;
    if (!el || el === document.body || el === root.current || el.classList.contains('m-rot-b')) focusSlot();
  }, [selected.id, selected.disabled, focusSlot]);
  const cancel = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asking) cancel.current?.focus({ preventScroll: true });
    else if (asked.current) chip.current?.focus({ preventScroll: true });
    asked.current = asking;
  }, [asking]);
  // Back closes the question first, then the menu (MobileApp has that layer).
  useBackLayer(asking && !closing, () => setAsking(false), BACK.overlay);

  // ---- turning the ring ----
  const disc = useRef<HTMLDivElement>(null);
  const turnTo = (next: number, ticks: number) => {
    tick(ticks);
    posNow.current = next;
    setPos(next);
  };
  const step = (by: 1 | -1) => {
    setHeading(by);
    turnTo(Math.round(posNow.current) + by, 0);
    if (document.activeElement === chip.current) focusSlot();
  };
  const press = (e: PointerEvent<HTMLElement>) => {
    if (!live() || drag.current || !isPress(e)) return;
    setKeys(false);
    const entry = (e.target as HTMLElement).closest<HTMLElement>('[data-item]');
    drag.current = {
      pointer: e.pointerId,
      from: at(e),
      last: at(e),
      entry: entry?.dataset.item ?? null,
      moved: false,
      samples: [{ t: e.timeStamp, pos: posNow.current }],
    };
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer || !live()) return;
    const to = at(e);
    if (!d.moved) {
      if (Math.hypot(to.x - d.from.x, to.y - d.from.y) < TAP_SLOP_PX) return;
      d.moved = true;
      setDragging(true);
      // From here a mouse may leave the disc. Not sooner: the press would no longer be the entry's.
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    const box = disc.current?.getBoundingClientRect();
    if (!box) return;
    const by = turnBetween(corner, { x: box.left, y: box.top }, d.last, to);
    d.last = to;
    if (by === 0) return;
    const next = posNow.current + by;
    setHeading(by > 0 ? 1 : -1);
    turnTo(next, Math.abs(Math.round(next) - Math.round(posNow.current)));
    d.samples.push({ t: e.timeStamp, pos: next });
  };
  const release = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    move(e);
    drag.current = null;
    setDragging(false);
    if (!live()) return;
    if (d.moved) {
      const rest = restingDetent(posNow.current, d.samples, e.timeStamp);
      turnTo(rest, Math.abs(rest - Math.round(posNow.current)));
      swallowRelease();
      return;
    }
    const it = ring.find((x) => x.id === d.entry);
    if (!it || it.disabled) return;
    // The press is used up. Its click must not reach what is under the menu when that has gone.
    swallowRelease();
    run(it);
  };
  const letGo = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    drag.current = null;
    setDragging(false);
    if (d.moved) turnTo(Math.round(posNow.current), 0);
  };

  // ---- the chip ----
  const holdFrom = useRef<number | null>(null);
  const holdStart = (e: PointerEvent<HTMLElement>) => {
    if (!live() || holdFrom.current != null || !isPress(e)) return;
    holdFrom.current = e.pointerId;
    setHold('on');
    timers.current.hold = window.setTimeout(() => {
      holdFrom.current = null;
      swallowRelease();
      const now = latest.current;
      // It may have become unavailable under the finger.
      const can = !!now.danger && !now.danger.disabled;
      setHold(can ? 'done' : 'no');
      if (can) now.run(now.danger!);
    }, HOLD_REMOVE_MS);
  };
  const holdStop = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerId !== holdFrom.current) return;
    holdFrom.current = null;
    window.clearTimeout(timers.current.hold);
    setHold('no');
    // A tap does nothing. Its click must not be taken for the keyboard's or a screen reader's.
    swallowRelease();
  };
  // A finger keeps its first target, so leaving the chip shows only in where it is.
  const holdMove = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const { x, y } = at(e);
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) holdStop(e);
  };

  // ---- keys ----
  const onKeyDown = (e: KeyboardEvent) => {
    setKeys(true);
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (asking) setAsking(false);
      else onClose();
      return;
    }
    const arrow = /^Arrow(Up|Down|Left|Right)$/.exec(e.key)?.[1]?.toLowerCase();
    if (!arrow && e.key !== 'Tab') return;
    e.preventDefault();
    if (!live()) return;
    if (asking) {
      const buttons = [...(root.current?.querySelectorAll<HTMLButtonElement>('.m-rot-ask button') ?? [])];
      buttons.find((b) => b !== document.activeElement)?.focus();
      return;
    }
    const onChip = document.activeElement === chip.current;
    // The chip is in the corner, off the ring: Tab goes there, and so does the arrow that points to it.
    // A controller has nothing but arrows.
    if (e.key === 'Tab' || arrow === corner) {
      if (onChip && e.key === 'Tab') focusSlot();
      else if (!danger?.disabled) chip.current?.focus();
    } else if (onChip) focusSlot();
    else step(arrow === 'down' || arrow === 'right' ? 1 : -1);
  };

  // ---- drawing ----
  // Reduced motion: the ring does not travel. It is on one detent or the next, and fades between them.
  const seen = still ? Math.round(pos) : pos;
  const off = seen - Math.round(seen);
  const between = dragging && Math.abs(off) > ON_DETENT;
  const lower = selectedAt(Math.floor(seen), count);
  const upper = selectedAt(Math.floor(seen) + 1, count);
  const [leaving, coming] = heading > 0 ? [lower, upper] : [upper, lower];
  const named = ring.find((it) => it.id === flash) ?? selected;
  const name = tileName(tile, game);
  return (
    <>
      <div
        className="m-rot-scrim"
        data-still={still ? '1' : undefined}
        data-closing={closing ? '1' : undefined}
        onClick={() => live() && onClose()}
        // The finger that opened the menu ends here. Its press must not take the focus out again.
        onMouseDown={(e) => e.preventDefault()}
        aria-hidden="true"
      />
      <div
        ref={root}
        className="m-rot"
        role="dialog"
        aria-modal="true"
        aria-labelledby="m-rot-t"
        aria-hidden={closing ? true : undefined}
        tabIndex={-1}
        data-corner={corner}
        data-still={still ? '1' : undefined}
        data-closing={closing ? '1' : undefined}
        data-keys={keys ? '1' : undefined}
        style={{ ['--r' as string]: `${DISC_R}px`, ['--arc' as string]: `${ARC_R}px` } as CSSProperties}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => e.preventDefault()}
        // The focus follows the ring, not the finger.
        onMouseDown={(e) => e.preventDefault()}
      >
        <h2 id="m-rot-t" className="sr-only">
          Tile {tile.index + 1}, {name}
        </h2>
        <div ref={disc} className="m-rot-disc">
          <div
            className="m-rot-wheel"
            inert={asking ? true : undefined}
            onPointerDown={press}
            onPointerMove={move}
            onPointerUp={release}
            onPointerCancel={letGo}
          >
            <div className="m-rot-face" />
            <svg className="m-rot-rim" viewBox={RIM_BOX} aria-hidden="true" focusable="false">
              <circle r={DISC_R - 12} />
            </svg>
            <span
              className="m-rot-plate"
              style={{ ['--a' as string]: `${SLOT_DEG}deg` } as CSSProperties}
              data-off={selected.disabled ? '1' : undefined}
              aria-hidden="true"
            />
            <ol
              className="m-rot-ring"
              aria-label={TEXT.actions}
              data-drag={dragging ? '1' : undefined}
              data-beat={still ? String(Math.abs(seen % 2)) : undefined}
            >
              {ring.map((it, i) => {
                const o = offsetOf(i, seen, count);
                const opacity = opacityAt(o);
                const inSlot = i === slot;
                return (
                  <li key={it.id} style={{ ...degrees(o), opacity }} data-away={opacity ? undefined : '1'}>
                    <span className="m-rot-tick" aria-hidden="true" />
                    <button
                      type="button"
                      className="m-rot-b"
                      data-item={it.id}
                      data-on={inSlot ? '1' : undefined}
                      data-plate={inSlot && !between ? '1' : undefined}
                      data-flash={flash === it.id ? '1' : undefined}
                      tabIndex={inSlot ? 0 : -1}
                      disabled={it.disabled}
                      aria-label={it.label}
                      aria-describedby={it.sub ? `m-rot-d-${it.id}` : undefined}
                      onClick={() => run(it)}
                    >
                      <Icon name={it.icon} />
                      <span className="sr-only">
                        <b>{it.label}</b> <small id={`m-rot-d-${it.id}`}>{it.sub}</small>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
          {!asking && (
            <div className="m-rot-read" aria-hidden="true">
              <span className="k">
                Tile {tile.index + 1} · {name}
              </span>
              {between ? (
                <span className="pair">
                  <span>{ring[leaving]?.label}</span>
                  <span>› {ring[coming]?.label}</span>
                </span>
              ) : (
                <b
                  data-long={named.label.length > LONG_LABEL ? '1' : undefined}
                  data-off={named.disabled ? '1' : undefined}
                >
                  {named.label}
                </b>
              )}
              {(between || named.sub) && <small>{between ? TEXT.between : named.sub}</small>}
              <span className="n">
                <i>{two(slot + 1)}</i> / {two(count)}
              </span>
            </div>
          )}
          {danger && !asking && (
            <button
              ref={chip}
              type="button"
              className="m-rot-rm"
              data-item={danger.id}
              data-hold={hold === 'no' ? undefined : hold}
              disabled={danger.disabled}
              aria-label={danger.label}
              aria-describedby="m-rot-rm-d"
              onPointerDown={holdStart}
              onPointerMove={holdMove}
              onPointerUp={holdStop}
              onPointerLeave={holdStop}
              onPointerCancel={holdStop}
              // The keyboard, a controller or a screen reader: they can't hold it, so it asks.
              onClick={() => live() && setAsking(true)}
            >
              <span className="g" aria-hidden="true">
                <svg viewBox="0 0 32 32" focusable="false">
                  <circle cx="16" cy="16" r="14.75" />
                  <circle className="p" cx="16" cy="16" r="14.75" pathLength="1" />
                </svg>
                <Icon name={danger.icon} />
              </span>
              <span className="t">
                <b>{danger.label}</b>
                <small data-mono={hold === 'no' ? undefined : '1'}>
                  {hold === 'no' ? TEXT.hold : hold === 'on' ? TEXT.holding : TEXT.held}
                </small>
              </span>
              <span id="m-rot-rm-d" className="sr-only">
                {danger.sub}
              </span>
            </button>
          )}
          {danger && asking && (
            <div
              className="m-rot-ask"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="m-rot-ask-t"
              aria-describedby="m-rot-ask-d"
            >
              <h3 id="m-rot-ask-t">{danger.label}?</h3>
              <p id="m-rot-ask-d" className="sr-only">
                {danger.sub}
              </p>
              <button ref={cancel} type="button" onClick={() => setAsking(false)}>
                {TEXT.cancel}
              </button>
              <button type="button" className="go" onClick={() => run(danger)}>
                {TEXT.remove}
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
