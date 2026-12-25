import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Dialog } from '../components/Dialog';
import { Heading, KickerLine } from '../components/Heading';
import { DRAG_SLOP } from '../lib/useRowScroll';

// Small pieces shared by the phone screens. Icons are aria-hidden and always sit next to a label.

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'square' as const };

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="m-i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {ICONS[name]}
    </svg>
  );
}

const ICONS = {
  goal: <path d="M7 3v7a5 5 0 0 0 10 0V3M12 15v6" {...S} />,
  list: <path d="M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1" {...S} />,
  grid: <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" {...S} />,
  gear: (
    <>
      <circle cx="12" cy="12" r="3.2" {...S} />
      <path
        d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"
        {...S}
      />
    </>
  ),
  back: <path d="M15 5l-7 7 7 7" {...S} />,
  close: <path d="M6 6l12 12M18 6L6 18" {...S} />,
  kebab: (
    <>
      <rect x="10.5" y="4" width="3" height="3" fill="currentColor" />
      <rect x="10.5" y="10.5" width="3" height="3" fill="currentColor" />
      <rect x="10.5" y="17" width="3" height="3" fill="currentColor" />
    </>
  ),
  more: (
    <>
      <rect x="4" y="10.5" width="3.2" height="3.2" fill="currentColor" />
      <rect x="10.4" y="10.5" width="3.2" height="3.2" fill="currentColor" />
      <rect x="16.8" y="10.5" width="3.2" height="3.2" fill="currentColor" />
    </>
  ),
  live: (
    <>
      <circle cx="12" cy="12" r="8.6" {...S} />
      <circle cx="12" cy="12" r="4" fill="currentColor" />
    </>
  ),
  speaker: (
    <>
      <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
      <path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" {...S} />
    </>
  ),
  muted: (
    <>
      <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
      <path d="M16.5 9.5l5 5m0-5l-5 5" {...S} />
    </>
  ),
  sliders: <path d="M4 7h9M17 7h3M15 4v6M4 17h3M11 17h9M9 14v6" {...S} />,
  pin: <path d="M9 3h6l-1 6 4 4H6l4-4zM12 13v8" {...S} />,
  swap: <path d="M4 8h14l-3-3M20 16H6l3 3" {...S} />,
  pip: (
    <>
      <path d="M3 5h18v14H3z" {...S} />
      <path d="M12 12h7v5h-7z" fill="currentColor" />
    </>
  ),
  full: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" {...S} />,
  check: <path d="M5 12.5l4.5 4.5L19 7" {...S} />,
  plus: <path d="M12 5v14M5 12h14" {...S} />,
  minus: <path d="M5 12h14" {...S} />,
  eye: (
    <>
      <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z" {...S} />
      <circle cx="12" cy="12" r="2.6" {...S} />
    </>
  ),
  eyeOff: (
    <path
      d="M3 3l18 18M10.6 6.1A10 10 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3.4 3.9M6.4 7.6C3.6 9.4 2 12 2 12s3.6 6 10 6a9.6 9.6 0 0 0 4.2-.9"
      {...S}
    />
  ),
  watch: <path d="M4 5h16v11H4zM9 20h6M12 16v4" {...S} />,
  remove: <path d="M6 6l12 12M18 6L6 18" {...S} />,
  sync: <path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3M18 3v4h-4M6 21v-4h4" {...S} />,
  plug: <path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4" {...S} />,
  phone: <path d="M7 2h10v20H7zM11 18h2" {...S} />,
  director: <path d="M3 6h13v12H3zM16 10l5-3v10l-5-3" {...S} />,
  play: <path d="M7 4.5l12 7.5-12 7.5z" fill="currentColor" />,
  crop: <path d="M7 2v15h15M2 7h15v15" {...S} />,
  refresh: <path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" {...S} />,
  ad: (
    <>
      <path d="M3 6h18v12H3z" {...S} />
      <path d="M7.5 15l2-6 2 6M8.2 13h2.6M14 9v6h1.5a3 3 0 0 0 0-6z" {...S} strokeWidth={1.6} />
    </>
  ),
  search: <path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.5 15.5L21 21" {...S} />,
  cc: (
    <>
      <path d="M3 5h18v14H3z" {...S} />
      <path d="M10.5 10a2.5 2.5 0 1 0 0 4M17 10a2.5 2.5 0 1 0 0 4" {...S} strokeWidth={1.8} />
    </>
  ),
  star: <path d="M12 3l2.7 5.9 6.3.6-4.8 4.3 1.4 6.3L12 16.9 6.4 20.1l1.4-6.3L3 9.5l6.3-.6z" {...S} />,
  starOn: (
    <path
      d="M12 3l2.7 5.9 6.3.6-4.8 4.3 1.4 6.3L12 16.9 6.4 20.1l1.4-6.3L3 9.5l6.3-.6z"
      fill="currentColor"
    />
  ),
  next: <path d="M9 5l7 7-7 7" {...S} />,
} as const;

export type IconName = keyof typeof ICONS;

