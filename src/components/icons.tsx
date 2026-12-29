import { reasonFamily } from '../lib/reasons';
import type { ReasonId } from '../types';

// Inline icons (aria-hidden; every icon is paired with a text label).
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const };

export function SpeakerIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
      <path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" {...P} />
    </svg>
  );
}

export function MuteIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
      <path d="M16.5 9.5l5 5m0-5l-5 5" {...P} />
    </svg>
  );
}

export function PinIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M9 3h6l-1 6 4 4H6l4-4zM12 13v8" {...P} strokeLinejoin="round" />
    </svg>
  );
}

export function PlugIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4" {...P} />
    </svg>
  );
}

export function GearIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="3" {...P} strokeWidth={1.5} />
      <path
        d="M8 1v2M8 13v2M1 8h2M13 8h2M3 3l1.4 1.4M11.6 11.6L13 13M13 3l-1.4 1.4M4.4 11.6L3 13"
        {...P}
        strokeWidth={1.5}
      />
    </svg>
  );
}

export function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 5v14l11-7z" fill="currentColor" />
    </svg>
  );
}

/** One icon per reason family (see `reasonFamily`); always paired with a text label. */
export function ReasonIcon({ reason }: { reason: ReasonId }) {
  const family = reasonFamily(reason);
  switch (family) {
    case 'decider':
      // A bolt: the next score ends it.
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M13 2L4 14h7l-1 8 9-12h-7z" fill="currentColor" />
        </svg>
      );
    case 'late':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="13" r="8" {...P} />
          <path d="M12 9v4l3 2M9 2h6" {...P} />
        </svg>
      );
    case 'scoring':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" {...P} />
          <circle cx="12" cy="12" r="4" fill="currentColor" />
        </svg>
      );
    case 'scoring_position':
      // The infield diamond with a runner on second (filled) and on third.
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3l9 9-9 9-9-9z" {...P} strokeLinejoin="round" />
          <rect x="9.5" y="3.5" width="5" height="5" transform="rotate(45 12 6)" fill="currentColor" />
          <rect x="3.5" y="9.5" width="5" height="5" transform="rotate(45 6 12)" fill="currentColor" />
        </svg>
      );
    case 'no_hitter':
      // A ball with a slash: no hits.
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" {...P} />
          <path d="M7.5 6.5c1.6 1.4 2.5 3.4 2.5 5.5s-.9 4.1-2.5 5.5" {...P} strokeWidth={1.4} />
          <path d="M16.5 6.5c-1.6 1.4-2.5 3.4-2.5 5.5s.9 4.1 2.5 5.5" {...P} strokeWidth={1.4} />
          <path d="M4 20L20 4" {...P} strokeWidth={2.4} />
        </svg>
      );
    case 'upset':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3l10 18H2z" {...P} strokeLinejoin="round" />
          <path d="M12 10v5M12 18v.5" {...P} strokeWidth={2.4} />
        </svg>
      );
    case 'wp_swing':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 16l5-5 4 4 8-9" {...P} strokeWidth={2.4} strokeLinejoin="round" />
          <path d="M15 6h5v5" {...P} strokeWidth={2.4} />
        </svg>
      );
    case 'favorite':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z"
            fill="currentColor"
          />
        </svg>
      );
    case 'best':
      // Three bars, tallest first: the best game on the slate right now.
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 20V6M12 20V10M18 20v-6" {...P} strokeWidth={2.4} />
        </svg>
      );
    case 'pinned':
      return <PinIcon />;
    default: {
      const never: never = family;
      return never;
    }
  }
}

// ---- multiview v3 (mockup glyphs; square caps, no fills beyond the shapes) ----
const S = { fill: 'none', stroke: 'currentColor' } as const;

export function MakeMainIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2.5" y="3" width="13" height="10" fill="currentColor" />
      <rect x="15" y="15" width="6.5" height="6" {...S} strokeWidth={2} />
      <path d="M13 18.5H8.5V15" {...S} strokeWidth={2} />
    </svg>
  );
}

/** Four tiles: the multiview. */
export function GridIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" {...S} strokeWidth={2} />
    </svg>
  );
}

export function PinOutlineIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8.5 3h7l-1.2 6.2 3.7 3.8H6l3.7-3.8zM12 13v8" {...S} strokeWidth={2} strokeLinejoin="miter" />
    </svg>
  );
}

export function UnpinIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8.5 3h7l-1.2 6.2 3.7 3.8H6l3.7-3.8zM12 13v8" {...S} strokeWidth={2} strokeLinejoin="miter" />
      <path d="M4 4l16 16" stroke="currentColor" strokeWidth={2.2} />
    </svg>
  );
}

export function StarIcon({ filled = false }: { filled?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 2.6l2.6 5.8 6.3.6-4.8 4.2 1.4 6.2L12 16.3 6.5 19.4l1.4-6.2L3.1 9l6.3-.6z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="miter"
      />
    </svg>
  );
}

export function DetailsIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 6h16M4 12h16M4 18h10" {...S} strokeWidth={2} />
    </svg>
  );
}

export function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 12.5l5.5 5.5L20 6" {...S} strokeWidth={2.4} />
    </svg>
  );
}

export function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M20 12a8 8 0 1 1-2.3-5.6" {...S} strokeWidth={2} />
      <path d="M20 3.5V8h-4.5" {...S} strokeWidth={2} />
    </svg>
  );
}

/** Arrow down to a line: an update to download (the app update banner). */
export function DownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3.5v11M7 10l5 5 5-5M4.5 20h15" {...S} strokeWidth={2.2} />
    </svg>
  );
}

/** A break slate. `slashed` is the action that turns commercial detection off. */
export function CommercialIcon({ slashed = false }: { slashed?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 5.5h18v13H3z" {...S} strokeWidth={2} />
      <path d="M9 9v6M15 9v6" {...S} strokeWidth={2.2} />
      {slashed && <path d="M4 20L20 4" stroke="currentColor" strokeWidth={2.2} />}
    </svg>
  );
}

/** Two crop marks: how the picture sits in its tile. */
export function PictureIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 2v15h15M2 7h15v15" {...S} strokeWidth={2} />
    </svg>
  );
}

export function SwapIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 8h15M14 4l4 4-4 4M21 16H6M10 12l-4 4 4 4" {...S} strokeWidth={2.2} />
    </svg>
  );
}

export function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12z" {...S} strokeWidth={2} />
      <circle cx="12" cy="12" r="3.2" fill="currentColor" />
    </svg>
  );
}

export function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 5l14 14M19 5L5 19" stroke="currentColor" strokeWidth={2.6} />
    </svg>
  );
}

export function ChevronIcon({ up = false }: { up?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={up ? 'M5 15l7-7 7 7' : 'M5 9l7 7 7-7'} {...S} strokeWidth={3} />
    </svg>
  );
}

export function CaptionsIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M2.5 5h19v14h-19z" {...S} strokeWidth={2} />
      <path d="M10.5 10.2a2.6 2.6 0 1 0 0 3.6M17.5 10.2a2.6 2.6 0 1 0 0 3.6" {...S} strokeWidth={2} />
    </svg>
  );
}

export function PopOutIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M2.5 4h19v16h-19z" {...S} strokeWidth={2} />
      <rect x="11.5" y="11" width="8" height="7" fill="currentColor" />
    </svg>
  );
}

export function FullscreenIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6" {...S} strokeWidth={2.4} />
    </svg>
  );
}

/** Four bars that bounce on the audible tile (static under reduced motion). */
export function EqBars() {
  return (
    <span className="eq" aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}
