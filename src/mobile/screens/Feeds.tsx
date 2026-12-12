import { useState } from 'react';
import type { Bridge } from '../../bridge';
import { AddFeed } from '../../components/news/AddFeed';
import { FeedRow } from '../../components/news/FeedRow';
import { feedAtAddress } from '../../lib/newsFormat';
import { useFeedStatuses } from '../../lib/useNews';
import type { NewsFeedPref, Settings } from '../../types';
import { PageHead } from '../parts';

/**
 * Manage feeds on the phone. Reorder, Rename and Sport and team are in each row's menu (no drag
 * handle: the PF1 frame has none, and touch drag is unreliable in the webview). Add stays at the
 * bottom.
 */
export function Feeds({
  bridge,
  settings,
  now,
  newsRev = 0,
  onChange,
  onBack,
}: {
  bridge: Bridge;
  settings: Settings;
  now: number;
  newsRev?: number;
  onChange: (s: Settings) => void;
  onBack: () => void;
}) {
  const [notice, setNotice] = useState('');
  const feeds = settings.newsFeeds;
  const statuses = useFeedStatuses(bridge, feeds, newsRev);

  const save = async (newsFeeds: NewsFeedPref[]) => {
    onChange(await bridge.saveSettings({ newsFeeds }));
  };

  // A feed already in the list (same address) is not added twice. Add feed says so first; this
  // catches a save that races a settings change.
  const add = (feed: NewsFeedPref) => {
    const twin = feedAtAddress(feeds, feed.url);
    if (twin) {
      setNotice(`${twin.label} is already in your feeds`);
      return;
    }
    void save([...feeds, feed]);
  };

  const move = (index: number, dir: -1 | 1) => {
    const next = index + dir;
    if (next < 0 || next >= feeds.length) return;
    const copy = feeds.slice();
    const row = copy[index];
    if (!row) return;
    copy.splice(index, 1);
    copy.splice(next, 0, row);
    setNotice(`Moved to ${next + 1} of ${copy.length}`);
    void save(copy);
  };

  return (
    <div className="m-page-in m-feeds">
      <p className="sr-only" aria-live="polite">
        {notice}
      </p>
      <PageHead kicker="News" title="Feeds" id="m-feeds-t" />
      <button type="button" className="m-btn xs" onClick={onBack}>
        News
      </button>
      <ul className="m-feedlist" role="list">
        {feeds.map((feed, index) => (
          <FeedRow
            key={feed.id || feed.url}
            feed={feed}
            status={statuses.find((row) => row.id === feed.id)}
            now={now}
            index={index}
            total={feeds.length}
            onToggle={(enabled) => save(feeds.map((row) => (row.id === feed.id ? { ...row, enabled } : row)))}
            onMove={(dir) => move(index, dir)}
            onEdit={(patch) =>
              void save(feeds.map((row) => (row.id === feed.id ? { ...row, ...patch } : row)))
            }
            onRemove={() => {
              if (feed.builtin) return Promise.resolve();
              return save(feeds.filter((row) => row.id !== feed.id));
            }}
            onCheck={() => void bridge.refreshNews(feed.id)}
          />
        ))}
      </ul>
      <div className="m-feedadd">
        <AddFeed
          now={now}
          teamUnderMore
          check={(url) => bridge.checkFeed(url)}
          onCancel={() => undefined}
          onSave={(feed) => add(feed)}
          existing={(url) => feedAtAddress(feeds, url)}
        />
      </div>
      <p className="m-sub">Only add feeds you're allowed to use. EndZone shows the headline and links out.</p>
    </div>
  );
}
