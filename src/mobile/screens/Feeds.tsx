import { useEffect, useState } from 'react';
import type { Bridge } from '../../bridge';
import { AddFeed } from '../../components/news/AddFeed';
import { FeedRow } from '../../components/news/FeedRow';
import type { FeedStatusView, NewsFeedPref, Settings } from '../../types';
import { PageHead } from '../parts';

/** Manage feeds on the phone. Reorder is in each row's menu. Add stays at the bottom. */
export function Feeds({
  bridge,
  settings,
  now,
  onChange,
  onBack,
}: {
  bridge: Bridge;
  settings: Settings;
  now: number;
  onChange: (s: Settings) => void;
  onBack: () => void;
}) {
  const [statuses, setStatuses] = useState<FeedStatusView[]>([]);
  const [notice, setNotice] = useState('');
  const feeds = settings.newsFeeds;

  useEffect(() => {
    let live = true;
    void bridge.getFeeds().then((rows) => {
      if (live) setStatuses(rows);
    });
    return () => {
      live = false;
    };
  }, [bridge, feeds]);

  const save = async (newsFeeds: NewsFeedPref[]) => {
    onChange(await bridge.saveSettings({ newsFeeds }));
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
      <PageHead
        kicker="News"
        title="Feeds"
        id="m-feeds-t"
      />
      <button type="button" className="m-btn xs" onClick={onBack}>
        News
      </button>
      <ul className="m-feedlist" role="list">
        {feeds.map((feed, index) => (
          <FeedRow
            key={feed.id || feed.url}
            feed={feed}
            status={statuses.find((row) => row.id === feed.id)}
            index={index}
            total={feeds.length}
            onToggle={(enabled) => save(feeds.map((row) => (row.id === feed.id ? { ...row, enabled } : row)))}
            onMove={(dir) => move(index, dir)}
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
          onSave={(feed) => void save([...feeds, feed])}
        />
      </div>
      <p className="m-sub">Only add feeds you're allowed to use. EndZone shows the headline and links out.</p>
    </div>
  );
}
