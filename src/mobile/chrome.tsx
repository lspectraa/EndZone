import { useEffect, useRef, type ReactNode } from 'react';
import { Backdrop } from '../components/Backdrop';
import type { BackdropScene } from '../lib/backdrop';
import { useGlide } from '../lib/useGlide';
import { useRowScroll } from '../lib/useRowScroll';
import { Glider } from '../components/Glider';
import { Icon } from './parts';

/**
 * The phone's own chrome around a page (ez-033): the top bar, one rail of chips under it, and the
 * docked "on screen" bar over the bottom tabs. The dock stays opaque. The top bar is frosted with
 * the cards (ez-041), so the background and a card that scrolls under it show through blurred.
 */

/** The dynamic background behind a page that keeps one picture (`steadyScene`). Live has its own. */
export function PageBackdrop({ scene, still }: { scene: BackdropScene; still?: boolean }) {
  const at = useRef<HTMLDivElement>(null);
  return (
    <div ref={at} className="m-steady">
      <Backdrop page={at} top={scene} still={still} />
    </div>
  );
}

/** Sticks to the top of the page: a top bar, and at most one rail. */
export function PageChrome({ children }: { children: ReactNode }) {
  return <div className="m-chrome">{children}</div>;
}

/** The wordmark, then the page's own buttons. */
export function TopBar({ children }: { children?: ReactNode }) {
  return (
    <div className="m-tab">
      <span className="m-wm" role="img" aria-label="EndZone">
        <Icon name="goal" />
        End<i>Zone</i>
      </span>
      <span className="m-sp" />
      {children}
    </div>
  );
}

/** "13 live", with the red mark. */
export function LivePill({ count }: { count: number }) {
  return (
    <span className="m-chipn">
      <span className="m-dot" aria-hidden="true" /> {count} live
    </span>
  );
}

export function SettingsButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="m-ib sq" aria-label="Settings" onClick={onClick}>
      <Icon name="gear" />
    </button>
  );
}

/** Filters beside Settings, on a page whose rail is already full. Amber while one is on. */
export function FiltersButton({ on, onClick }: { on: number; onClick: () => void }) {
  return (
    <button
      type="button"
      className={`m-ib sq${on > 0 ? ' on' : ''}`}
      data-keep="1"
      aria-label={on > 0 ? `Filters, ${on} on` : 'Filters'}
      aria-haspopup="dialog"
      onClick={onClick}
    >
      <Icon name="sliders" />
    </button>
  );
}

/** How much of the next chip stays in view beside the pressed one (px). */
const CHIP_PEEK = 48;

