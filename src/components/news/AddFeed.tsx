import { useState } from 'react';
import { validateHttpUrl } from '../../bridge';
import { ageFrom } from '../../lib/newsFormat';
import { SPORT_TAB_LABELS } from '../../lib/liveConfig';
import type { SportTab } from '../../lib/sportTabs';
import type { FeedCheck, NewsFeedPref, NewsItem, Sport } from '../../types';

const SPORT_CHOICES: { id: SportTab | 'any'; label: string; sport: Sport | null }[] = [
  { id: 'any', label: 'Any', sport: null },
  { id: 'cfb', label: SPORT_TAB_LABELS.cfb, sport: 'college_football' },
  { id: 'pfb', label: SPORT_TAB_LABELS.pfb, sport: 'pro_football' },
  { id: 'cbb', label: SPORT_TAB_LABELS.cbb, sport: 'college_basketball' },
  { id: 'pbb', label: SPORT_TAB_LABELS.pbb, sport: 'basketball' },
  { id: 'hockey', label: SPORT_TAB_LABELS.hockey, sport: 'hockey' },
  { id: 'soccer', label: SPORT_TAB_LABELS.soccer, sport: 'soccer' },
  { id: 'baseball', label: SPORT_TAB_LABELS.baseball, sport: 'baseball' },
];

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function reasonFor(kind: string, host: string): string | null {
  switch (kind) {
    case 'rss':
    case 'atom':
      return null;
    case 'html':
      return 'That link opens a web page, not a feed.';
    case 'json':
      return 'That link returns data, not a news feed.';
    case 'empty':
      return 'That feed answered but has no stories.';
    case 'unreachable':
      return `${host} didn't answer.`;
    case 'refused':
      return "That feed uses features EndZone doesn't read.";
    case 'too_big':
      return 'That feed is too big (over 2 MB).';
    case 'http_error':
      return `${host} answered with an error. Check the address, or try again later.`;
    default:
      return "That feed uses features EndZone doesn't read.";
  }
}

function feedId(url: string): string {
  let h = 5381;
  for (const ch of url) h = (h * 33 + ch.charCodeAt(0)) >>> 0;
  return `user-${h.toString(16)}`;
}

interface Props {
  now: number;
  check: (url: string) => Promise<FeedCheck>;
  onSave: (feed: NewsFeedPref) => void;
  onCancel: () => void;
  /** Phone: the team field sits under More. */
  teamUnderMore?: boolean;
}

/** Paste a feed address, see what it contains, then save it. */
export function AddFeed({ now, check, onSave, onCancel, teamUnderMore = false }: Props) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [probe, setProbe] = useState<FeedCheck | null>(null);
  const [name, setName] = useState('');
  const [sport, setSport] = useState<Sport | null>(null);
  const [team, setTeam] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (next: string) => {
    const problem = validateHttpUrl(next);
    if (problem) {
      setError(problem);
      setProbe(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const found = await check(next.trim());
      setProbe(found);
      setUrl(next.trim());
      setName((cur) => cur || found.title.slice(0, 40));
      setSport(found.inferredSport);
    } catch (e) {
      setProbe(null);
      setError(e instanceof Error ? e.message : 'Could not check that feed');
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setUrl('');
    setError(null);
    setProbe(null);
    setName('');
    setSport(null);
    setTeam('');
  };

  // The form empties after Add feed or Cancel, so the same feed can't be added twice by a second click.
  const save = () => {
    if (!probe) return;
    onSave({
      id: feedId(url),
      label: (name.trim() || probe.title || 'My feed').slice(0, 40),
      url,
      enabled: true,
      builtin: false,
      sport: sport ?? undefined,
      team: team.trim() || undefined,
    });
    reset();
  };

  const reason = probe ? reasonFor(probe.kind, hostOf(url)) : null;
  const ok = probe != null && reason == null;

  return (
    <form
      className="add-feed"
      onSubmit={(e) => {
        e.preventDefault();
        void run(url);
      }}
    >
      <div className="inrow">
        <input
          className="inp"
          type="url"
          aria-label="Feed address"
          placeholder="https://news.example.org/feed.xml"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            // A check is for the address it ran on; an edited address has to be checked again.
            setProbe(null);
          }}
        />
        <button type="submit" className="fbtn sm" disabled={busy}>
          Add
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {probe && ok && (
        <div className="add-ok">
          <ul>
            <li>Address opens {hostOf(url)}</li>
            <li>
              {probe.items} stories found
              {probe.newestAt != null ? `, newest ${ageFrom(now, probe.newestAt)}` : ''}
            </li>
            <li>{probe.withImages} have pictures</li>
            {probe.inferredSport == null && <li>! No sport in the feed, pick one</li>}
            {probe.withoutLink > 0 && <li>! {probe.withoutLink} have no link, skipped</li>}
          </ul>
          <label>
            Name it
            <input
              aria-label="Name it"
              maxLength={40}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div role="radiogroup" aria-label="Sport">
            {SPORT_CHOICES.map((choice) => (
              <button
                key={choice.id}
                type="button"
                role="radio"
                aria-checked={sport === choice.sport}
                onClick={() => setSport(choice.sport)}
              >
                {choice.label}
              </button>
            ))}
          </div>
          {teamUnderMore ? (
            <details>
              <summary>More</summary>
              <label>
                Team
                <input aria-label="Team" value={team} onChange={(e) => setTeam(e.target.value)} />
              </label>
            </details>
          ) : (
            <label>
              Team
              <input aria-label="Team" value={team} onChange={(e) => setTeam(e.target.value)} />
            </label>
          )}
          <ul aria-label="First 3 stories">
            {probe.preview.slice(0, 3).map((item: NewsItem) => (
              <li key={item.id}>{item.headline}</li>
            ))}
          </ul>
          <p>Adding only saves the feed. Stories appear on Live and News.</p>
          <button type="button" className="fbtn pri" onClick={() => save()}>
            Add feed
          </button>
          <button
            type="button"
            className="fbtn"
            onClick={() => {
              reset();
              onCancel();
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {probe && reason && (
        <div className="add-bad">
          <p>
            <b>Not a feed</b> {reason}
          </p>
          <p>Try this next</p>
          <ol>
            {probe.alternates.map((alt) => (
              <li key={alt}>
                This page names a feed: {alt}{' '}
                <button type="button" onClick={() => void run(alt)}>
                  Use this
                </button>
              </li>
            ))}
            <li>Look for an RSS or Feed link on the site</li>
            <li>Feed addresses often end in /rss, /feed or .xml</li>
          </ol>
          <button type="button" onClick={() => void run(url)}>
            Try again
          </button>
          <button type="button" onClick={() => save()}>
            Save anyway
          </button>
        </div>
      )}
    </form>
  );
}
