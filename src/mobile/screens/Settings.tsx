import type { SectionId } from '../../components/settings/parts';
import type { Settings } from '../../types';
import type { NativeView } from '../lib/useNativeMedia';
import { SENSITIVITY_LABELS, type MobilePrefs, type NetKind } from '../lib/prefs';
import {
  DEFAULT_SLOT_CONFIG,
  marginForSensitivity,
  SENSITIVITY_MAX,
  SENSITIVITY_MIN,
} from '../lib/tileSlots';
import { Icon, Meter, PageHead, Sec, Segmented, Switch, type IconName } from '../parts';

export type SettingsPage = SectionId | 'director' | 'phone' | 'sources';

const ROWS: { id: SettingsPage; n: string; title: string; icon: IconName }[] = [
  { id: 'data', n: '01', title: 'Data', icon: 'plug' },
  { id: 'fav', n: '02', title: 'Favorites', icon: 'check' },
  { id: 'director', n: '03', title: 'Director', icon: 'director' },
  { id: 'bb', n: '04', title: 'Baseball', icon: 'goal' },
  { id: 'brk', n: '05', title: 'Breaks & display', icon: 'eye' },
  { id: 'delay', n: '06', title: 'Stream delay', icon: 'sync' },
  { id: 'news', n: '07', title: 'News & clips', icon: 'list' },
  { id: 'phone', n: '08', title: 'Phone', icon: 'phone' },
  { id: 'time', n: '09', title: 'Timing', icon: 'gear' },
];

/** Settings list: the desktop sections open full-screen; Director and Phone are phone pages. */
export function SettingsList({
  settings,
  prefs,
  sourceCount,
  onOpen,
  onSpoilers,
}: {
  settings: Settings;
  prefs: MobilePrefs;
  sourceCount: number;
  onOpen: (p: SettingsPage) => void;
  onSpoilers: (on: boolean) => void;
}) {
  const summary: Partial<Record<SettingsPage, string>> = {
    data: { demo: 'Demo', cfbd: 'CFBD', espn: 'ESPN' }[settings.dataAdapter],
    fav: `${settings.favoriteSports.length} sports · ${settings.favoriteTeams.length} teams`,
    director: `${prefs.sensitivity} · ${SENSITIVITY_LABELS[prefs.sensitivity] ?? ''}`,
    bb: settings.baseballNoHitWatch ? 'No-hit on' : '—',
    brk: settings.spoilerFree ? 'Spoiler-free' : 'Scores on',
    news: `${settings.newsFeeds.length} ${settings.newsFeeds.length === 1 ? 'feed' : 'feeds'}`,
    phone: `${prefs.cellularTiles} on mobile data${prefs.cellularCap720 ? ' · 720p' : ''}`,
  };
  return (
    <div className="m-page-in m-settings">
      <PageHead kicker="Control room" stat="stored on this phone" title="Settings" id="m-set-t" />
      <p className="m-sub">Keys are never shown again or logged.</p>
      <button type="button" className="m-srcrow" onClick={() => onOpen('sources')}>
        <Icon name="plug" />
        <span>
          <b>Sources</b>
          <small>{sourceCount === 0 ? 'None added · EndZone ships with none' : `${sourceCount} added`}</small>
        </span>
        <Icon name="back" />
      </button>
      <ul className="m-setlist">
        {ROWS.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => onOpen(r.id)}>
              <span className="n">{r.n}</span>
              <b>{r.title}</b>
              <small>{summary[r.id] ?? ''}</small>
              <Icon name="back" />
            </button>
          </li>
        ))}
      </ul>
      <div className="m-card">
        <Switch
          checked={settings.spoilerFree}
          onChange={onSpoilers}
          label="Spoiler-free"
          sub="Hide scores, margins and win probability everywhere"
        />
      </div>
    </div>
  );
}

function SubHead({ n, title, onBack }: { n: string; title: string; onBack: () => void }) {
  return (
    <div className="m-subhead">
      <button type="button" className="m-ib" onClick={onBack} aria-label="Back to settings">
        <Icon name="back" />
      </button>
      <div>
        <p className="kick" aria-hidden="true">
          Section {n}
          <span className="hash" />
          <span className="m">of 09</span>
        </p>
        <h1 className="m-subhead-t">{title}</h1>
      </div>
      <span className="m-subhead-n" aria-hidden="true">
        {n}
      </span>
    </div>
  );
}

/** 03 Director (phone): how eagerly off-screen games take a screen, and the director switch. */
export function DirectorPage({
  prefs,
  directorOn,
  onPrefs,
  onDirector,
  onMore,
  onBack,
}: {
  prefs: MobilePrefs;
  directorOn: boolean;
  onPrefs: (p: Partial<MobilePrefs>) => void;
  onDirector: (on: boolean) => void;
  onMore: () => void;
  onBack: () => void;
}) {
  const s = prefs.sensitivity;
  const margin = marginForSensitivity(s);
  const steps = Array.from({ length: SENSITIVITY_MAX - SENSITIVITY_MIN + 1 }, (_, i) => i + SENSITIVITY_MIN);
  return (
    <div className="m-page-in m-subpage">
      <SubHead n="03" title="Director" onBack={onBack} />
      <div className="m-card">
        <Sec title="Sensitivity" aside="1 calm · 7 twitchy" />
        <div className="m-sens">
          <span className="m-sens-n" aria-hidden="true">
            {s}
          </span>
          <Segmented
            label="Director sensitivity"
            value={s}
            onChange={(v) => onPrefs({ sensitivity: v })}
            options={steps.map((v) => ({
              value: v,
              label: String(v),
              aria: `${v}, ${SENSITIVITY_LABELS[v]}`,
            }))}
            className="m-seg-7"
          />
        </div>
        <p className="m-hint">
          <b>{SENSITIVITY_LABELS[s]}.</b> A game off screen takes the weakest screen when it scores{' '}
          <b>{margin} points</b> more.
        </p>
      </div>
      <div className="m-card">
        <Sec title="Who stays on screen" />
        <ul className="m-facts">
          <li>The game you’re hearing and the program are never taken off.</li>
          <li>Pinned tiles stay. One screen always stays free for the director.</li>
          <li>A game that just came on stays at least {DEFAULT_SLOT_CONFIG.protectMs / 1000} s.</li>
          <li>
            A screen in a commercial keeps its place for {DEFAULT_SLOT_CONFIG.breakGraceMs / 60_000} min;
            auto-mute handles the sound.
          </li>
          <li>The director’s cuts, big moments included, come on at once.</li>
        </ul>
      </div>
      <div className="m-card">
        <Switch
          checked={directorOn}
          onChange={onDirector}
          label="Director"
          sub={
            directorOn ? 'Cutting · audio follows the program' : 'Off · you pick the program and the audio'
          }
        />
        <button type="button" className="m-btn sm" onClick={onMore}>
          More director settings
        </button>
      </div>
    </div>
  );
}

