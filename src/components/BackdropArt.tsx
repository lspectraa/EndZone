import type { ReactNode } from 'react';
import type { BackdropSport } from '../lib/backdrop';

/**
 * The drawn planes of the Live page's background (ez-026, AB-2), from the locked round 3 drawing:
 * procedural lines only, in a 1440×900 box that covers the window. Colours and strengths are in
 * styles/backdrop.css, so a layer's sport and slate state change them without redrawing.
 */

/** Etched along the horizon of the far plane. */
const HORIZON_MARKS: Record<BackdropSport, readonly string[]> = {
  football: ['10', '20', '30', '40', '50', '40', '30', '20', '10'],
  hoops: ['CENTER COURT'],
  hockey: ['CENTER ICE'],
  soccer: ['HALFWAY'],
  baseball: ['LF 330', 'CF 400', 'RF 330'],
  neutral: [],
};

/** Played under a roof: trusses across the top, not a stadium's open corners. */
const INDOOR: ReadonlySet<BackdropSport> = new Set(['hoops', 'hockey']);

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const round = (n: number) => Math.round(n * 10) / 10;

function Plane({ className, children }: { className: string; children: ReactNode }) {
  return (
    <svg className={`bgd-plane ${className}`} viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
      {children}
    </svg>
  );
}

// ---- far plane: light towers, the upper deck, the roof, the horizon ----

function Tower({ x, y }: { x: number; y: number }) {
  return (
    <g className="bgd-tower">
      <rect x={x - 2} y={y + 16} width="4" height={434 - y} />
      <rect className="bgd-tower-head" x={x - 30} y={y} width="60" height="20" rx="2" />
      <path className="bgd-tower-lamps" strokeDasharray="7 4" d={`M${x - 26} ${y + 6.5}h51`} />
    </g>
  );
}

/** Seat rows above the rim of the upper deck, following its curve. */
const SEATS = range(66)
  .map((i) => {
    const x = i * 22;
    return `M${x} ${round(254 + 190 * ((x - 720) / 760) ** 2)}v58`;
  })
  .join('');

const DECK = (
  <>
    <Tower x={250} y={104} />
    <Tower x={1190} y={114} />
    <path className="bgd-bowl" d="M-40 440Q720 250 1480 440V540Q720 350-40 540Z" />
    <path className="bgd-rim" d="M-40 440Q720 250 1480 440" />
    <path className="bgd-tier" d="M-40 480Q720 290 1480 480" />
    <path className="bgd-seats" d={SEATS} />
  </>
);

const ROOF = (
  <>
    <path
      className="bgd-roof"
      d="M-20 0H420L380 118Q180 132-20 112ZM1460 0H1020L1060 118Q1260 132 1460 112Z"
    />
    <path className="bgd-roof-rim" d="M380 118Q180 132-20 112M1060 118Q1260 132 1460 112" />
  </>
);

const TRUSSES = (
  <g className="bgd-truss">
    <path strokeWidth="6" d="M0 96H1440" />
    <path strokeWidth="4" d="M0 150H1440" />
    <path strokeWidth="2.5" d={`M0 96${'l40 54l40-54'.repeat(18)}`} />
  </g>
);

function Far({ sport }: { sport: BackdropSport }) {
  const indoor = INDOOR.has(sport);
  const marks = HORIZON_MARKS[sport];
  return (
    <Plane className="bgd-far">
      {DECK}
      {indoor ? TRUSSES : ROOF}
      {marks.map((mark, i) => (
        <text
          key={i}
          className={indoor ? 'bgd-mark is-floor' : 'bgd-mark'}
          x={Math.round(120 + (i + 0.5) * (1200 / marks.length))}
          y="452"
          transform={indoor ? undefined : 'skewX(-12)'}
        >
          {mark}
        </text>
      ))}
    </Plane>
  );
}

// ---- floodlight rig: light cones, then the lamps they come from ----

/** Two rows of lamps, 7 wide and 5 high. */
function Lamps({ n, gap = 5, x = 0, y = 0 }: { n: number; gap?: number; x?: number; y?: number }) {
  return [2.5, 11.5].map((row) => (
    <path
      key={row}
      className="bgd-lamps"
      strokeDasharray={`7 ${gap}`}
      d={`M${x} ${y + row}h${n * (7 + gap) - gap}`}
    />
  ));
}

const CORNERS = (
  <>
    <g transform="translate(40 6) rotate(-8)">
      <Lamps n={6} />
    </g>
    <g transform="translate(1290 4) rotate(8)">
      <Lamps n={6} />
    </g>
  </>
);

const RIG: Record<BackdropSport, ReactNode> = {
  football: CORNERS,
  hoops: CORNERS,
  neutral: CORNERS,
  hockey: (
    <>
      <g opacity=".9">
        {[300, 580, 860, 1140].map((x) => (
          <g key={x} transform={`translate(${x} 10)`}>
            <Lamps n={4} />
          </g>
        ))}
      </g>
      {CORNERS}
    </>
  ),
  soccer: [110, 1330].map((x, i) => (
    <g key={x} transform={`translate(${x} 18)`}>
      <rect className="bgd-mast" x="-2" y="10" width="4" height="70" />
      <g transform={`rotate(${i ? 6 : -6})`}>
        <Lamps n={5} x={-26} />
      </g>
    </g>
  )),
  baseball: [60, 1290].map((x) => (
    <g key={x} transform={`translate(${x} 14)`}>
      <g>
        <Lamps n={8} gap={4} />
      </g>
      <g>
        <Lamps n={7} gap={4} x={5} y={9} />
      </g>
    </g>
  )),
};

