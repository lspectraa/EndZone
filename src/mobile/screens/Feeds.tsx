import { useState } from 'react';
import type { Bridge } from '../../bridge';
import { AddFeed } from '../../components/news/AddFeed';
import { FeedRow } from '../../components/news/FeedRow';
import { feedAtAddress } from '../../lib/newsFormat';
import { useFeedStatuses } from '../../lib/useNews';
import type { NewsFeedPref, Settings } from '../../types';
import { METERED_SUB } from '../lib/view';
import { reveal } from '../lib/reveal';
import { PageHead, Switch } from '../parts';

/**
 * Manage feeds on the phone. Reorder, Rename and Sport and team are in each row's menu (no drag
 * handle: the PF1 frame has none, and touch drag is unreliable in the webview). Add stays at the
 * bottom. As on the desktop: the failing-feed band with Fix it, Check all, and Where stories show
 * (with the phone-only Pictures on mobile data).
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

  const failing = statuses.find((row) => row.state === 'failing');
  const on = feeds.filter((feed) => feed.enabled).length;
  // A refused save leaves the switch where it was and says why (2026-12-12 audit E6).
  const toggle = (patch: Partial<Settings>) =>
    void bridge
      .saveSettings(patch)
      .then(onChange, (e: unknown) => setNotice(e instanceof Error ? e.message : String(e)));

  return (
    <div className="m-page-in m-feeds">
      <p className="sr-only" aria-live="polite">
        {notice}
      </p>
      <PageHead kicker="News" title="Feeds" id="m-feeds-t" />
      <button type="button" className="m-btn sm" onClick={onBack}>
        News
      </button>
      {failing && (
        <p role="status" className="m-feedband">
          <span>
            <b>{failing.label} isn't working.</b> {failing.reason ?? `${failing.host} didn't answer`}.
          </span>
          <button
            type="button"
            className="m-btn sm"
            onClick={() => {
              const row = document.getElementById(`feed-row-${failing.id}`);
              reveal(row, 'center');
              row?.focus({ preventScroll: true });
            }}
          >
            Fix it
          </button>
        </p>
      )}
      <div className="m-feedhead">
        <h2>Your feeds</h2>
        <small>
          {feeds.length} · {on} on
        </small>
        <button type="button" className="m-btn sm" onClick={() => void bridge.refreshNews()}>
          Check all
        </button>
      </div>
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
      <section className="m-feedwhere" aria-labelledby="m-feedwhere-t">
        <h2 id="m-feedwhere-t">Where stories show</h2>
        <Switch
          label="Headlines on Live"
          sub="A section on Live, and the Live page when nothing is in play."
          checked={settings.newsOnLive}
          onChange={(newsOnLive) => toggle({ newsOnLive })}
        />
        <Switch
          label="Fill spare multiview tiles"
          sub="A headline list in a tile no game is using. It never plays sound."
          checked={settings.newsFillTiles}
          onChange={(newsFillTiles) => toggle({ newsFillTiles })}
        />
        <Switch
          label="Pictures on mobile data"
          sub={METERED_SUB}
          checked={settings.newsImagesOnMetered}
          onChange={(newsImagesOnMetered) => toggle({ newsImagesOnMetered })}
        />
      </section>
      <p className="m-sub">Only add feeds you're allowed to use. EndZone shows the headline and links out.</p>
    </div>
  );
}
