import { memo, useId, useState } from 'react';
import { safeLogoSrc } from '../../lib/teamLogo';
import { assetUrl } from '../../lib/thumb/assets';
import { FIELD_BASE, type ResolvedSide } from '../../lib/thumb/colors';
import { BLOOM, FRAME, HAIRLINE, RAYS, RIBBON } from '../../lib/thumb/foil';
import { placeTransform, seamEnds } from '../../lib/thumb/looks';
import type { ThumbPaint } from '../../lib/thumb/paint';
import type { MarkPlace } from '../../lib/thumb/sizes';

/**
 * Generated 16:9 art. Stripes are drawn after the motif so the seam stays crisp
 * (the approved frames; the spec's layer list puts them under the motif).
 * Scores and pills are not painted here: they sit outside the state filter.
 *
 * A championship game (ez-053) has floodlight rays, its sport's trophy and a gold foil ribbon where the
 * two stripes are. A starred team has an amber bloom behind its half and an amber ring on its mark.
 *
 * The art keeps its shape and is cropped to the box it is in (ez-067: 100px high on a card). `marks`:
 * where the two marks stand on a card or the hero strip and how big they are, whatever the look says,
 * so a score can stand beside each, facing the middle, or under it (the phone). Otherwise each is in the middle of its half.
 *
 * `paintGame` gives the same `paint` until the picture changes, so a new score does not draw it (ez-039).
 */
