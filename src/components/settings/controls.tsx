import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import {
  DELAY_MAX_MS,
  KNOB_ARC_S,
  formatKnob,
  formatMeter,
  knobValueText,
  snapMeter,
  spokenUnit,
  type MeterSpec,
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

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/* ---------- director tunables: shot-clock meter ---------- */

/**
 * One director tunable (margin, stickiness, highlight discount) as a role slider: arrows step,
 * PgUp/PgDn take the big step, Home/End jump to the ends, a click on the track sets it.
 */
export function Meter({
  spec,
  value,
  onChange,
}: {
  spec: MeterSpec;
  value: number;
  onChange: (v: number) => void;
}) {
  const trk = useRef<HTMLDivElement>(null);
  const set = (v: number) => {
    const next = snapMeter(spec, v);
    if (next !== value) onChange(next);
  };
  const onKey = (e: KeyboardEvent) => {
    const map: Record<string, number> = {
      ArrowRight: spec.step,
      ArrowUp: spec.step,
      ArrowLeft: -spec.step,
      ArrowDown: -spec.step,
    };
    if (e.key in map) set(value + (map[e.key] ?? 0));
    else if (e.key === 'PageUp') set(value + spec.bigStep);
    else if (e.key === 'PageDown') set(value - spec.bigStep);
    else if (e.key === 'Home') set(spec.min);
    else if (e.key === 'End') set(spec.max);
    else return;
    e.preventDefault();
  };
  const pct = ((value - spec.min) / (spec.max - spec.min)) * 100;
  const shown = formatMeter(spec, value);
  const step = formatMeter(spec, spec.step);
  return (
    <>
      <div
        className="meter"
        role="slider"
        tabIndex={0}
        aria-label={spec.label}
        aria-valuemin={spec.min}
        aria-valuemax={spec.max}
        aria-valuenow={value}
        aria-valuetext={`${shown} ${spokenUnit(spec)}`}
        onKeyDown={onKey}
        onClick={(e) => {
          const r = trk.current?.getBoundingClientRect();
          if (!r || r.width <= 0) return;
          const f = clamp((e.clientX - r.left) / r.width, 0, 1);
          set(spec.min + f * (spec.max - spec.min));
        }}
      >
        <div className="trk" ref={trk}>
          <div className="fill" style={{ width: `${pct}%` }} />
        </div>
        <div className="ticks" aria-hidden="true">
          {spec.ticks.map((t) => (
            <span key={t}>{formatMeter(spec, t)}</span>
          ))}
        </div>
        <div className="val" aria-hidden="true">
          <span>{shown}</span>
          <small>{spec.unit}</small>
        </div>
      </div>
      <div className="inrow meter-steps">
        <button
          type="button"
          className="fbtn sm"
          aria-label={`−${step} ${spec.noun}`}
          onClick={() => set(value - spec.step)}
          disabled={value <= spec.min}
        >
          −{step}
        </button>
        <button
          type="button"
          className="fbtn sm"
          aria-label={`+${step} ${spec.noun}`}
          onClick={() => set(value + spec.step)}
          disabled={value >= spec.max}
        >
          +{step}
        </button>
        <span className="hint">
          <span className="set-keys">{spec.keys}</span>
          {spec.hint ? ` ${spec.hint}` : null}
        </span>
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
 * change in ms (the shell's `nudge_delay`). Disabled while the tile follows its picture. `steps`:
 * the same steps as buttons, for a phone, which has no keys.
 */
export function Knob({
  tileLabel,
  delayMs,
  disabled,
  steps = false,
  onNudge,
}: {
  tileLabel: string;
  delayMs: number;
  disabled: boolean;
  steps?: boolean;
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
  const dial = (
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
  if (!steps) return dial;
  return (
    <>
      {dial}
      <div className="inrow knob-steps" role="group" aria-label={`Change the delay for ${tileLabel}`}>
        {[-5000, -500, 500, 5000].map((d) => (
          <button
            key={d}
            type="button"
            className="fbtn sm"
            disabled={disabled || (d < 0 ? delayMs <= 0 : delayMs >= DELAY_MAX_MS)}
            onClick={() => nudgeTo(delayMs + d)}
          >
            {d < 0 ? '−' : '+'}
            {Math.abs(d) / 1000} s
          </button>
        ))}
      </div>
    </>
  );
}
