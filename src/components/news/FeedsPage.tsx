import { useEffect, useState } from 'react';
import type { Bridge } from '../../bridge';
import type { FeedStatusView, NewsFeedPref, Settings } from '../../types';
import { AddFeed } from './AddFeed';
import { FeedRow } from './FeedRow';

interface Props {
  bridge: Bridge;
  settings: Settings;
  now: number;
  onChange: (s: Settings) => void;
  onBack: () => void;
  focusId?: string | null;
}

/** Manage feeds: order, switches, and adding an address. */
export function FeedsPage({ bridge, settings, now, onChange, onBack, focusId }: Props) {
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

  useEffect(() => {
    if (!focusId) return;
    document.getElementById(`feed-row-${focusId}`)?.focus();
  }, [focusId, feeds]);

  const save = async (newsFeeds: NewsFeedPref[]) => {
    onChange(await bridge.saveSettings({ newsFeeds }));
  };

  const move = (index: number, dir: -1 | 1) => {
    const next = index + dir;
    if (next < 0 || next >= feeds.length) return;
    const copy = feeds.slice();
    const [row] = copy.splice(index, 1);
    if (!row) return;
    copy.splice(next, 0, row);
    setNotice(`Moved to ${next + 1} of ${copy.length}`);
    void save(copy);
    queueMicrotask(() => document.getElementById(`feed-row-${row.id}`)?.focus());
  };

  const failing = statuses.find((row) => row.state === 'failing');
  const on = feeds.filter((feed) => feed.enabled).length;

  return (
    <main className="feeds-page" aria-labelledby="feeds-title">
      <p className="sr-only" aria-live="polite">
        {notice}
      </p>
      <header>
        <p>
          <button type="button" onClick={onBack}>
            News
          </button>{' '}
          / Manage feeds
        </p>
        <h1 id="feeds-title">Manage feeds</h1>
        <p>
          {on} on
        </p>
      </header>
      {failing && (
        <p role="status">
          {failing.label} isn't working: {failing.reason ?? `${failing.host} didn't answer`}.{' '}
          <button
            type="button"
            onClick={() => document.getElementById(`feed-row-${failing.id}`)?.focus()}
          >
            Fix it
          </button>
        </p>
      )}
      <ul className="feed-list" role="list">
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
      <button type="button" onClick={() => void bridge.refreshNews()}>
        Check all
      </button>
      <AddFeed
        now={now}
        check={(url) => bridge.checkFeed(url)}
        onCancel={() => undefined}
        onSave={(feed) => void save([...feeds, feed])}
      />
      <section aria-label="Where stories show">
        <h2>Where stories show</h2>
        <button
          type="button"
          role="switch"
          aria-checked={settings.newsOnLive}
          onClick={() => void bridge.saveSettings({ newsOnLive: !settings.newsOnLive }).then(onChange)}
        >
          Headlines on Live
        </button>
        <p>A section on Live, and the Live page when nothing is in play.</p>
        <button
          type="button"
          role="switch"
          aria-checked={settings.newsFillTiles}
          onClick={() => void bridge.saveSettings({ newsFillTiles: !settings.newsFillTiles }).then(onChange)}
        >
          Fill spare multiview tiles
        </button>
      </section>
      <p>
        Only add feeds you're allowed to use. EndZone shows the headline, the publisher's own teaser and picture,
        and links out. It never shows article text.
      </p>
    </main>
  );
}