/** 08 Phone: EndZone volume over the phone's media volume, mobile data, background and PiP. */
export function PhonePage({
  prefs,
  settings,
  native,
  net,
  onPrefs,
  onVolume,
  onMute,
  onBack,
}: {
  prefs: MobilePrefs;
  settings: Settings;
  native: NativeView;
  net: NetKind;
  onPrefs: (p: Partial<MobilePrefs>) => void;
  onVolume: (v: number) => void;
  onMute: () => void;
  onBack: () => void;
}) {
  const sys =
    native.systemVolume != null && native.systemMax
      ? Math.round((native.systemVolume / native.systemMax) * 100)
      : null;
  return (
    <div className="m-page-in m-subpage">
      <SubHead n="08" title="Phone" onBack={onBack} />
      <div className="m-card">
        <Sec title="EndZone volume" aside="all streams" />
        <div className="m-volrow">
          <button
            type="button"
            className={`m-ib${settings.masterMuted ? ' on' : ''}`}
            aria-pressed={settings.masterMuted}
            aria-label={settings.masterMuted ? 'Unmute all streams' : 'Mute all streams'}
            onClick={onMute}
          >
            <Icon name={settings.masterMuted ? 'muted' : 'speaker'} />
          </button>
          <Meter
            label="EndZone volume"
            value={settings.masterVolume}
            onChange={onVolume}
            muted={settings.masterMuted}
          />
          <span className="m-plate">{settings.masterVolume}</span>
        </div>
        <p className="m-hint">
          EndZone’s level sits on top of the phone’s media volume. The side keys and Bluetooth change the
          phone’s media volume, as in any app; this level holds in the background and in picture-in-picture.
          Auto-mute still mutes breaks and finals.
        </p>
        <div className="m-readout">
          <span>
            <b>EndZone {settings.masterMuted ? 'muted' : settings.masterVolume}</b>
            <small>this app</small>
          </span>
          <span>
            <b>Phone media {sys == null ? '—' : `${sys}%`}</b>
            <small>{native.available ? 'side keys' : 'in the Android app'}</small>
          </span>
        </div>
        {native.available && native.systemVolume != null && native.systemMax != null && (
          <div className="m-sysvol">
            <button
              type="button"
              className="m-ib"
              aria-label="Phone media volume down"
              onClick={() => native.setSystemVolume((native.systemVolume ?? 0) - 1)}
            >
              <Icon name="minus" />
            </button>
            <span>
              Phone media {native.systemVolume}/{native.systemMax}
            </span>
            <button
              type="button"
              className="m-ib"
              aria-label="Phone media volume up"
              onClick={() => native.setSystemVolume((native.systemVolume ?? 0) + 1)}
            >
              <Icon name="plus" />
            </button>
          </div>
        )}
      </div>
      <div className="m-card">
        <Sec title="Visible tiles on mobile data" aside="Wi-Fi plays 4" />
        <Segmented
          label="Visible tiles on mobile data"
          value={prefs.cellularTiles}
          onChange={(v) => onPrefs({ cellularTiles: v })}
          options={[
            { value: 1, label: '1', sub: 'playing' },
            { value: 2, label: '2', sub: 'playing' },
            { value: 4, label: '4', sub: 'playing' },
          ]}
        />
        <p className="m-hint">
          The director fills those screens with the top games: the one you’re hearing and pinned tiles first.
          Games off screen aren’t decoded; one comes on when it gets hotter.
          {net === 'cellular' ? ' You’re on mobile data now.' : ''}
        </p>
        <Switch
          checked={prefs.cellularCap720}
          onChange={(v) => onPrefs({ cellularCap720: v })}
          label="720p cap on mobile data"
          sub="About 1.3 GB per hour per tile"
        />
      </div>
      <div className="m-card">
        <Sec title="Background & picture-in-picture" />
        <Switch
          checked={prefs.backgroundAudio}
          onChange={(v) => onPrefs({ backgroundAudio: v })}
          label="Keep playing in the background"
          sub="The audio goes on with the screen off or in another app. A notification shows the game."
        />
        <Switch
          checked={prefs.autoPip}
          onChange={(v) => onPrefs({ autoPip: v })}
          label="Picture-in-picture when you leave"
          sub="The game you’re hearing shrinks to a window."
        />
        {native.available && native.notifications !== 'granted' && (
          <button type="button" className="m-btn sm" onClick={native.requestNotifications}>
            Allow the playback notification
          </button>
        )}
        {!native.available && (
          <p className="m-hint">Background audio and picture-in-picture work in the Android app.</p>
        )}
      </div>
    </div>
  );
}
