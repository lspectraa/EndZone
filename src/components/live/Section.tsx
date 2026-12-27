import type { ReactNode } from 'react';
import type { CardTone } from '../../lib/cards';

/** A collapsible Live section. The body uses `hidden`, which the screenshot audit allows. */
export function Section({
  id,
  headingId,
  title,
  tone,
  note,
  actions,
  collapsed,
  onToggle,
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
  children: ReactNode;
}) {
  const bodyId = `${id}-body`;
  return (
    <section id={id} className="live-sec" data-card-tone={tone} aria-labelledby={headingId}>
      <div className="live-sec-h">
        <div className="live-sec-t">
          <h2 id={headingId}>{title}</h2>
          {note ? <small>{note}</small> : null}
        </div>
        {actions}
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
      <div id={bodyId} hidden={collapsed}>
        {children}
      </div>
    </section>
  );
}
