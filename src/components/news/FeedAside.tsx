import { feedStatusShort } from '../../lib/newsFormat';
import type { FeedStatusView } from '../../types';

interface Props {
  feeds: FeedStatusView[];
  now: number;
  onManage: () => void;
}

/** Your feeds, with a status dot, a short status and a way to Manage feeds. */
export function FeedAside({ feeds, now, onManage }: Props) {
  return (
    <aside className="nf-aside" aria-labelledby="nf-aside-h">
      <header>
        <h2 id="nf-aside-h">Your feeds</h2>
        <button type="button" className="nf-manage" onClick={onManage}>
          Manage feeds
        </button>
      </header>
      <ul role="list">
        {feeds.map((feed) => (
          <li key={feed.id} className={`nf-aside-${feed.state}`}>
            <span className={`nf-dot nf-dot-${feed.state}`} aria-hidden="true" />
            <span className="nf-fn">
              <b>{feed.label}</b>
              <small>{feedStatusShort(feed, now)}</small>
            </span>
          </li>
        ))}
      </ul>
      <p className="nf-aside-n">Stories open as a summary first. "Open article" goes to your browser.</p>
    </aside>
  );
}
