import { useRef, useState } from 'react';
import type { Bridge } from '../../bridge';
import { AddFeed } from '../../components/news/AddFeed';
import { FeedRow } from '../../components/news/FeedRow';
import { feedAtAddress } from '../../lib/newsFormat';
import { useFeedStatuses } from '../../lib/useNews';
import type { NewsFeedPref, Settings } from '../../types';
import { METERED_SUB } from '../lib/view';
import { reveal } from '../lib/reveal';
import { PageChrome, SettingsButton, TopBar } from '../chrome';
import type { NewsList } from '../lib/news';
import { Switch } from '../parts';
import { NewsRail } from './NewsRail';

/**
 * Manage feeds on the phone, the last chip of News's rail (ez-033). Reorder, Rename and Sport and team are in each row's menu (no drag
 * handle: the PF1 frame has none, and touch drag is unreliable in the webview). Add stays at the
 * bottom. As on the desktop: the failing-feed band with Fix it, Check all, and Where stories show
 * (with the phone-only Pictures on mobile data).
 */
export function Feeds({
  bridge,
  settings,
  now,
  newsRev = 0,
  clips = false,
  onChange,
  onBack,
  onSettings,
  onMessage,
}: {
  bridge: Bridge;
  settings: Settings;
  now: number;
  newsRev?: number;
  /** News has a clips list. */
  clips?: boolean;
  onChange: (s: Settings) => void;
  /** Back to News, on this list. */
  onBack: (list: NewsList) => void;
  onSettings?: () => void;
  /** Shows a message on screen (the app's message lane, which is also read out). */
  onMessage?: (text: string) => void;
}) {
  const [notice, setNotice] = useState('');
  const feeds = settings.newsFeeds;
  const statuses = useFeedStatuses(bridge, feeds, newsRev);
  const say = onMessage ?? setNotice;
  const refused = (e: unknown) => say(e instanceof Error ? e.message : String(e));

  // One change at a time, each made to the list as the last save left it: a second quick press
  // used to start from the list still on screen, and took the first one back.
  const saved = useRef(feeds);
  saved.current = feeds;
  const queue = useRef(Promise.resolve());
  const save = (edit: (list: NewsFeedPref[]) => NewsFeedPref[] | null) => {
    queue.current = queue.current.then(async () => {
      const newsFeeds = edit(saved.current);
      if (!newsFeeds) return;
      try {
        const next = await bridge.saveSettings({ newsFeeds });
        saved.current = next.newsFeeds;
        onChange(next);
      } catch (e) {
        refused(e);
      }
    });
    return queue.current;
  };

  // A feed already in the list (same address) is not added twice. Add feed says so first; this
  // catches a save that races a settings change.
  const add = (feed: NewsFeedPref) =>
    void save((list) => {
      const twin = feedAtAddress(list, feed.url);
      if (!twin) return [...list, feed];
      say(`${twin.label} is already in your feeds`);
      return null;
    });

  const move = (id: string, dir: -1 | 1) =>
    void save((list) => {
      const from = list.findIndex((row) => row.id === id);
      const to = from + dir;
      const row = list[from];
      if (!row || to < 0 || to >= list.length) return null;
      const copy = list.filter((other) => other !== row);
      copy.splice(to, 0, row);
      setNotice(`Moved to ${to + 1} of ${copy.length}`);
      return copy;
    });

  const change = (id: string, patch: Partial<NewsFeedPref>) =>
    save((list) => list.map((row) => (row.id === id ? { ...row, ...patch } : row)));

  const check = (id?: string) => void (id ? bridge.refreshNews(id) : bridge.refreshNews()).catch(refused);

  const failing = statuses.find((row) => row.state === 'failing');
  const on = feeds.filter((feed) => feed.enabled).length;
  // A refused save leaves the switch where it was and says why (2026-12-12 audit E6).
  const toggle = (patch: Partial<Settings>) => void bridge.saveSettings(patch).then(onChange, refused);

  return (
    <div className="m-page-in m-feeds">
      <p className="sr-only" aria-live="polite">
        {notice}
      </p>
      <PageChrome>
        <TopBar>
          <SettingsButton onClick={() => onSettings?.()} />
        </TopBar>
        <h1 className="m-landtitle" id="m-feeds-t">
          Feeds
        </h1>
        <NewsRail list={null} clips={clips} onList={onBack} />
      </PageChrome>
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
        <button type="button" className="m-btn sm" onClick={() => check()}>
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
            onToggle={(enabled) => change(feed.id, { enabled })}
            onMove={(dir) => move(feed.id, dir)}
            onEdit={(patch) => void change(feed.id, patch)}
            onRemove={() => {
              if (feed.builtin) return Promise.resolve();
              return save((list) => list.filter((row) => row.id !== feed.id));
            }}
            onCheck={() => check(feed.id)}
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
