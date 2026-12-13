import { useEffect, useState } from 'react';
import { feedAtAddress } from '../../lib/newsFormat';
import { useFeedStatuses } from '../../lib/useNews';
import type { Bridge } from '../../bridge';
import type { NewsFeedPref, Settings } from '../../types';
import { Heading } from '../Heading';
import { AddFeed } from './AddFeed';
import { FeedRow } from './FeedRow';

interface Props {
  bridge: Bridge;
  settings: Settings;
  now: number;
  /** The snapshot news revision; status rows refetch when it moves. */
  newsRev?: number;
  onChange: (s: Settings) => void;
  onBack: () => void;
  focusId?: string | null;
}

/** Manage feeds: order, switches, and adding an address. */
export function FeedsPage({ bridge, settings, now, newsRev = 0, onChange, onBack, focusId }: Props) {
  const [notice, setNotice] = useState('');
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const feeds = settings.newsFeeds;
  const statuses = useFeedStatuses(bridge, feeds, newsRev);

  useEffect(() => {
    if (!focusId) return;
    document.getElementById(`feed-row-${focusId}`)?.focus();
  }, [focusId, feeds]);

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

  const moveTo = (index: number, next: number) => {
    if (next === index || next < 0 || next >= feeds.length) return;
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
      <header className="feeds-h">
        <p className="feeds-crumb">
          <button type="button" className="news-attn" onClick={onBack}>
            News
          </button>{' '}
          / <b>Manage feeds</b>
        </p>
        <Heading
          as="h1"
          id="feeds-title"
          lines={['Feeds']}
          label="Manage feeds"
          tone="amber"
          kicker={{ label: 'News · Feeds', stat: `${on} on`, decorative: true }}
        />
      </header>
      {failing && (
        <p role="status" className="feeds-band">
          <span className="feeds-dia" aria-hidden="true" />
          <span>
            <b>{failing.label} isn't working.</b> {failing.reason ?? `${failing.host} didn't answer`}.
          </span>
          <button
            type="button"
            className="news-attn"
            onClick={() => document.getElementById(`feed-row-${failing.id}`)?.focus()}
          >
            Fix it
          </button>
        </p>
      )}
      <AddFeed
        now={now}
        check={(url) => bridge.checkFeed(url)}
        onCancel={() => undefined}
        onSave={(feed) => add(feed)}
        existing={(url) => feedAtAddress(feeds, url)}
      />
      <div className="feeds-h2">
        <h2>Your feeds</h2>
        <small>
          {feeds.length} · top is preferred when two feeds carry the same story · drag or Alt+↑/↓ to reorder
        </small>
        <button type="button" className="fbtn sm" onClick={() => void bridge.refreshNews()}>
          Check all
        </button>
      </div>
      <ul className="feed-list" role="list">
        {feeds.map((feed, index) => (
          <FeedRow
            key={feed.id || feed.url}
            feed={feed}
            status={statuses.find((row) => row.id === feed.id)}
            now={now}
            index={index}
            total={feeds.length}
            onToggle={(enabled) => save(feeds.map((row) => (row.id === feed.id ? { ...row, enabled } : row)))}
            onMove={(dir) => moveTo(index, index + dir)}
            onEdit={(patch) =>
              void save(feeds.map((row) => (row.id === feed.id ? { ...row, ...patch } : row)))
            }
            onDragStart={() => setDragFrom(index)}
            onDrop={() => {
              if (dragFrom != null) moveTo(dragFrom, index);
              setDragFrom(null);
            }}
            onRemove={() => {
              if (feed.builtin) return Promise.resolve();
              return save(feeds.filter((row) => row.id !== feed.id));
            }}
            onCheck={() => void bridge.refreshNews(feed.id)}
          />
        ))}
      </ul>
      <section className="feeds-where" aria-label="Where stories show">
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
      <p className="feeds-note">
        Only add feeds you're allowed to use. EndZone shows the headline, the publisher's own teaser and
        picture, and links out. It never shows article text.
      </p>
    </main>
  );
}
