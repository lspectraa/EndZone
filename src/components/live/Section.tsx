import type { ReactNode } from 'react';

/** A collapsible Live section. The body uses `hidden`, which the screenshot audit allows. */
export function Section({
  id,
  headingId,
  title,
  note,
  actions,
  collapsed,
  onToggle,
  children,
}: {
  id: string;
  headingId: string;
  title: string;
  note?: ReactNode;
  actions?: ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const bodyId = `${id}-body`;
  return (
    <section id={id} className="live-sec" aria-labelledby={headingId}>
      <div className="live-sec-h">
        <h2 id={headingId}>{title}</h2>
        {note ? <small>{note}</small> : null}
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
