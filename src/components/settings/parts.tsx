import type { ReactNode } from 'react';
import { Heading, KickerLine } from '../Heading';
import { TeamLogo } from '../TeamLogo';

export type SectionId = 'data' | 'src' | 'fav' | 'dir' | 'bb' | 'brk' | 'delay' | 'news' | 'time' | 'upd';

/** Section art for the head plate (decoration; colours come from settings.css classes). */
const SECTION_ICON: Record<SectionId, ReactNode> = {
  data: (
    <svg viewBox="0 0 60 60" className="stroke">
      <path d="M30 34v20M18 54h24M30 34l-10-22M30 34l10-22M14 20a20 20 0 0 1 32 0M8 12a28 28 0 0 1 44 0" />
    </svg>
  ),
  src: (
    <svg viewBox="0 0 60 60" className="stroke">
      <path d="M22 6v14M38 6v14M14 20h32v10a16 16 0 0 1-32 0zM30 46v10" />
    </svg>
  ),
  fav: (
    <svg viewBox="0 0 60 60">
      <path d="M30 4l7.6 17 18.4 1.8-14 12.3 4.1 18.1L30 44l-16.1 9.2 4.1-18.1-14-12.3L22.4 21z" />
    </svg>
  ),
  dir: (
    <svg viewBox="0 0 60 60">
      <rect x="8" y="6" width="44" height="18" />
      <rect className="a" x="12" y="10" width="8" height="10" />
      <rect className="a" x="26" y="10" width="8" height="10" />
      <rect className="a" x="40" y="10" width="8" height="10" />
      <path d="M26 24h8l6 32h-6l-4-22-4 22h-6z" />
    </svg>
  ),
  bb: (
    <svg viewBox="0 0 60 60" className="stroke">
      <path d="M30 6l24 24-24 24L6 30z" />
      <circle className="dot" cx="30" cy="30" r="5" />
    </svg>
  ),
  brk: (
    <svg viewBox="0 0 60 60">
      <path d="M4 12h52v34H4z" />
      <path className="a" d="M8 16h22v26H8z" />
      <path className="a faint" d="M34 16h18v12H34z" />
      <path className="a" d="M34 32h18v10H34z" />
      <path d="M20 50h20v4H20z" />
    </svg>
  ),
  delay: (
    <svg viewBox="0 0 60 60" className="stroke">
      <circle cx="30" cy="32" r="22" />
      <path d="M30 18v14l9 6M24 4h12" />
    </svg>
  ),
  news: (
    <svg viewBox="0 0 60 60">
      <path d="M6 10h40v40H10a4 4 0 0 1-4-4z" />
      <path d="M46 20h8v26a4 4 0 0 1-8 0z" />
      <path className="a" d="M12 16h28v10H12z" />
      <path className="a" d="M12 30h28v4H12zM12 38h20v4H12z" />
    </svg>
  ),
  time: (
    <svg viewBox="0 0 60 60">
      <path d="M6 44h48v4H6z" />
      <path className="a" d="M10 36h6v8h-6zM22 28h6v16h-6zM34 20h6v24h-6zM46 12h6v32h-6z" />
      <path d="M8 8h18v4H8zM8 16h10v4H8z" />
    </svg>
  ),
  upd: (
    <svg viewBox="0 0 60 60">
      <path d="M8 50h44v4H8z" />
      <path className="a" d="M26 6h8v24h10L30 44 16 30h10z" />
    </svg>
  ),
};

/** "of 09": how many sections there are (Updates only shows in the installed app or simulate mode). */
const sectionTotal = (total: number) => `of ${String(total).padStart(2, '0')}`;

/** Section head: outlined big numeral, amber art plate, kicker and an Endline h3. */
export function SectionHead({
  id,
  n,
  title,
  total = Object.keys(SECTION_ICON).length,
  children,
}: {
  id: SectionId;
  n: string;
  title: string;
  /** Sections shown in the menu (defaults to all of them). */
  total?: number;
  children?: ReactNode;
}) {
  return (
    <div className="ph-head">
      <span className="big" aria-hidden="true">
        {n}
      </span>
      <div className="art" aria-hidden="true">
        {SECTION_ICON[id]}
      </div>
      <div>
        <KickerLine label={`Section ${n}`} stat={sectionTotal(total)} decorative />
        <Heading as="h3" lines={title} run={160} />
        {children ? <p>{children}</p> : null}
      </div>
    </div>
  );
}

/** Small boxed group with a diamond-bullet title. */
export function Box({
  title,
  aside,
  span = false,
  children,
  labelledBy,
}: {
  title?: ReactNode;
  aside?: ReactNode;
  span?: boolean;
  children: ReactNode;
  labelledBy?: string;
}) {
  return (
    <div
      className={`box${span ? ' span' : ''}`}
      role={labelledBy ? 'group' : undefined}
      aria-labelledby={labelledBy}
    >
      {title ? (
        <h4 id={labelledBy}>
          {title}
          {aside ? <span>{aside}</span> : null}
        </h4>
      ) : null}
      {children}
    </div>
  );
}

/** Fictional sample scorebug behind the curtain (never a live score). */
const SAMPLE = {
  away: { abbr: 'CWT', color: 'var(--sample-a)' },
  home: { abbr: 'IWS', color: 'var(--sample-h)' },
};

/**
 * Spoiler-free switch: pressing it drops a striped curtain over a sample scorebug and stamps
 * the NO SPOILERS blackout band (Endline) across it.
 */
export function RevealSwitch({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      className="reveal"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
    >
      <span className="sr-only">Spoiler-free (beta)</span>
      <span className="rv-bug" aria-hidden="true">
        <TeamLogo team={SAMPLE.away} size={62} />
        <b>17</b>
        <i>Q4 6:52</i>
        <b>20</b>
        <TeamLogo team={SAMPLE.home} size={62} />
      </span>
      <span className="curtain" aria-hidden="true" />
      <span className="stamp" aria-hidden="true">
        <KickerLine label="Scores blacked out" stat="director still live" />
        <span className={`eh${checked ? ' on' : ''}`} style={{ ['--run' as string]: '260px' }}>
          <span className="ln">
            <span className="t">NO SPOILERS</span>
          </span>
        </span>
      </span>
      <span className={`state${checked ? ' amber' : ''}`} aria-hidden="true">
        Spoiler-free
      </span>
    </button>
  );
}