export const GameThumb = memo(function GameThumb({ paint, marks }: { paint: ThumbPaint; marks?: MarkPlace }) {
  const uid = useId().replace(/:/g, '');
  const { width: w, height: h, look, away, home, champ, fav } = paint;
  const { top, bottom } = seamEnds(look, w, h);
  const edge = Math.max(6, w * 0.028);
  const awayFill = away.hatch ? `url(#${uid}ha)` : away.field;
  const homeFill = home.hatch ? `url(#${uid}hh)` : home.field;
  const motif = assetUrl(paint.motif);
  const texture = paint.texture ? assetUrl(paint.texture.name) : null;
  const equip = assetUrl(paint.equip);
  const watermark = assetUrl(champ?.watermark);
  const toFrame = `scale(${w / FRAME.w} ${h / FRAME.h})`;
  const starred = { away: fav === 'away' || fav === 'both', home: fav === 'home' || fav === 'both' };
  /** A band along the seam, from `a` to `b` off its middle. */
  const band = (a: number, b: number) => `${top + a},0 ${top + b},0 ${bottom + b},${h} ${bottom + a},${h}`;
  return (
    <div className={`thumb-art thumb is-${paint.state}`} data-look={paint.lookIndex} data-thumb={paint.key}>
      <svg className="tsvg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <defs>
          {away.hatch ? <Hatch id={`${uid}ha`} color={away.field} /> : null}
          {home.hatch ? <Hatch id={`${uid}hh`} color={home.field} /> : null}
          <linearGradient id={`${uid}sh`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0.35" stopColor="#000" stopOpacity="0" />
            <stop offset="1" stopColor="#000" stopOpacity="0.62" />
          </linearGradient>
          {starred.away ? <Bloom id={`${uid}ba`} color={away.field} /> : null}
          {starred.home ? <Bloom id={`${uid}bh`} color={home.field} /> : null}
          {champ ? (
            <>
              <linearGradient id={`${uid}fo`} x1="0" y1="0" x2="1" y2="1">
                {RIBBON.stops.map(([offset, color]) => (
                  <stop key={offset} offset={offset} stopColor={color} />
                ))}
              </linearGradient>
              <linearGradient id={`${uid}ry`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={RAYS.color} stopOpacity={RAYS.from} />
                <stop offset="1" stopColor={RAYS.color} stopOpacity="0" />
              </linearGradient>
            </>
          ) : null}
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
        {(['away', 'home'] as const).map((side) =>
          starred[side] ? (
            <circle
              key={side}
              cx={BLOOM[side].cx}
              cy={BLOOM[side].cy}
              r={BLOOM.r}
              transform={toFrame}
              fill={`url(#${uid}b${side === 'away' ? 'a' : 'h'})`}
              opacity={BLOOM.opacity}
              data-bloom={side}
            />
          ) : null,
        )}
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
        {champ ? (
          <>
            <g transform={toFrame} data-foil="rays">
              {RAYS.beams.map((b) => (
                <polygon key={b.points} points={b.points} fill={`url(#${uid}ry)`} opacity={b.opacity} />
              ))}
            </g>
            {watermark ? (
              <image
                href={watermark}
                width={w}
                height={h}
                preserveAspectRatio="xMidYMid meet"
                data-watermark={champ.watermark ?? undefined}
              />
            ) : null}
            <polygon
              points={band(-champ.ribbon.half, champ.ribbon.half)}
              fill={`url(#${uid}fo)`}
              opacity={RIBBON.opacity}
              data-foil="ribbon"
            />
            {[-1, 1].map((side) => {
              const near = side * (champ.ribbon.half + champ.ribbon.gap);
              return (
                <polygon
                  key={side}
                  points={band(near, near + side * champ.ribbon.hair)}
                  fill={HAIRLINE.color}
                  opacity={HAIRLINE.opacity}
                  data-foil="hairline"
                />
              );
            })}
          </>
        ) : (
          <>
            <polygon points={band(-edge, -1)} fill={away.edge} data-seam="away" />
            <polygon points={band(1, edge)} fill={home.edge} data-seam="home" />
          </>
        )}
        <rect width={w} height={h} fill={`url(#${uid}sh)`} />
      </svg>
      <Mark
        side={away}
        starred={starred.away}
        x={marks?.x[0] ?? ((w * look.seam) / 2 / w) * 100}
        y={marks?.y ?? 40}
        px={marks?.size}
        fit={marks?.fit ? '--mk-x0' : undefined}
        box={w}
        height={h}
      />
      {home.mark ? (
        <Mark
          side={home}
          starred={starred.home}
          x={marks?.x[1] ?? ((w * look.seam + w) / 2 / w) * 100}
          y={marks?.y ?? 40}
          px={marks?.size}
          fit={marks?.fit ? '--mk-x1' : undefined}
          box={w}
          height={h}
        />
      ) : null}
    </div>
  );
});

function Hatch({ id, color }: { id: string; color: string }) {
  return (
    <pattern id={id} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-35)">
      <rect width="8" height="8" fill={color} />
      <rect width="3" height="8" fill="#000" fillOpacity="0.28" />
    </pattern>
  );
}

/** The bloom's gradient: amber, then the team's own colour, then nothing. */
function Bloom({ id, color }: { id: string; color: string }) {
  return (
    <radialGradient id={id}>
      <stop offset="0" stopColor={BLOOM.amber} stopOpacity={BLOOM.amberOpacity} />
      <stop offset={BLOOM.team} stopColor={color} stopOpacity={BLOOM.teamOpacity} />
      <stop offset="1" stopColor={color} stopOpacity="0" />
    </radialGradient>
  );
}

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
  starred,
  x,
  y,
  px,
  fit,
  box,
  height,
}: {
  side: ResolvedSide;
  /** One of the user's teams: the amber ring. */
  starred: boolean;
  x: number;
  y: number;
  /** Its width. Omitted: from the art's own size, a logo a little wider. */
  px?: number;
  /** The custom property the stylesheet places it with. */
  fit?: string;
  box: number;
  height: number;
}) {
  const r = Math.min(height * 0.21, box * 0.12);
  const size = side.logo ? r * 2.25 : r * 2;
  // Both axes share one length: the disc grows with the banner's width and
  // stays round, stopping before it leaves the art.
  const span = Math.round((size / box) * 100 * 1000) / 1000;
  const cap = 2 * Math.min(y, 100 - y) - 8;
  const fixed = px != null ? `${px}px` : `min(${span}cqw, ${cap}cqh)`;
  const extent = fit ? `var(--mk-box, ${fixed})` : fixed;
  const url = safeLogoSrc(side.tbd ? null : side.logo);
  const [broken, setBroken] = useState<string | null>(null);
  const show = url != null && broken !== url && !side.tbd;
  const dashed = side.slate || side.tbd;
  return (
    <span
      className={`mk hm-mark${dashed ? ' is-dashed' : ''}${side.tbd ? ' is-tbd' : ''}${starred ? ' is-fav' : ''}`}
      data-mark={show ? 'logo' : 'monogram'}
      data-team={side.abbr}
      style={{
        left: fit ? `var(${fit}, ${x}%)` : `${x}%`,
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
