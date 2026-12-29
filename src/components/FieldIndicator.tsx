import { useId } from 'react';
import { driveDir, lineToGain, liveDown, situationParts, type DriveDir } from '../lib/field';
import { fieldSpot, redZoneSpan } from '../lib/hero';
import type { GameView } from '../types';

/**
 * Locked yardage and down indicator (ez-018, B · Sideline camera field).
 * Coordinates are the locked drawing's own units: desktop 488×148, phone 724×92
 * (the 2× screenshot box). CSS scales the svg up to a max width.
 */
interface Box {
  w: number;
  h: number;
  header: number;
  gap: number;
  inset: number;
  /** Stroke scale. The phone box is the 2× screenshot, so strokes are twice the desktop. */
  k: number;
  down: PlateSpec;
  at: PlateSpec;
  clock: PlateSpec | null;
  rz: PlateSpec;
  possW: number;
  possSize: number;
  possArrow: number;
  possText: number;
  yard: number;
  ez: number;
  ballRx: number;
  ballRy: number;
  arrowGap: number;
  arrowLen: number;
  arrowHead: number;
  line: number;
}

interface PlateSpec {
  x: number;
  w: number;
  s: number;
}

const DESK: Box = {
  w: 488,
  h: 148,
  header: 26,
  gap: 5,
  inset: 30,
  k: 1,
  down: { x: 0, w: 92, s: 18 },
  at: { x: 97, w: 100, s: 12 },
  clock: { x: 202, w: 78, s: 12 },
  rz: { x: 284, w: 70, s: 12 },
  possW: 104,
  possSize: 14,
  possArrow: 10,
  possText: 23,
  yard: 14,
  ez: 14,
  ballRx: 8,
  ballRy: 5,
  arrowGap: 10,
  arrowLen: 22,
  arrowHead: 10,
  line: 2.6,
};

const MOB: Box = {
  w: 724,
  h: 92,
  header: 38,
  gap: 6,
  inset: 46,
  k: 2,
  down: { x: 0, w: 160, s: 32 },
  at: { x: 170, w: 200, s: 22 },
  clock: null,
  rz: { x: 385, w: 140, s: 22 },
  possW: 200,
  possSize: 26,
  possArrow: 18,
  possText: 44,
  yard: 24,
  ez: 24,
  ballRx: 16,
  ballRy: 10,
  arrowGap: 16,
  arrowLen: 34,
  arrowHead: 16,
  line: 5.2,
};

/** The game page's field (ez-032): 320×58, with no plate row above the turf. */
const PAGE: Box = {
  ...DESK,
  w: 320,
  h: 58,
  header: 0,
  gap: 0,
  inset: 13,
  k: 0.8,
  yard: 11,
  ez: 11,
  ballRx: 6,
  ballRy: 3.8,
  arrowGap: 7,
  arrowLen: 15,
  arrowHead: 7,
  line: 2,
};

/** Plate words from the locked drawing. */
const AT = 'AT';
const BALL = 'BALL';
const RED_ZONE = 'RED ZONE';

type Pt = [number, number];

function points(pts: Pt[]): string {
  return pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
}

