import { useId, useState } from 'react';
import { safeLogoSrc } from '../../lib/teamLogo';
import { assetUrl } from '../../lib/thumb/assets';
import { FIELD_BASE, type ResolvedSide } from '../../lib/thumb/colors';
import { placeTransform, seamEnds } from '../../lib/thumb/looks';
import type { ThumbPaint } from '../../lib/thumb/paint';

/**
 * Generated 16:9 art. Stripes are drawn after the motif so the seam stays crisp
 * (the approved frames; the spec's layer list puts them under the motif).
 * Scores and pills are not painted here: they sit outside the state filter.
 *
 * `corners`: the marks are smaller and stand at the two sides, over the scores of the phone's
 * half-width card (ez-033). Otherwise each is in the middle of its half.
 */
export function GameThumb({ paint, corners = false }: { paint: ThumbPaint; corners?: boolean }) {
  const uid = useId().replace(/:/g, '');
  const { width: w, height: h, look, away, home } = paint;
  const { top, bottom } = seamEnds(look, w, h);
  const edge = Math.max(6, w * 0.028);
  const awayFill = away.hatch ? `url(#${uid}ha)` : away.field;
  const homeFill = home.hatch ? `url(#${uid}hh)` : home.field;
  const motif = assetUrl(paint.motif);
  const texture = paint.texture ? assetUrl(paint.texture.name) : null;
  const equip = assetUrl(paint.equip);
  return (
    <div className={`thumb-art thumb is-${paint.state}`} data-look={paint.lookIndex} data-thumb={paint.key}>
      <svg className="tsvg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          {away.hatch ? <Hatch id={`${uid}ha`} color={away.field} /> : null}
          {home.hatch ? <Hatch id={`${uid}hh`} color={home.field} /> : null}
          <linearGradient id={`${uid}sh`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0.35" stopColor="#000" stopOpacity="0" />
            <stop offset="1" stopColor="#000" stopOpacity="0.62" />
          </linearGradient>
        </defs>
        <rect width={w} height={h} fill={FIELD_BASE} />
        <polygon points={`0,0 ${top},0 ${bottom},${h} 0,${h}`} fill={awayFill} />
        <polygon points={`${top},0 ${w},0 ${w},${h} ${bottom},${h}`} fill={homeFill} />
        {away.rim ? (
          <polygon
            points={`0,0 ${top},0 ${bottom},${h} 0,${h}`}
            fill="none"
            stroke={away.edge}
            strokeWidth="2"
          />
        ) : null}
        {home.rim ? (
          <polygon
            points={`${top},0 ${w},0 ${w},${h} ${bottom},${h}`}
            fill="none"
            stroke={home.edge}
            strokeWidth="2"
          />
        ) : null}
        {texture && paint.texture ? (
          <g
            opacity={paint.texture.opacity}
            transform={paint.texture.flip ? `translate(${w} 0) scale(-1 1)` : undefined}
          >
            <image href={texture} width={w} height={h} preserveAspectRatio="none" />
          </g>
        ) : null}
        {motif ? (
          <image
            href={motif}
            width="320"
            height="180"
            opacity={paint.motifOpacity}
            preserveAspectRatio="none"
            transform={placeTransform(look.place, look.flip, w, h)}
            data-motif={paint.motif ?? undefined}
          />
        ) : (
          <Beams w={w} h={h} />
        )}
        {equip ? (
          <image
            href={equip}
            x={w * 0.66}
            y={h * 0.5}
            width={w * 0.3}
            height={h * 0.5}
            opacity="0.16"
            preserveAspectRatio="xMidYMid meet"
          />
        ) : null}
        <polygon
          points={`${top - edge},0 ${top - 1},0 ${bottom - 1},${h} ${bottom - edge},${h}`}
          fill={away.edge}
        />
        <polygon
          points={`${top + 1},0 ${top + edge},0 ${bottom + edge},${h} ${bottom + 1},${h}`}
          fill={home.edge}
        />
        <rect width={w} height={h} fill={`url(#${uid}sh)`} />
      </svg>
      <Mark
        side={away}
        x={corners ? CORNER.x : ((w * look.seam) / 2 / w) * 100}
        y={corners ? CORNER.y : 40}
        scale={corners ? CORNER.scale : 1}
        box={w}
        height={h}
      />
      {home.mark ? (
        <Mark
          side={home}
          x={corners ? 100 - CORNER.x : ((w * look.seam + w) / 2 / w) * 100}
          y={corners ? CORNER.y : 40}
          scale={corners ? CORNER.scale : 1}
          box={w}
          height={h}
        />
      ) : null}
    </div>
  );
}

function Hatch({ id, color }: { id: string; color: string }) {
  return (
    <pattern id={id} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-35)">
      <rect width="8" height="8" fill={color} />
      <rect width="3" height="8" fill="#000" fillOpacity="0.28" />
    </pattern>
  );
}

/** Where the marks stand with `corners`, in % of the art, and how much smaller they are. */
const CORNER = { x: 14, y: 46, scale: 0.76 } as const;

/** Unknown sport: diagonal beams and the amber accent, no kit file. */
function Beams({ w, h }: { w: number; h: number }) {
  const lines = [];
  for (let i = -4; i < 8; i++) {
    lines.push(
      <line
        key={i}
        x1={(i * w) / 6}
        y1={h}
        x2={(i * w) / 6 + w * 0.5}
        y2={0}
        stroke="#ffb547"
        strokeOpacity="0.35"
        strokeWidth="2"
      />,
    );
  }
  return <g>{lines}</g>;
}

function Mark({
  side,
  x,
  y,
  scale,
  box,
  height,
}: {
  side: ResolvedSide;
  x: number;
  y: number;
  scale: number;
  box: number;
  height: number;
}) {
  const r = Math.min(height * 0.21, box * 0.12) * scale;
  const size = side.logo ? r * 2.25 : r * 2;
  // Both axes share one length: the disc grows with the banner's width and
  // stays round, stopping before it leaves the art.
  const span = Math.round((size / box) * 100 * 1000) / 1000;
  const cap = 2 * Math.min(y, 100 - y) - 8;
  const extent = `min(${span}cqw, ${cap}cqh)`;
  const url = safeLogoSrc(side.tbd ? null : side.logo);
  const [broken, setBroken] = useState<string | null>(null);
  const show = url != null && broken !== url && !side.tbd;
  const dashed = side.slate || side.tbd;
  return (
    <span
      className={`mk hm-mark${dashed ? ' is-dashed' : ''}${side.tbd ? ' is-tbd' : ''}`}
      data-mark={show ? 'logo' : 'monogram'}
      data-team={side.abbr}
      style={{
        left: `${x}%`,
        top: `${y}%`,
        width: extent,
        height: extent,
        // No ink: the letters sit on the dark disc, where white always reads (colors.ts DISC_CORE).
        ['--disc' as string]: side.disc,
        ['--edge' as string]: side.edge,
      }}
    >
      {show ? (
        <img src={url} alt="" decoding="async" onError={() => setBroken(url)} />
      ) : (
        <b>{side.tbd ? 'TBD' : side.abbr}</b>
      )}
    </span>
  );
}