/** Kicker line + Endline title (page heads). */
export function PageHead({
  kicker,
  stat,
  title,
  id,
  animate = false,
  children,
}: {
  kicker: string;
  stat?: string;
  title: string;
  id?: string;
  animate?: boolean;
  children?: ReactNode;
}) {
  return (
    <header className="m-head">
      <div className="m-head-t">
        <KickerLine label={kicker} stat={stat} />
        <Heading as="h1" id={id} lines={title} tone="amber" run={36} animate={animate} />
      </div>
      {children}
    </header>
  );
}

/** Section heading: paper slab with an amber edge. */
export function Sec({ title, aside, id }: { title: string; aside?: ReactNode; id?: string }) {
  return (
    <div className="m-sec">
      <h2 id={id}>{title}</h2>
      {aside ? <small>{aside}</small> : null}
    </div>
  );
}

/** Material switch with Floodlight shapes. */
export function Switch({
  checked,
  onChange,
  label,
  sub,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  sub?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      className="m-switch"
      onClick={() => onChange(!checked)}
    >
      <span className="m-switch-t">
        <b>{label}</b>
        {sub ? <small>{sub}</small> : null}
      </span>
      <span className="m-switch-k" aria-hidden="true">
        {checked ? 'On' : 'Off'}
      </span>
    </button>
  );
}

/** Segmented buttons (radio group). */
export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  className = '',
}: {
  label: string;
  value: T;
  options: { value: T; label: ReactNode; sub?: string; aria?: string }[];
  onChange: (v: T) => void;
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const d =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    if (!d) return;
    e.preventDefault();
    const n = (i + d + options.length) % options.length;
    const o = options[n];
    if (o) onChange(o.value);
    refs.current[n]?.focus();
  };
  return (
    <div className={`m-seg ${className}`.trim()} role="radiogroup" aria-label={label}>
      {options.map((o, i) => (
        <button
          key={String(o.value)}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          aria-label={o.aria}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => onKey(e, i)}
        >
          <b>{o.label}</b>
          {o.sub ? <small>{o.sub}</small> : null}
        </button>
      ))}
    </div>
  );
}

/**
 * Segmented amber meter (0–100): drag, tap or arrow keys. On a touch screen the page may still scroll
 * from it, so a finger only sets the level once it goes sideways or lifts.
 */
export function Meter({
  label,
  value,
  onChange,
  step = 4,
  muted = false,
  className = '',
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  muted?: boolean;
  className?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  /** A finger that has not moved sideways: it can still turn out to be a scroll, so nothing is set. */
  const undecided = useRef<{ x: number; y: number } | null>(null);
  const at = (x: number) => {
    const r = track.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return value;
    return Math.round(Math.max(0, Math.min(1, (x - r.left) / r.width)) * 100);
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (e.pointerType === 'touch') undecided.current = { x: e.clientX, y: e.clientY };
    else onChange(at(e.clientX));
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (e.buttons === 0 && e.pointerType === 'mouse') return;
    if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) return;
    const from = undecided.current;
    if (from) {
      const dx = Math.abs(e.clientX - from.x);
      if (dx < DRAG_SLOP || dx < Math.abs(e.clientY - from.y)) return;
      undecided.current = null;
    }
    onChange(at(e.clientX));
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (!undecided.current) return;
    undecided.current = null;
    onChange(at(e.clientX)); // a tap
  };
  const key = (e: KeyboardEvent) => {
    const map: Record<string, number> = {
      ArrowRight: step,
      ArrowUp: step,
      ArrowLeft: -step,
      ArrowDown: -step,
      PageUp: 20,
      PageDown: -20,
    };
    let v: number | null = null;
    if (e.key in map) v = value + (map[e.key] ?? 0);
    else if (e.key === 'Home') v = 0;
    else if (e.key === 'End') v = 100;
    if (v == null) return;
    e.preventDefault();
    onChange(Math.max(0, Math.min(100, Math.round(v))));
  };
  return (
    <div
      ref={track}
      className={`m-meter${muted ? ' muted' : ''} ${className}`.trim()}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-valuetext={muted ? `${value}, muted` : String(value)}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      // The page took the touch to scroll.
      onPointerCancel={() => (undecided.current = null)}
      onKeyDown={key}
    >
      <span className="m-meter-bar">
        <span className="m-meter-fill" style={{ width: `${value}%` }} />
      </span>
    </div>
  );
}

/** Bottom sheet (modal): Esc / scrim closes, focus is trapped and returned. */
export function Sheet({
  id,
  title,
  kicker,
  onClose,
  children,
  className = '',
}: {
  id: string;
  title: string;
  /** Words over the title, or the page's own line there. */
  kicker?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Dialog labelledBy={`${id}-t`} onClose={onClose} surface={`m-sheet ${className}`.trim()} scrim={false}>
      <div className="m-sheet-scrim" onClick={onClose} aria-hidden="true" />
      <div className="m-sheet-body">
        <div className="m-sheet-grab" aria-hidden="true" />
        <div className="m-sheet-head">
          <div>
            {typeof kicker === 'string' && kicker ? <KickerLine label={kicker} decorative /> : kicker}
            <h2 id={`${id}-t`} className="m-sheet-title">
              {title}
            </h2>
          </div>
          <button
            type="button"
            className="m-ib"
            onClick={onClose}
            aria-label={`Close ${title.toLowerCase()}`}
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="m-sheet-scroll">{children}</div>
      </div>
    </Dialog>
  );
}