/** Degrees from +x to the vector `from` → `to`, so endzone type can follow a slanted goal line. */
function along(from: Pt, to: Pt): number {
  return (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI;
}

function plate(x: number, y: number, w: number, h: number, anchor: 'l' | 'r' = 'l') {
  // Slant is 0.24 of the plate height, the locked parallelogram.
  const sl = h * 0.24;
  const x0 = anchor === 'r' ? x - w : x;
  return {
    points: points([
      [x0 + sl, y],
      [x0 + w, y],
      [x0 + w - sl, y + h],
      [x0, y + h],
    ]),
    x0,
    cx: x0 + w / 2,
    cy: y + h / 2 + 1,
  };
}

function tri(cx: number, cy: number, size: number, dir: DriveDir): string {
  return dir < 0
    ? points([
        [cx - size * 0.6, cy],
        [cx + size * 0.5, cy - size * 0.6],
        [cx + size * 0.5, cy + size * 0.6],
      ])
    : points([
        [cx + size * 0.6, cy],
        [cx - size * 0.5, cy - size * 0.6],
        [cx - size * 0.5, cy + size * 0.6],
      ]);
}

/**
 * Perspective sideline field for one football game. `bare` is the game page's short field (ez-032):
 * the page writes the down, spot and possession beside it, so the drawing has no plates. Its label
 * still says them.
 */
export function FieldIndicator({
  game,
  mob = false,
  bare = false,
  clock = true,
}: {
  game: GameView;
  mob?: boolean;
  bare?: boolean;
  /** The hero art already has the clock, so the numbers field can leave it off. */
  clock?: boolean;
}) {
  const box = bare ? PAGE : mob ? MOB : DESK;
  const gid = useId().replace(/:/g, '');
  const down = liveDown(game.situationLabel);
  const spot = fieldSpot(game);
  const dir = driveDir(game.possession);
  const live = down != null && spot != null;
  const ltg = live && dir != null ? lineToGain(spot, dir, down.yards, down.goalToGo) : null;
  const rz = redZoneSpan(game);
  const who = game.possession === 'home' ? game.home : game.away;
  const parts = situationParts(game.situationLabel);
  const paper = down ? `${down.down} & ${down.distance}`.toUpperCase() : parts.head.toUpperCase();
  const at = parts.spot ? `${AT} ${parts.spot}` : '';

  // End zones are 7.5% of the field at each end (ez-018).
  const ez = 0.075;
  const fTop = box.header + box.gap;
  const fBot = box.h;
  const xt = (u: number) => box.inset + u * (box.w - 2 * box.inset);
  const xb = (u: number) => u * box.w;
  const yAt = (t: number) => fTop + t * (fBot - fTop);
  const U = (p: number) => ez + (1 - 2 * ez) * (p / 100);
  const E = (u: number, t: number): Pt => {
    const top = xt(u);
    const bot = xb(u);
    return [top + (bot - top) * t, yAt(t)];
  };
  const P = (p: number, t: number) => E(U(p), t);

  const yards = [];
  for (let p = 0; p <= 100; p += 5) yards.push(p);
  const hashes = [];
  for (let p = 1; p < 100; p += 1) {
    if (p % 5 !== 0) hashes.push(p);
  }
  const numbers = [];
  for (let p = 10; p <= 90; p += 10) numbers.push(p);

  const ball = live ? P(spot, 0.5) : null;
  const ph = box.header;
  const downPlate = paper && !bare ? plate(box.down.x, 0, box.down.w, ph) : null;
  const atPlate = at && !bare ? plate(box.at.x, 0, box.at.w, ph) : null;
  const clockPlate =
    clock && !bare && box.clock && game.clockLabel ? plate(box.clock.x, 0, box.clock.w, ph) : null;
  const rzPlate = game.redZone && !bare ? plate(box.rz.x, 0, box.rz.w, ph) : null;
  const poss = plate(box.w, 0, box.possW, ph, 'r');
  const possArrowX = poss.x0 + (mob ? 26 : 13);

  const aria = [
    paper,
    at ? `at ${parts.spot}` : '',
    bare && dir == null ? '' : `${who.abbr} ball`,
    game.redZone ? RED_ZONE : '',
    clock && !mob && game.clockLabel ? game.clockLabel : '',
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <svg
      className={`field-ind${mob ? ' mob' : ''}${bare ? ' bare' : ''}`}
      viewBox={`0 0 ${box.w} ${box.h}`}
      role="img"
      aria-label={aria}
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--field-turf-far)" />
          <stop offset="1" stopColor="var(--field-turf-near)" />
        </linearGradient>
      </defs>
      <polygon className="turf" points={points([E(0, 0), E(1, 0), E(1, 1), E(0, 1)])} fill={`url(#${gid})`} />
      {Array.from({ length: 10 }, (_, i) => {
        const a = U(i * 10);
        const b = U(i * 10 + 5);
        return <polygon key={i} className="band" points={points([E(a, 0), E(b, 0), E(b, 1), E(a, 1)])} />;
      })}
      {rz ? (
        <polygon
          className="rz"
          data-rz=""
          data-from={rz[0]}
          data-to={rz[1]}
          points={points([E(U(rz[0]), 0), E(U(rz[1]), 0), E(U(rz[1]), 1), E(U(rz[0]), 1)])}
        />
      ) : null}
      <polygon
        className="ez"
        points={points([E(0, 0), E(ez, 0), E(ez, 1), E(0, 1)])}
        fill={game.away.color}
      />
      <polygon
        className="ez"
        points={points([E(1 - ez, 0), E(1, 0), E(1, 1), E(1 - ez, 1)])}
        fill={game.home.color}
      />
      {yards.map((p) => {
        const a = P(p, 0);
        const b = P(p, 1);
        const major = p % 10 === 0;
        return (
          <line
            key={p}
            className={major ? 'yl' : 'yl5'}
            x1={a[0]}
            y1={a[1]}
            x2={b[0]}
            y2={b[1]}
            strokeWidth={box.k * (major ? 0.9 : 0.7)}
          />
        );
      })}
      {hashes.map((p) =>
        [0.36, 0.66].map((t) => {
          const a = P(p, t - 0.025);
          const b = P(p, t + 0.025);
          return (
            <line
              key={`${p}-${t}`}
              className="hash"
              x1={a[0]}
              y1={a[1]}
              x2={b[0]}
              y2={b[1]}
              strokeWidth={box.k * 0.7}
            />
          );
        }),
      )}
      {[0, 100].map((p) => {
        const a = P(p, 0);
        const b = P(p, 1);
        return (
          <line
            key={p}
            className="goal"
            data-goal={p}
            x1={a[0]}
            y1={a[1]}
            x2={b[0]}
            y2={b[1]}
            strokeWidth={box.k * 1.4}
          />
        );
      })}
      {numbers.map((p) => {
        const q = P(p, 0.86);
        const n = p <= 50 ? p : 100 - p;
        return (
          <text
            key={p}
            className="num"
            x={q[0]}
            y={q[1]}
            textAnchor="middle"
            dominantBaseline="central"
            style={{ fontSize: box.yard }}
          >
            {n}
          </text>
        );
      })}
      {(() => {
        const ea = E(ez / 2, 0.5);
        const eh = E(1 - ez / 2, 0.5);
        // Away reads up the left goal line; home reads down the right one.
        const awayDeg = along(P(0, 1), P(0, 0));
        const homeDeg = along(P(100, 0), P(100, 1));
        return (
          <>
            <text
              className="ez-name"
              data-ez="away"
              x={ea[0]}
              y={ea[1]}
              textAnchor="middle"
              dominantBaseline="central"
              style={{ fontSize: box.ez, letterSpacing: 1 }}
              transform={`rotate(${awayDeg.toFixed(2)} ${ea[0]} ${ea[1]})`}
            >
              {game.away.abbr}
            </text>
            <text
              className="ez-name"
              data-ez="home"
              x={eh[0]}
              y={eh[1]}
              textAnchor="middle"
              dominantBaseline="central"
              style={{ fontSize: box.ez, letterSpacing: 1 }}
              transform={`rotate(${homeDeg.toFixed(2)} ${eh[0]} ${eh[1]})`}
            >
              {game.home.abbr}
            </text>
          </>
        );
      })()}
      {ltg != null ? (
        <line
          className="ltg"
          data-ltg={ltg}
          x1={P(ltg, 0)[0]}
          y1={P(ltg, 0)[1]}
          x2={P(ltg, 1)[0]}
          y2={P(ltg, 1)[1]}
          strokeWidth={box.line}
        />
      ) : null}
      {live ? (
        <line
          className="los"
          data-los=""
          data-spot={spot}
          x1={P(spot, 0)[0]}
          y1={P(spot, 0)[1]}
          x2={P(spot, 1)[0]}
          y2={P(spot, 1)[1]}
          strokeWidth={box.line}
        />
      ) : null}
      {ball && dir != null ? (
        <g data-arrow="" data-dir={dir}>
          <line
            x1={ball[0] + dir * box.arrowGap}
            y1={ball[1]}
            x2={ball[0] + dir * (box.arrowGap + box.arrowLen - 6 * box.k)}
            y2={ball[1]}
            stroke={who.color}
            strokeWidth={box.k * 3}
          />
          <polygon
            points={tri(
              ball[0] + dir * (box.arrowGap + box.arrowLen - 3 * box.k),
              ball[1],
              box.arrowHead,
              dir,
            )}
            fill={who.color}
          />
        </g>
      ) : null}
      {ball ? <Football cx={ball[0]} cy={ball[1]} rx={box.ballRx} ry={box.ballRy} spot={spot ?? 0} /> : null}
      <polygon
        className="outline"
        points={points([E(0, 0), E(1, 0), E(1, 1), E(0, 1)])}
        fill="none"
        strokeWidth={box.k}
      />
      {downPlate ? (
        <>
          <polygon className="plate-paper" points={downPlate.points} />
          <text
            className="t-dd"
            x={downPlate.cx}
            y={downPlate.cy}
            textAnchor="middle"
            dominantBaseline="central"
            style={{ fontSize: box.down.s, letterSpacing: 0.5 }}
          >
            {paper}
          </text>
        </>
      ) : null}
      {atPlate ? (
        <>
          <polygon className="plate-ink" points={atPlate.points} />
          <text
            className="t-at"
            x={atPlate.cx}
            y={atPlate.cy}
            textAnchor="middle"
            dominantBaseline="central"
            style={{ fontSize: box.at.s }}
          >
            {at}
          </text>
        </>
      ) : null}
      {clockPlate && box.clock ? (
        <>
          <polygon className="plate-ink" points={clockPlate.points} />
          <text
            className="t-clk"
            data-clock=""
            x={clockPlate.cx}
            y={clockPlate.cy}
            textAnchor="middle"
            dominantBaseline="central"
            style={{ fontSize: box.clock.s }}
          >
            {game.clockLabel}
          </text>
        </>
      ) : null}
      {bare ? null : (
        <>
          <polygon className="plate-poss" points={poss.points} fill={who.color} />
          {dir != null ? (
            <polygon className="plate-arrow" points={tri(possArrowX, ph / 2, box.possArrow, dir)} />
          ) : null}
          <text
            className="t-poss"
            x={dir != null ? poss.x0 + box.possText : poss.cx}
            y={poss.cy}
            textAnchor={dir != null ? 'start' : 'middle'}
            dominantBaseline="central"
            style={{ fontSize: box.possSize, letterSpacing: 0.5 }}
          >
            {who.abbr} {BALL}
          </text>
        </>
      )}
      {rzPlate ? (
        <>
          <polygon className="plate-rz" points={rzPlate.points} />
          <text
            className="t-rz"
            x={rzPlate.cx}
            y={rzPlate.cy}
            textAnchor="middle"
            dominantBaseline="central"
            style={{ fontSize: box.rz.s, letterSpacing: 0.5 }}
          >
            {RED_ZONE}
          </text>
        </>
      ) : null}
    </svg>
  );
}

function Football({
  cx,
  cy,
  rx,
  ry,
  spot,
}: {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  spot: number;
}) {
  const sw = Math.max(1, rx * 0.12);
  return (
    <g>
      <ellipse
        data-ball=""
        data-spot={spot}
        className="ball"
        cx={cx}
        cy={cy}
        rx={rx}
        ry={ry}
        strokeWidth={sw}
      />
      <line
        className="lace"
        x1={cx - rx * 0.4}
        y1={cy}
        x2={cx + rx * 0.4}
        y2={cy}
        strokeWidth={Math.max(1, ry * 0.22)}
      />
      {[-0.22, 0, 0.22].map((k) => (
        <line
          key={k}
          className="lace"
          x1={cx + rx * k}
          y1={cy - ry * 0.3}
          x2={cx + rx * k}
          y2={cy + ry * 0.3}
          strokeWidth={Math.max(0.8, ry * 0.15)}
        />
      ))}
    </g>
  );
}
