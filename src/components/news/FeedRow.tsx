import { useState } from 'react';
import { sportLabel } from '../../lib/format';
import { feedStatusLine } from '../../lib/newsFormat';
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
}

/** One feed in preference order. Built-ins can be turned off. User feeds can also be removed. */
export function FeedRow({ feed, status, now, index, total, onToggle, onMove, onCheck, onRemove }: Props) {
  const [menu, setMenu] = useState(false);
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
    >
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
    </li>
  );
}