function Rig({ sport, id }: { sport: BackdropSport; id: string }) {
  const [left, right, soft] = [`${id}-l`, `${id}-r`, `${id}-s`];
  return (
    <Plane className="bgd-rig">
      <defs>
        <linearGradient id={left} className="bgd-cone-l" x1="0" y1="0" x2=".3" y2="1">
          <stop offset="0" />
          <stop offset="1" />
        </linearGradient>
        <linearGradient id={right} className="bgd-cone-r" x1="1" y1="0" x2=".6" y2="1">
          <stop offset="0" />
          <stop offset="1" />
        </linearGradient>
        <filter id={soft}>
          <feGaussianBlur stdDeviation="10" />
        </filter>
      </defs>
      <g filter={`url(#${soft})`}>
        <path fill={`url(#${left})`} d="M60-20H150L760 900H250Z" />
        <path fill={`url(#${left})`} opacity=".6" d="M150-20H210L1180 900H820Z" />
        <path fill={`url(#${right})`} d="M1300-20H1400L1000 900H520Z" />
        <path fill={`url(#${right})`} opacity=".55" d="M1230-20H1290L620 900H380Z" />
      </g>
      {RIG[sport]}
    </Plane>
  );
}

// ---- field geometry ----

/** Yard lines from the near sideline to a vanishing point above the window. */
const YARD_LINES = range(23)
  .map((i) => {
    const x = (i - 6) * 130 - 200;
    return `M${x} 960L${round(760 + (x - 760) * 0.18)}-40.4`;
  })
  .join('');

const HASHES = range(23)
  .map((i) => `M470 ${575 + i * 17}h16m524 0h16`)
  .join('');

const FIELD: Record<BackdropSport, ReactNode> = {
  neutral: null,
  football: (
    <>
      <path strokeWidth="1.6" d={YARD_LINES} />
      <path strokeWidth="1.2" d="M-100 640H1600M-100 730H1600" />
      <path strokeWidth="2" d="M-100 830H1600M-100 940H1600" />
      <path strokeWidth="1.4" d={HASHES} />
      <path strokeWidth="3" d="M-100 560H1600" />
    </>
  ),
  hoops: (
    <>
      <g strokeWidth="2">
        <rect x="520" y="520" width="420" height="420" />
        <circle cx="730" cy="560" r="210" />
        <circle cx="730" cy="900" r="70" />
        <circle cx="730" cy="560" r="420" />
        <path d="M180 960A560 520 0 0 1 1280 960M180 560V960M1280 560V960" />
      </g>
      <path strokeWidth="4" d="M690 905H770" />
    </>
  ),
  hockey: (
    <>
      <rect strokeWidth="2.2" x="120" y="470" width="1200" height="470" rx="150" />
      <path className="bgd-blue" strokeWidth="7" opacity=".75" d="M540 470V940M900 470V940" />
      <path className="bgd-red" strokeWidth="5" opacity=".7" d="M720 470V940" />
      <circle className="bgd-blue" strokeWidth="2.4" cx="720" cy="705" r="92" />
      <g className="bgd-red" strokeWidth="2">
        {[330, 1110].map((x) => [590, 830].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="72" />))}
      </g>
      {/* Faceoff dots: round caps on lines with almost no length. */}
      <path
        className="bgd-blue"
        strokeWidth="10"
        strokeLinecap="round"
        opacity=".8"
        d="M330 590h.1M1110 590h.1M330 830h.1M1110 830h.1M720 705h.1"
      />
      <path className="bgd-red" strokeWidth="3" d="M250 470V940M1190 470V940" />
    </>
  ),
  soccer: (
    <>
      <path
        strokeWidth="2"
        d="M150 470H1290V940H150ZM720 470V940M150 560H320V850H150M1290 560H1120V850H1290M150 630H210V780H150M1290 630H1230V780H1290M320 625A90 80 0 0 1 320 785M1120 625A90 80 0 0 0 1120 785"
      />
      <circle strokeWidth="2" cx="720" cy="705" r="110" />
      <circle className="bgd-solid" cx="720" cy="705" r="5" />
    </>
  ),
  baseball: (
    <>
      <path strokeWidth="2.2" d="M720 960L120 420Q720 120 1320 420ZM440 720A300 250 0 0 1 1000 720" />
      <path strokeWidth="2.6" d="M720 900L930 760L720 620L510 760Z" />
      <circle strokeWidth="2.2" cx="720" cy="760" r="26" />
      <g className="bgd-solid">
        {[
          [929, 759],
          [719, 619],
          [509, 759],
        ].map(([x, y]) => (
          <rect
            key={x}
            width="22"
            height="22"
            transform={`translate(${x} ${y}) rotate(45) translate(-11 -11)`}
          />
        ))}
        <path d="M706 900H734V912L720 922L706 912Z" />
      </g>
    </>
  ),
};

function Field({ sport }: { sport: BackdropSport }) {
  return (
    <Plane className="bgd-near">
      <path className="bgd-haze" d="M0 420H1440V680H0Z" />
      <g className="bgd-field">{FIELD[sport]}</g>
    </Plane>
  );
}

/** Far plane, light rig, field: one sport's planes, back to front. `id` keeps two layers' gradients apart. */
export function BackdropArt({ sport, id }: { sport: BackdropSport; id: string }) {
  return (
    <>
      <Far sport={sport} />
      <Rig sport={sport} id={id} />
      <Field sport={sport} />
    </>
  );
}
