import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  DELAY_MAX_MS,
  DWELL_MAX,
  DWELL_MIN,
  DWELL_STEP,
  KNOB_ARC_S,
  SENSITIVITY_LABELS,
  formatKnob,
  knobValueText,
  sensitivityText,
} from '../../lib/settingsControls';

/**
 * Floodlight "Pylon" controls for the full-screen Settings. Each one is a real form control:
 * keyboard operable, named, and wired by the caller to the setting it shows. Motion lives in
 * CSS (settings.css) and is switched off by the app's reduced-motion rules.
 */

/* ---------- picture-card radios ---------- */

export interface CardOption<T extends string> {
  value: T;
  title: string;
  sub?: string;
  icon?: ReactNode;
}

/** A radiogroup of picture cards with roving focus (arrow keys move and select). */
export function PictureCards<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: CardOption<T>[];
  onChange: (v: T) => void;
}) {
  const base = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = /^Arrow(Right|Down)$/.test(e.key) ? 1 : /^Arrow(Left|Up)$/.test(e.key) ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const n = (i + step + options.length) % options.length;
    refs.current[n]?.focus();
    const next = options[n];
    if (next) onChange(next.value);
  };
  return (
    <div className="pcards" role="radiogroup" aria-label={label}>
      {options.map((o, i) => {
        const on = o.value === value;
        const id = `${base}-${i}`;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            className="pc"
            role="radio"
            aria-checked={on}
            aria-labelledby={`${id}-t`}
            aria-describedby={o.sub ? `${id}-s` : undefined}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKey(e, i)}
          >
            <span className="ico" aria-hidden="true">
              {o.icon}
            </span>
            <b id={`${id}-t`}>{o.title}</b>
            {o.sub ? <small id={`${id}-s`}>{o.sub}</small> : null}
          </button>
        );
      })}
    </div>
  );
}

/* ---------- big ON/OFF switch with a label and a description ---------- */

