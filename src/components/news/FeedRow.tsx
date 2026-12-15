import { useId, useState } from 'react';
import { FEED_SPORT_CHOICES } from '../../lib/feedSports';
import { sportLabel } from '../../lib/format';
import { feedStatusLine } from '../../lib/newsFormat';
import { isPadEvent } from '../../lib/input/focusNav';
import type { FeedStatusView, NewsFeedPref } from '../../types';

interface Props {
  feed: NewsFeedPref;
  status?: FeedStatusView;
  /** Snapshot clock for "checked 4 min ago". */
  now: number;
  index: number;
  total: number;
  onToggle: (on: boolean) => void | Promise<void>;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void | Promise<void>;
  onCheck: () => void;
  /** A user feed's new name, sport or team. Built-ins keep the reviewed table's values. */
  onEdit?: (patch: Partial<Pick<NewsFeedPref, 'label' | 'sport' | 'team'>>) => void;
  /** Pointer reordering: the row's handle was picked up, or something was dropped on the row. */
  onDragStart?: () => void;
  onDrop?: () => void;
}

/**
 * One feed in preference order. Built-ins can be turned off. User feeds can also be renamed,
 * tagged with a sport and team, and removed. Rows reorder by the drag handle, Alt+↑/↓ on the
 * row, ↑/↓ on the handle, or Move up / Move down in the ⋯ menu.
 */
export function FeedRow({
  feed,
  status,
  now,
  index,
  total,
  onToggle,
  onMove,
  onCheck,
  onRemove,
  onEdit,
  onDragStart,
  onDrop,
}: Props) {
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState<'name' | 'tag' | null>(null);
  const [name, setName] = useState(feed.label);
  const [sport, setSport] = useState<string | null>(feed.sport ?? null);
  const [team, setTeam] = useState(feed.team ?? '');
  const sportCaption = useId();
  const editable = !feed.builtin && onEdit != null;
  const startEdit = (what: 'name' | 'tag') => {
    setName(feed.label);
    setSport(feed.sport ?? null);
    setTeam(feed.team ?? '');
    setEditing(what);
    setMenu(false);
  };
  const saveEdit = () => {
    if (editing === 'name') {
      const label = name.trim();
      if (label) onEdit?.({ label: label.slice(0, 40) });
    } else if (editing === 'tag') {
      onEdit?.({ sport: sport ?? undefined, team: team.trim() || undefined });
    }
    setEditing(null);
  };
  const state = feed.enabled ? (status?.state ?? 'new') : 'paused';
  const kind = feed.builtin ? 'Built in' : 'Added by you';
  const line = !feed.enabled
    ? 'Paused · turned off'
    : status
      ? feedStatusLine(status, now)
      : 'Not checked yet';
  const host = status?.host ?? '';
  return (
    <li
      id={`feed-row-${feed.id}`}
      className={`feed-row feed-${state}`}
      tabIndex={0}
      aria-label={`${feed.label}, ${index + 1} of ${total}`}
      onKeyDown={(e) => {
        if (!e.altKey) return;
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          onMove(-1);
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          onMove(1);
        }
      }}
      onDragOver={(e) => {
        if (onDrop) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!onDrop) return;
        e.preventDefault();
        onDrop();
      }}
    >
      {onDragStart && (
        <button
          type="button"
          className="feed-grip"
          draggable
          aria-label={`Reorder ${feed.label}: drag, or press up or down`}
          title="Drag to reorder"
          onDragStart={(e) => {
            e.dataTransfer?.setData('text/plain', feed.id);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
            onDragStart();
          }}
          onKeyDown={(e) => {
            if (e.altKey) return; // the row's Alt+↑/↓ handles it
            // A controller's D-pad moves on; its "…" menu has Move up / Move down.
            if (isPadEvent(e.nativeEvent)) return;
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              onMove(e.key === 'ArrowUp' ? -1 : 1);
            }
          }}
        >
          <span aria-hidden="true">⠿</span>
        </button>
      )}
      <span className="feed-rank" aria-hidden="true">
        {index + 1}
      </span>
      <span className="feed-name">
        <span className="feed-kind">
          {kind}
          {status?.sport
            ? ` · ${sportLabel(status.sport)}`
            : feed.sport
              ? ` · ${feed.sport.replaceAll('_', ' ')}`
              : ''}
          {feed.team ? ` · ${feed.team}` : ''}
        </span>
        <strong>{feed.label}</strong>
        {host && (
          <span className="feed-host">
            {host}
            {status && status.items > 0 ? (status.hasImages ? ' · has pictures' : ' · text only') : ''}
          </span>
        )}
      </span>
      <span className="feed-st">
        <span className={`nf-dot nf-dot-${state}`} aria-hidden="true" />
        {line}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={feed.enabled}
        aria-label={`${feed.enabled ? 'On' : 'Off'}: ${feed.label}`}
        className="feed-switch"
        onClick={() => onToggle(!feed.enabled)}
      >
        {feed.enabled ? 'On' : 'Off'}
      </button>
      <button
        type="button"
        className="feed-more"
        aria-expanded={menu}
        aria-label={`Actions for ${feed.label}`}
        onClick={() => setMenu((on) => !on)}
      >
        …
      </button>
      {menu && (
        <div role="menu" className="feed-menu">
          <button type="button" role="menuitem" onClick={onCheck}>
            Check now
          </button>
          {editable && (
            <button type="button" role="menuitem" onClick={() => startEdit('name')}>
              Rename
            </button>
          )}
          {editable && (
            <button type="button" role="menuitem" onClick={() => startEdit('tag')}>
              Sport and team
            </button>
          )}
          <button type="button" role="menuitem" onClick={() => onMove(-1)}>
            Move up
          </button>
          <button type="button" role="menuitem" onClick={() => onMove(1)}>
            Move down
          </button>
          {!feed.builtin && (
            <button type="button" role="menuitem" onClick={() => onRemove()}>
              Remove
            </button>
          )}
        </div>
      )}
      {editing && (
        <form
          className="feed-edit"
          aria-label={editing === 'name' ? `Rename ${feed.label}` : `Sport and team for ${feed.label}`}
          onSubmit={(e) => {
            e.preventDefault();
            saveEdit();
          }}
          onKeyDown={(e) => {
            e.stopPropagation(); // Alt+↑/↓ inside the form is not a reorder
            if (e.key === 'Escape') {
              // Handled here: back (Esc / B) must not also leave the page.
              e.preventDefault();
              setEditing(null);
            }
          }}
        >
          {editing === 'name' ? (
            <label>
              Name
              <input
                className="inp"
                aria-label="Feed name"
                maxLength={40}
                value={name}
                autoFocus
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          ) : (
            <>
              <div className="feed-edit-sport">
                <span id={sportCaption}>Sport</span>
                <div role="radiogroup" aria-labelledby={sportCaption} className="feed-edit-sports">
                  {FEED_SPORT_CHOICES.map((choice) => (
                    <button
                      key={choice.id}
                      type="button"
                      role="radio"
                      aria-checked={sport === choice.sport}
                      onClick={() => setSport(choice.sport)}
                    >
                      {choice.label}
                    </button>
                  ))}
                </div>
              </div>
              <label>
                Team
                <input
                  className="inp"
                  aria-label="Team"
                  maxLength={64}
                  value={team}
                  onChange={(e) => setTeam(e.target.value)}
                />
              </label>
            </>
          )}
          <button type="submit" className="fbtn sm pri">
            Save
          </button>
          <button type="button" className="fbtn sm" onClick={() => setEditing(null)}>
            Cancel
          </button>
        </form>
      )}
    </li>
  );
}
