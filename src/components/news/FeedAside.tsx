import type { FeedStatusView } from '../../types';

interface Props {
  feeds: FeedStatusView[];
  onManage: () => void;
}

/** Your feeds, with a status dot and a way to Manage feeds. */
export function FeedAside({ feeds, onManage }: Props) {
  return (
    <aside className="nf-aside" aria-label="Your feeds">
      <h2>Your feeds</h2>
      <ul role="list">
        {feeds.map((feed) => (
          <li key={feed.id}>
            <span className={`nf-dot nf-dot-${feed.state}`} aria-hidden="true" />
            <span>{feed.label}</span>
            <span className="nf-state">{feed.state}</span>
          </li>
        ))}
      </ul>
      <button type="button" className="fbtn sm" onClick={onManage}>
        Manage feeds
      </button>
    </aside>
  );
}
