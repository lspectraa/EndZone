import type { Bridge } from '../bridge';
import { NewsSummary } from '../components/news/NewsSummary';
import { feedStatusShort } from '../lib/newsFormat';
import { useFeedStatuses } from '../lib/useNews';
import type { GameView, NewsFeedPref } from '../types';
import { Sheet } from './parts';

/** Bottom sheet for one headline. Back and the close control both dismiss it. */
export function NewsSheet({
  id,
  bridge,
  games,
  now,
  onClose,
  onWatch,
  openNews,
}: {
  id: string;
  bridge: Bridge;
  /** The board, for a game that has not reached its start. */
  games?: readonly GameView[];
  now?: number;
  onClose: () => void;
  onWatch: (gameId: string) => void;
  openNews: (id: string) => void;
}) {
  return (
    <Sheet id="m-news-sheet" title="Story" kicker="News" onClose={onClose} className="m-nsheet">
      <NewsSummary
        embedded
        id={id}
        bridge={bridge}
        games={games}
        now={now}
        onClose={onClose}
        onWatch={onWatch}
        openNews={openNews}
      />
    </Sheet>
  );
}

/** The desktop's YOUR FEEDS aside as a sheet: each feed's status dot and line, and Manage feeds. */
export function FeedStatusSheet({
  bridge,
  feeds,
  now,
  newsRev = 0,
  onClose,
  onManage,
}: {
  bridge: Bridge;
  feeds: NewsFeedPref[];
  now: number;
  newsRev?: number;
  onClose: () => void;
  onManage: () => void;
}) {
  const statuses = useFeedStatuses(bridge, feeds, newsRev);
  return (
    <Sheet id="m-feedstat" title="Your feeds" kicker="News" onClose={onClose}>
      <ul className="m-feedstat" role="list">
        {statuses.map((feed) => (
          <li key={feed.id} className={`nf-aside-${feed.state}`}>
            <span className={`nf-dot nf-dot-${feed.state}`} aria-hidden="true" />
            <span className="nf-fn">
              <b>{feed.label}</b>
              <small>{feedStatusShort(feed, now)}</small>
            </span>
          </li>
        ))}
      </ul>
      <p className="m-sub">Stories open as a summary first. "Open article" goes to your browser.</p>
      <button type="button" className="m-btn sm m-feedstat-go" onClick={onManage}>
        Manage feeds
      </button>
    </Sheet>
  );
}
