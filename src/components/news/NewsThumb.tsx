import { memo, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { categoryOf } from '../../lib/newsCategory';
import { markFor, teamsFor, useNewsArt } from '../../lib/newsArtStore';
import { safeLogoSrc } from '../../lib/teamLogo';
import { assetUrl } from '../../lib/thumb/assets';
import { FIELD_BASE, type ResolvedSide } from '../../lib/thumb/colors';
import { DRAWN_MARK as D, paintNews, type NewsArtPaint, type NewsMark } from '../../lib/thumb/newsArt';
import type { Sport } from '../../types';

/** What a thumbnail reads from a story. NewsCard, NewsItem and NewsView all fit. */
export interface NewsThumbStory {
  id: string;
  headline: string;
  sport: Sport | null;
  teamsConfident?: readonly string[] | null;
}

/** The height and size of the marks, in px, on a picture with words over its lower half (ez-033). */
export interface CrestPlace {
  y: number;
  r: number;
}

/**
 * The generated B2 news thumbnail (ez-012): Marquee art with the big category word, the glyph
 * chip, the sport tag and the confident teams' logos (or the sport or generic mark). It replaces
 * the feed picture on every news surface. Decorative: the headline beside it carries the story.
 */
export function NewsThumb({
  story,
  width,
  look,
  crests,
  className,
}: {
  story: NewsThumbStory;
  /** Rendered width in CSS px; the art is 16:9 and the small-size rules follow it. */
  width: number;
  /** List-adjusted look from `listLooks`. */
  look?: number;
  crests?: CrestPlace;
  className?: string;
}) {
  const data = useNewsArt();
  const paint = paintNews({
    id: story.id,
    headline: story.headline,
    sport: story.sport,
    category: categoryOf(story.headline, story.sport),
    teams: teamsFor(data, story.teamsConfident ?? [], story.sport),
    leagueMark: markFor(data, story.sport),
    width,
    look,
  });
  return (
    <NewsThumbArt
      // The painter's result is shared (memoized), so the moved marks go on a copy.
      paint={crests ? { ...paint, marks: paint.marks.map((mark) => ({ ...mark, ...crests })) } : paint}
      className={className}
    />
  );
}

/**
 * A thumbnail as wide as its box (the summary dialog's hero), drawn at the measured width so the
 * overlays and the small-size rules follow it. `width` is used until the box is measured.
 */
export function FillNewsThumb({
  story,
  width,
  look,
  crests,
  className,
}: {
  story: NewsThumbStory;
  width: number;
  look?: number;
  crests?: CrestPlace;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState(width);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const read = () => {
      const next = Math.floor(el.getBoundingClientRect().width);
      if (next > 0) setMeasured(next);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className={`nthumb-fill${className ? ` ${className}` : ''}`}>
      <NewsThumb story={story} width={measured} look={look} crests={crests} />
    </div>
  );
}

/** The painter gives the same `paint` until the picture changes, so nothing else draws it again (ez-039). */
export const NewsThumbArt = memo(function NewsThumbArt({
  paint,
  className,
}: {
  paint: NewsArtPaint;
  className?: string;
}) {
  const style = {
    ['--nt-w' as string]: `${paint.width}px`,
    ['--nk' as string]: paint.k.toFixed(3),
    ['--cc' as string]: paint.category.color,
  } as CSSProperties;
  const glyph = assetUrl(paint.glyph);
  return (
    <div
      className={`nthumb lg${paint.size}${paint.small ? ' is-small' : ''}${className ? ` ${className}` : ''}`}
      data-tier={paint.tier}
      data-cat={paint.category.key}
      data-look={paint.lookIndex}
      data-teams={paint.teamsShown}
      data-teams-in={paint.teamsIn}
      data-w={paint.width}
      aria-hidden="true"
      style={style}
    >
      <Art paint={paint} />
      {paint.marks.map((m, i) =>
        m.kind === 'team' || m.kind === 'league' ? <LogoMark key={i} mark={m} paint={paint} /> : null,
      )}
      <span className="nplate" />
      <span className="nsport" data-sport={paint.sportTag}>
        {paint.sportTag}
      </span>
      <span className="nglyph">
        {glyph ? (
          <i
            style={
              {
                ['--glyph' as string]: `url("${glyph}")`,
                width: `${paint.glyphSize}px`,
                height: `${paint.glyphSize}px`,
              } as CSSProperties
            }
          />
        ) : null}
      </span>
      <span className="nword" style={{ fontSize: `${paint.wordSize}px` }}>
        <i className="ntick" />
        {paint.category.word}
      </span>
    </div>
  );
});

function Art({ paint }: { paint: NewsArtPaint }) {
  const uid = useId().replace(/:/g, '');
  const { width: w, height: h, away, home, seam } = paint;
  const texture = paint.texture ? assetUrl(paint.texture.name) : null;
  const motif = paint.motif ? assetUrl(paint.motif.name) : null;
  const catMotif = assetUrl(paint.categoryMotif.name);
  const { top, bottom, edge } = seam;
  return (
    <svg className="tsvg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
      <defs>
        <linearGradient id={`${uid}sh`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.4" stopColor={D.shade} stopOpacity="0" />
          <stop offset="1" stopColor={D.shade} stopOpacity="0.55" />
        </linearGradient>
      </defs>
      <rect width={w} height={h} fill={FIELD_BASE} />
      {paint.bands.length ? (
        paint.bands.map((b, i) => (
          <g key={i}>
            <polygon points={b.points} fill={b.fill} />
            {b.separator ? <polygon points={b.separator} fill={FIELD_BASE} fillOpacity="0.55" /> : null}
          </g>
        ))
      ) : (
        <>
          <polygon points={`0,0 ${top},0 ${bottom},${h} 0,${h}`} fill={away.field} />
          <polygon points={`${top},0 ${w},0 ${w},${h} ${bottom},${h}`} fill={home.field} />
          <polygon
            points={`${top - edge},0 ${top - 1},0 ${bottom - 1},${h} ${bottom - edge},${h}`}
            fill={away.edge}
          />
          <polygon
            points={`${top + 1},0 ${top + edge},0 ${bottom + edge},${h} ${bottom + 1},${h}`}
            fill={home.edge}
          />
        </>
      )}
      {texture && paint.texture ? (
        <g
          opacity={paint.texture.opacity}
          transform={paint.texture.flip ? `translate(${w} 0) scale(-1 1)` : undefined}
        >
          <image href={texture} width={w} height={h} preserveAspectRatio="none" />
        </g>
      ) : null}
      {motif && paint.motif ? (
        paint.motif.transform ? (
          <image
            href={motif}
            width="320"
            height="180"
            opacity={paint.motif.opacity}
            preserveAspectRatio="none"
            transform={paint.motif.transform}
            data-motif={paint.motif.name}
          />
        ) : (
          <image
            href={motif}
            width={w}
            height={h}
            opacity={paint.motif.opacity}
            preserveAspectRatio="xMidYMid slice"
            data-motif={paint.motif.name}
          />
        )
      ) : null}
      {catMotif ? (
        <image
          href={catMotif}
          width="320"
          height="180"
          opacity={paint.categoryMotif.opacity}
          preserveAspectRatio="none"
          transform={paint.categoryMotif.transform}
          data-motif={paint.categoryMotif.name}
        />
      ) : null}
      {paint.marks.map((m, i) =>
        m.kind === 'soccer' ? (
          <SoccerBall key={i} x={m.x} y={m.y} r={m.r} />
        ) : m.kind === 'generic' ? (
          <EndZoneMark key={i} x={m.x} y={m.y} r={m.r} />
        ) : null,
      )}
      <rect width={w} height={h} fill={`url(#${uid}sh)`} />
      {paint.rim ? (
        <rect
          x="1"
          y="1"
          width={w - 2}
          height={h - 2}
          fill="none"
          stroke={D.rim}
          strokeOpacity="0.18"
          strokeWidth="2"
        />
      ) : null}
    </svg>
  );
}

/** The drawn generic soccer mark: a white ball with a dark pentagon in a ring, no league branding. */
function SoccerBall({ x, y, r }: { x: number; y: number; r: number }) {
  const R = r * 0.98;
  const pts: [number, number][] = [];
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
    pts.push([x + R * 0.36 * Math.cos(a), y + R * 0.36 * Math.sin(a)]);
  }
  return (
    <g className="nmk-drawn" data-mark="soccer" data-team="SOCCER-generic">
      <circle
        cx={x}
        cy={y}
        r={r}
        fill={D.ring}
        fillOpacity="0.55"
        stroke={D.ringLine}
        strokeOpacity="0.7"
        strokeWidth="2"
      />
      <circle cx={x} cy={y} r={R * 0.78} fill={D.ball} stroke={D.ballInk} strokeWidth="1.5" />
      <polygon points={pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')} fill={D.ballInk} />
      <g stroke={D.ballInk} strokeWidth="1.6">
        {pts.map(([px, py], i) => {
          const dx = px - x;
          const dy = py - y;
          const len = Math.hypot(dx, dy) || 1;
          return (
            <line key={i} x1={px} y1={py} x2={x + (dx / len) * R * 0.92} y2={y + (dy / len) * R * 0.92} />
          );
        })}
      </g>
    </g>
  );
}

/** The dashed EndZone mark of the generic tier: the goalpost with the amber chevron. */
function EndZoneMark({ x, y, r }: { x: number; y: number; r: number }) {
  return (
    <g className="nmk-drawn" data-mark="generic" data-team="EZ">
      <circle cx={x} cy={y} r={r} fill={D.disc} stroke={D.discLine} strokeWidth="2" strokeDasharray="5 4" />
      <g
        transform={`translate(${x - r * 0.62} ${y - r * 0.62}) scale(${(r * 1.24) / 24})`}
        fill="none"
        stroke={D.post}
        strokeWidth="2.4"
      >
        <path d="M5 3v8h14V3M12 11v10" />
        <path d="M10 6l2-2 2 2" stroke={D.chevron} />
      </g>
    </g>
  );
}

/**
 * A team logo or a league mark, as on the approved frames: the logo on a soft halo, no disc. A
 * logo that is missing or fails to load becomes the Marquee monogram disc.
 */
function LogoMark({
  mark,
  paint,
}: {
  mark: Extract<NewsMark, { kind: 'team' | 'league' }>;
  paint: NewsArtPaint;
}) {
  const side: ResolvedSide = mark.side;
  const raw = mark.kind === 'team' ? side.logo : mark.logo;
  const url = safeLogoSrc(raw);
  const [broken, setBroken] = useState<string | null>(null);
  const show = url != null && broken !== url;
  const letters =
    (mark.kind === 'team' ? side.abbr : mark.label.replace(/[^A-Za-z0-9]/g, '').slice(0, 4)) || '?';
  const size = show ? mark.r * 2.25 : mark.r * 2;
  const dashed = !show && side.slate;
  return (
    <span
      className={`mk nmk${show ? ' is-logo' : ''}${dashed ? ' is-dashed' : ''}`}
      data-mark={show ? (mark.kind === 'team' ? 'logo' : 'league') : 'monogram'}
      data-team={mark.kind === 'team' ? side.abbr : `league:${mark.label}`}
      style={{
        left: `${(mark.x / paint.width) * 100}%`,
        top: `${(mark.y / paint.height) * 100}%`,
        width: `${(size / paint.width) * 100}%`,
        height: `${(size / paint.height) * 100}%`,
        ['--disc' as string]: side.disc,
        ['--edge' as string]: side.edge,
      }}
    >
      {show ? <img src={url} alt="" decoding="async" onError={() => setBroken(url)} /> : <b>{letters}</b>}
    </span>
  );
}