export function BigSwitch({
  label,
  description,
  checked,
  disabled = false,
  onChange,
}: {
  label: ReactNode;
  description?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="tg">
      <b id={`${id}-l`}>{label}</b>
      {description ? <small id={`${id}-d`}>{description}</small> : null}
      <button
        type="button"
        className="bigsw"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-l`}
        aria-describedby={description ? `${id}-d` : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      />
    </div>
  );
}

/* ---------- director dial: seven lamps on an arc, a needle and a slammed readout ---------- */

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Re-run a CSS entrance on change (not on mount): returns a key and whether to animate. */
function useChangeKey(value: unknown): [number, boolean] {
  const first = useRef(true);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setN((k) => k + 1);
  }, [value]);
  return [n, n > 0];
}

function DialSvg({ value, onPick }: { value: number; onPick: (v: number) => void }) {
  const cx = 150;
  const cy = 168;
  const r1 = 96;
  const r2 = 140;
  const n = 7;
  const P = (a: number, r: number) =>
    `${(cx + r * Math.cos(a)).toFixed(1)},${(cy - r * Math.sin(a)).toFixed(1)}`;
  const parts: ReactNode[] = [];
  for (let i = 0; i < n; i++) {
    const a0 = Math.PI * (1 - i / n) - 0.035;
    const a1 = Math.PI * (1 - (i + 1) / n) + 0.035;
    const on = i < value;
    const hot = i >= 5;
    const am = (a0 + a1) / 2;
    parts.push(
      <path
        key={`s${i}`}
        className={`lamp${on ? ' on' : ''}${hot ? ' hot' : ''}`}
        data-i={i + 1}
        d={`M${P(a0, r1)} L${P(a0, r2)} A${r2},${r2} 0 0 1 ${P(a1, r2)} L${P(a1, r1)} A${r1},${r1} 0 0 0 ${P(a0, r1)}Z`}
        onClick={() => onPick(i + 1)}
      />,
      <text
        key={`t${i}`}
        className={`num${i + 1 === value ? ' cur' : ''}`}
        x={cx + (r2 + 16) * Math.cos(am)}
        y={cy - (r2 + 16) * Math.sin(am) + 4}
        textAnchor="middle"
      >
        {i + 1}
      </text>,
    );
  }
  const ang = -90 + ((value - 0.5) / n) * 180;
  return (
    <svg viewBox="0 -14 300 196" aria-hidden="true">
      {parts}
      <g className="needle" style={{ transform: `rotate(${ang}deg)` }}>
        <path d={`M${cx - 6},${cy} L${cx},${cy - 88} L${cx + 6},${cy}Z`} />
      </g>
      <circle className="hub" cx={cx} cy={cy} r="10" />
    </svg>
  );
}

/** Director sensitivity 1–7 (role slider): arrows, Home/End, click a lamp, or the −/+ steps. */
export function Dial({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const set = (v: number) => {
    const next = clamp(v, 1, 7);
    if (next !== value) onChange(next);
  };
  const [key, pop] = useChangeKey(value);
  const onKey = (e: KeyboardEvent) => {
    const map: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 };
    if (e.key in map) set(value + (map[e.key] ?? 0));
    else if (e.key === 'Home') set(1);
    else if (e.key === 'End') set(7);
    else return;
    e.preventDefault();
  };
  const text = sensitivityText(value);
  return (
    <div className="dialwrap">
      <div
        className="dial"
        role="slider"
        tabIndex={0}
        aria-label="Director sensitivity"
        aria-valuemin={1}
        aria-valuemax={7}
        aria-valuenow={value}
        aria-valuetext={`${value}, ${SENSITIVITY_LABELS[value] ?? ''}`}
        onKeyDown={onKey}
      >
        <DialSvg value={value} onPick={set} />
        <div className="read" aria-hidden="true">
          <b key={key} className={pop ? 'pop' : undefined}>
            {value}
          </b>
          <small>{SENSITIVITY_LABELS[value]}</small>
        </div>
      </div>
      <div className="dialside">
        <p className="desc">
          <b>{text.lead}</b> {text.rest}
        </p>
        <div className="dial-steps">
          <button
            type="button"
            aria-label="Lower sensitivity"
            onClick={() => set(value - 1)}
            disabled={value <= 1}
          >
            −
          </button>
          <button
            type="button"
            aria-label="Raise sensitivity"
            onClick={() => set(value + 1)}
            disabled={value >= 7}
          >
            +
          </button>
        </div>
        <div className="scale" aria-hidden="true">
          <span>1 · calm</span>
          <span>4</span>
          <span>7 · twitchy</span>
        </div>
        <p className="hint">Arrow keys, Home/End, or click a lamp.</p>
      </div>
    </div>
  );
}

/* ---------- minimum-dwell shot-clock meter ---------- */

/** Minimum dwell 5–120 s in 5 s steps (role slider): arrows ±5, PgUp/PgDn ±30, Home/End, click. */
export function Meter({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const trk = useRef<HTMLDivElement>(null);
  const set = (v: number) => {
    const next = clamp(Math.round(v / DWELL_STEP) * DWELL_STEP, DWELL_MIN, DWELL_MAX);
    if (next !== value) onChange(next);
  };
  const onKey = (e: KeyboardEvent) => {
    const map: Record<string, number> = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 };
    if (e.key in map) set(value + (map[e.key] ?? 0));
    else if (e.key === 'PageUp') set(value + 30);
    else if (e.key === 'PageDown') set(value - 30);
    else if (e.key === 'Home') set(DWELL_MIN);
    else if (e.key === 'End') set(DWELL_MAX);
    else return;
    e.preventDefault();
  };
  const pct = ((value - DWELL_MIN) / (DWELL_MAX - DWELL_MIN)) * 100;
  return (
    <>
      <div
        className="meter"
        role="slider"
        tabIndex={0}
        aria-label="Minimum dwell"
        aria-valuemin={DWELL_MIN}
        aria-valuemax={DWELL_MAX}
        aria-valuenow={value}
        aria-valuetext={`${value} seconds`}
        onKeyDown={onKey}
        onClick={(e) => {
          const r = trk.current?.getBoundingClientRect();
          if (!r || r.width <= 0) return;
          const f = clamp((e.clientX - r.left) / r.width, 0, 1);
          set(DWELL_MIN + f * (DWELL_MAX - DWELL_MIN));
        }}
      >
        <div className="trk" ref={trk}>
          <div className="fill" style={{ width: `${pct}%` }} />
        </div>
        <div className="ticks" aria-hidden="true">
          <span>5</span>
          <span>30</span>
          <span>60</span>
          <span>90</span>
          <span>120</span>
        </div>
        <div className="val" aria-hidden="true">
          <span>{value}</span>
          <small>s</small>
        </div>
      </div>
      <div className="inrow meter-steps">
        <button
          type="button"
          className="fbtn sm"
          aria-label="−5s dwell"
          onClick={() => set(value - 5)}
          disabled={value <= DWELL_MIN}
        >
          −5s
        </button>
        <button
          type="button"
          className="fbtn sm"
          aria-label="+5s dwell"
          onClick={() => set(value + 5)}
          disabled={value >= DWELL_MAX}
        >
          +5s
        </button>
        <span className="hint">Shot-clock meter: ←/→ step 5s, PgUp/PgDn 30s.</span>
      </div>
    </>
  );
}

/* ---------- stream-delay knob ---------- */

function KnobSvg({ seconds }: { seconds: number }) {
  const cx = 110;
  const cy = 110;
  const steps = 41;
  const ticks: ReactNode[] = [];
  for (let i = 0; i < steps; i++) {
    const val = (i * KNOB_ARC_S) / (steps - 1);
    const a = ((-135 + (i * 270) / (steps - 1)) * Math.PI) / 180;
    const major = i % 10 === 0;
    const r1 = major ? 84 : 90;
    const r2 = 100;
    const lit = seconds > 0 && val <= seconds;
    ticks.push(
      <line
        key={i}
        className={`kt${lit ? ' lit' : ''}${major ? ' major' : ''}`}
        x1={cx + r1 * Math.sin(a)}
        y1={cy - r1 * Math.cos(a)}
        x2={cx + r2 * Math.sin(a)}
        y2={cy - r2 * Math.cos(a)}
      />,
    );
  }
  const ang = -135 + (Math.min(seconds, KNOB_ARC_S) / KNOB_ARC_S) * 270;
  return (
    <svg viewBox="0 0 220 220" aria-hidden="true">
      <circle className="face" cx={cx} cy={cy} r="104" />
      {ticks}
      <g className="cap" style={{ transform: `rotate(${ang}deg)` }}>
        <path className="body" d="M110,34 L134,44 L176,110 L134,176 L110,186 L86,176 L44,110 L86,44Z" />
        <path className="mark" d="M105,36 L115,36 L113,60 L107,60Z" />
      </g>
    </svg>
  );
}

/**
 * Delay for one tile (role slider): ←/→ 0.5 s, PgUp/PgDn 5 s, Home back to 0. `onNudge` gets the
 * change in ms (the shell's `nudge_delay`). Disabled while the tile follows its picture.
 */
export function Knob({
  tileLabel,
  delayMs,
  disabled,
  onNudge,
}: {
  tileLabel: string;
  delayMs: number;
  disabled: boolean;
  onNudge: (deltaMs: number) => void;
}) {
  const nudgeTo = (target: number) => {
    const next = clamp(Math.round(target / 500) * 500, 0, DELAY_MAX_MS);
    if (next !== delayMs) onNudge(next - delayMs);
  };
  const onKey = (e: KeyboardEvent) => {
    const map: Record<string, number> = { ArrowRight: 500, ArrowUp: 500, ArrowLeft: -500, ArrowDown: -500 };
    if (!(e.key in map) && !['PageUp', 'PageDown', 'Home'].includes(e.key)) return;
    e.preventDefault();
    if (disabled) return;
    if (e.key in map) nudgeTo(delayMs + (map[e.key] ?? 0));
    else if (e.key === 'PageUp') nudgeTo(delayMs + 5000);
    else if (e.key === 'PageDown') nudgeTo(delayMs - 5000);
    else nudgeTo(0);
  };
  const s = delayMs / 1000;
  return (
    <div
      className="knob-ctl"
      role="slider"
      tabIndex={0}
      aria-label={`Delay for ${tileLabel}`}
      aria-valuemin={0}
      aria-valuemax={DELAY_MAX_MS / 1000}
      aria-valuenow={s}
      aria-valuetext={knobValueText(delayMs)}
      aria-disabled={disabled}
      onKeyDown={onKey}
    >
      <KnobSvg seconds={s} />
      <div className="rd" aria-hidden="true">
        <b>{formatKnob(delayMs)}</b>
        <small>{tileLabel.toUpperCase()}</small>
      </div>
    </div>
  );
}
