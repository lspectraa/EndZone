import type { SectionId } from '../../components/settings/parts';
import { updatesShown } from '../../updater/platform';
import { MARGIN_METER } from '../../lib/settingsControls';
import type { Settings, SlotsView } from '../../types';
import type { NativeView } from '../lib/useNativeMedia';
import type { MobilePrefs, NetKind } from '../lib/prefs';
import { METERED_SUB } from '../lib/view';
import { Icon, Meter, PageHead, Sec, Segmented, Switch, type IconName } from '../parts';

export type SettingsPage = SectionId | 'director' | 'phone' | 'sources';

const ROWS: { id: SettingsPage; n: string; title: string; icon: IconName }[] = [
  { id: 'data', n: '01', title: 'Data', icon: 'plug' },
  { id: 'fav', n: '02', title: 'Favorites', icon: 'check' },
  { id: 'director', n: '03', title: 'Director', icon: 'director' },
  { id: 'bb', n: '04', title: 'Baseball', icon: 'goal' },
  { id: 'brk', n: '05', title: 'Breaks & display', icon: 'sliders' },
  { id: 'delay', n: '06', title: 'Stream delay', icon: 'sync' },
  { id: 'news', n: '07', title: 'News & clips', icon: 'list' },
  { id: 'phone', n: '08', title: 'Phone', icon: 'phone' },
  { id: 'time', n: '09', title: 'Timing', icon: 'gear' },
  { id: 'upd', n: '10', title: 'Updates', icon: 'sync' },
];

/** The rows shown: Updates only in the installed app or simulate mode (as in Texture Manager 2). */
function settingsRows(): typeof ROWS {
  return ROWS.filter((r) => r.id !== 'upd' || updatesShown());
}

/**
 * Settings list: the desktop sections open full-screen (News & clips too: the video key, clip
 * playlists and the way to Manage feeds); Director and Phone are phone pages.
 */
export function SettingsList({
  settings,
  prefs,
  sourceCount,
  appVersion,
  onOpen,
}: {
  settings: Settings;
  prefs: MobilePrefs;
  sourceCount: number;
  /** The running version (Updates row summary). */
  appVersion?: string;
  onOpen: (p: SettingsPage) => void;
}) {
  const summary: Partial<Record<SettingsPage, string>> = {
    data: { demo: 'Demo', cfbd: 'CFBD', espn: 'ESPN' }[settings.dataAdapter],
    fav: `${settings.favoriteSports.length} sports · ${settings.favoriteTeams.length} teams`,
    director: `Switch margin ${settings.directorMargin}`,
    bb: settings.baseballNoHitWatch ? 'No-hit on' : '—',
    brk: settings.useMpvForTuners ? 'mpv for tuners' : 'Lower-third',
    news: `${settings.newsFeeds.filter((f) => f.enabled).length} on`,
    phone: `${prefs.cellularTiles} on mobile data${prefs.cellularCap720 ? ' · 720p' : ''}${settings.newsImagesOnMetered ? ' · pictures' : ''}`,
    upd: appVersion ? `v${appVersion}` : undefined,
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
        {settingsRows().map((r) => (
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
          <span className="m">of {String(settingsRows().length).padStart(2, '0')}</span>
        </p>
        <h1 className="m-subhead-t">{title}</h1>
      </div>
      <span className="m-subhead-n" aria-hidden="true">
        {n}
      </span>
    </div>
  );
}

/** Steps of the phone's margin buttons (the desktop meter moves by 1). */
const MARGIN_STEP = 2;

const secs = (ms: number) => Math.round(ms / 1000);

/**
 * 03 Director (phone): the director's switch margin (shared with the desktop), who stays on
 * screen, and the director switch. The numbers come from the core's slot layer.
 */
export function DirectorPage({
  settings,
  slots,
  directorOn,
  onMargin,
  onDirector,
  onMore,
  onBack,
}: {
  settings: Settings;
  slots: SlotsView | null;
  directorOn: boolean;
  onMargin: (v: number) => void;
  onDirector: (on: boolean) => void;
  onMore: () => void;
  onBack: () => void;
}) {
  const m = settings.directorMargin;
  const clamp = (v: number) => Math.max(MARGIN_METER.min, Math.min(MARGIN_METER.max, v));
  return (
    <div className="m-page-in m-subpage">
      <SubHead n="03" title="Director" onBack={onBack} />
      <div className="m-card">
        <Sec title="Switch margin" aside={`${MARGIN_METER.min}–${MARGIN_METER.max} points`} />
        <div className="m-margin" role="group" aria-label="Switch margin">
          <span className="m-margin-n" aria-hidden="true">
            {m}
          </span>
          <button
            type="button"
            className="m-ib"
            aria-label="Smaller switch margin"
            disabled={m <= MARGIN_METER.min}
            onClick={() => onMargin(clamp(m - MARGIN_STEP))}
          >
            <Icon name="minus" />
          </button>
          <button
            type="button"
            className="m-ib"
            aria-label="Larger switch margin"
            disabled={m >= MARGIN_METER.max}
            onClick={() => onMargin(clamp(m + MARGIN_STEP))}
          >
            <Icon name="plus" />
          </button>
        </div>
        <p className="m-hint" aria-live="polite">
          A game off screen takes the weakest screen when it scores <b>{m} points</b> more. The same margin
          sets how hard it is for the director to cut away, here and on the desktop.
        </p>
      </div>
      <div className="m-card">
        <Sec title="Who stays on screen" />
        <ul className="m-facts">
          <li>The game you’re hearing and the program are never taken off.</li>
          <li>Pinned tiles stay. Pins always leave room for the program and the game you’re hearing.</li>
          <li>
            {slots
              ? `A game that just came on stays at least ${secs(slots.protectMs)} s.`
              : 'A game that just came on stays a little while.'}
          </li>
          <li>
            {slots
              ? `A screen in a break (likely break, commercial, halftime) keeps its place for ${Math.round(slots.breakGraceMs / 60_000)} min. Back from a commercial, it stays until the picture confirms the game (up to ${secs(slots.returnGraceMs)} s).`
              : 'A screen in a break keeps its place for a while, and stays when the game comes back.'}{' '}
            Auto-mute handles the sound.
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
  onNewsImages,
  onVolume,
  onMute,
  onBack,
}: {
  prefs: MobilePrefs;
  settings: Settings;
  native: NativeView;
  net: NetKind;
  onPrefs: (p: Partial<MobilePrefs>) => void;
  /** "Pictures on mobile data" (`newsImagesOnMetered`, shared with Manage feeds). */
  onNewsImages: (on: boolean) => void;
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
        <Switch
          checked={settings.newsImagesOnMetered}
          onChange={onNewsImages}
          label="Pictures on mobile data"
          sub={METERED_SUB}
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