/** One row of slanted chips that scrolls sideways. A page has one at the most. */
export function ChipRail({
  label,
  current,
  children,
}: {
  label: string;
  /** The page the pressed chip stands for. That chip is brought in whole, with some of its neighbour. */
  current?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useRowScroll(ref);
  // A browser leaves a chip that is partly in view where it is.
  useEffect(() => {
    const row = ref.current;
    const chip = current == null ? null : row?.querySelector('[aria-pressed="true"]');
    if (!chip || !row) return;
    const at = chip.getBoundingClientRect();
    const view = row.getBoundingClientRect();
    if (at.right + CHIP_PEEK > view.right) row.scrollLeft += at.right + CHIP_PEEK - view.right;
    else if (at.left - CHIP_PEEK < view.left) row.scrollLeft -= view.left - at.left + CHIP_PEEK;
  }, [current]);
  return (
    <section className="m-chiprail" aria-label={label} ref={ref}>
      {children}
    </section>
  );
}

/** Chips of which one is picked, over a shared glider (ez-067). `on` is what is picked. */
export function ChipGroup({
  label,
  on,
  tone = 'amber',
  children,
}: {
  label: string;
  on: string;
  tone?: 'paper' | 'amber';
  children: ReactNode;
}) {
  const ref = useGlide<HTMLSpanElement>(on);
  return (
    <span role="group" aria-label={label} className={tone} ref={ref}>
      <Glider />
      {children}
    </span>
  );
}

/** A chip on the rail. `tone`: the colour of the picked one, amber or paper. */
export function RailChip({
  on,
  tone = 'paper',
  name,
  menu = false,
  onClick,
  children,
}: {
  /** Pressed or not. Omitted for a chip that is a plain button (Back, Filters). */
  on?: boolean;
  tone?: 'paper' | 'amber';
  /** The accessible name, when the words on the chip are not enough. */
  name?: string;
  /** Opens a sheet. */
  menu?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`m-fchip ${tone}`}
      aria-pressed={on}
      aria-label={name}
      aria-haspopup={menu ? 'dialog' : undefined}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** A filter that is on. The tap takes it off. */
export function RemoveChip({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <RailChip tone="amber" name={`Remove filter ${label}`} onClick={onClick}>
      {label} <Icon name="close" />
    </RailChip>
  );
}

/** One question and its answers in a Filters sheet. */
export function Choices<T extends string>({
  label,
  options,
  value,
  onPick,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onPick: (id: T) => void;
}) {
  return (
    <section className="m-fset">
      <h3 aria-hidden="true">{label}</h3>
      <div className="m-fset-c" role="group" aria-label={label}>
        {options.map((o) => (
          <RailChip key={o.id} tone="amber" on={o.id === value} onClick={() => onPick(o.id)}>
            {o.label}
          </RailChip>
        ))}
      </div>
    </section>
  );
}

/**
 * The docked bar at the end of a page. It is in the page's own flow and sticks to its bottom, so the
 * last row can always scroll clear of it.
 */
export function PageDock({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="m-pagedock" role={label ? 'region' : undefined} aria-label={label}>
      {children}
    </div>
  );
}

/** "4 on screen · MVU–GBU PGM · Open MV ›": the whole bar opens the multiview. */
export function OnScreenBar({
  count,
  program,
  onOpen,
}: {
  count: number;
  /** The program tile's game or stream. */
  program: string | null;
  onOpen: () => void;
}) {
  return (
    <PageDock>
      <button type="button" className="m-mvbar" onClick={onOpen}>
        <span className="m-mvbar-t">
          <b>{count}</b>
          <span>
            on screen
            {program ? ` · ${program} PGM` : ''}
          </span>
        </span>
        <span className="m-mvbar-o">
          Open MV<span aria-hidden="true"> ›</span>
        </span>
      </button>
    </PageDock>
  );
}

/** A section's title row: its nameplate, a note beside it, and one link at the right. */
export function SectionHead({
  id,
  title,
  note,
  count,
  action,
  actionButton,
}: {
  id?: string;
  title: string;
  note?: ReactNode;
  /** "4 games", at the right. */
  count?: ReactNode;
  /** `open`: it shows and hides `controls` instead of going somewhere. */
  action?: {
    label: string;
    name?: string;
    open?: boolean;
    controls?: string;
    onClick: () => void;
  } | null;
  /** Recommended today uses a real button; other sections keep the small link. */
  actionButton?: boolean;
}) {
  return (
    <div className="m-shead">
      <h2 id={id}>
        <span className="m-shead-t">{title}</span>
        {note ? <small> {note}</small> : null}
      </h2>
      {count ? <span className="m-shead-n">{count}</span> : null}
      {action ? (
        <button
          type="button"
          className={actionButton ? 'm-btn xs ghost' : 'm-shead-a'}
          aria-label={action.name}
          aria-expanded={action.open}
          aria-controls={action.open ? action.controls : undefined}
          onClick={action.onClick}
        >
          {action.label}
          {action.open != null ? (
            <span aria-hidden="true"> {action.open ? '▴' : '▾'}</span>
          ) : actionButton ? null : (
            <span aria-hidden="true"> ›</span>
          )}
        </button>
      ) : null}
    </div>
  );
}
