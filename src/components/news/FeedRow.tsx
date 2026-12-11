import { useState } from 'react';
import type { FeedStatusView, NewsFeedPref } from '../../types';

interface Props {
  feed: NewsFeedPref;
  status?: FeedStatusView;
  index: number;
  total: number;
  onToggle: (on: boolean) => void | Promise<void>;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void | Promise<void>;
  onCheck: () => void;
}

/** One feed in preference order. Built-ins can be turned off. User feeds can also be removed. */
export function FeedRow({ feed, status, index, total, onToggle, onMove, onCheck, onRemove }: Props) {
  const [menu, setMenu] = useState(false);
  const state = status?.state ?? 'new';
  const kind = feed.builtin ? 'Built in' : 'Added by you';
  return (
    <li
      id={`feed-row-${feed.id}`}
      className="feed-row"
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
      <span className="feed-rank">{index + 1}</span>
      <span className={`nf-dot nf-dot-${state}`} aria-hidden="true" />
      <span className="feed-kind">
        {kind}
        {feed.sport ? ` · ${feed.sport.replaceAll('_', ' ')}` : ''}
        {feed.team ? ` · ${feed.team}` : ''}
      </span>
      <strong>{feed.label}</strong>
      <span className="feed-host">{status?.host ?? ''}</span>
      <button
        type="button"
        role="switch"
        aria-checked={feed.enabled}
        aria-label={`${feed.enabled ? 'On' : 'Off'}: ${feed.label}`}
        onClick={() => onToggle(!feed.enabled)}
      >
        {feed.enabled ? 'On' : 'Off'}
      </button>
      <button type="button" aria-expanded={menu} aria-label={`Actions for ${feed.label}`} onClick={() => setMenu((on) => !on)}>
        …
      </button>
      {menu && (
        <div role="menu">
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
