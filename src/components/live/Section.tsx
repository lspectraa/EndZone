import type { ReactNode } from 'react';
import type { CardTone } from '../../lib/cards';
import { enterAt } from '../../lib/enterAt';

/**
 * A collapsible Live section: a tray with its nameplate at the top left (ez-067). The nameplate is the
 * collapse button's, which lies over it, so the header holds only words and the section's own action.
 * The body uses `hidden`, which the screenshot audit allows.
 */
export function Section({
  id,
  headingId,
  title,
  tone,
  note,
  actions,
  collapsed,
  onToggle,
  index,
  children,
}: {
  id: string;
  headingId: string;
  title: string;
  /** Amber for a pinned section. Without one it is slate. */
  tone?: CardTone;
  note?: ReactNode;
  actions?: ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  /** Its turn in the page's entrance: each section starts 35 ms after the one before. */
  index?: number;
  children: ReactNode;
}) {
  const bodyId = `${id}-body`;
  return (
    <section
      id={id}
      className="live-sec"
      data-card-tone={tone}
      aria-labelledby={headingId}
      style={enterAt(index)}
    >
      <div className="live-sec-h">
        <div className="live-sec-t">
          <h2 id={headingId}>{title}</h2>
          <button
            type="button"
            className="live-sec-x"
            aria-expanded={!collapsed}
            aria-controls={bodyId}
            aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${title}`}
            onClick={onToggle}
          >
            <span aria-hidden="true">{collapsed ? '▸' : '▾'}</span>
          </button>
        </div>
        {note ? <small>{note}</small> : null}
        {actions ? <div className="live-sec-a">{actions}</div> : null}
      </div>
      <div id={bodyId} hidden={collapsed}>
        {children}
      </div>
    </section>
  );
}
