import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { BACKDROP_TEXT } from '../../lib/backdrop';
import { KEEP_AWAKE_TEXT } from '../../lib/keepAwake';
import { AUTO_FOCUS_TEXT, MARGIN_METER } from '../../lib/settingsControls';
import type { Settings, SlotsView } from '../../types';
import type { NativeView } from '../lib/useNativeMedia';
import type { MobilePrefs, NetKind } from '../lib/prefs';
import {
  groupOf,
  PAGE_NAME,
  pageAbove,
  SETTINGS_GROUPS,
  type SettingsGroup,
  type SettingsPage,
} from '../lib/settingsPages';
import type { LayoutChoice, Layouts, Orientation } from '../lib/tileSlots';
import { METERED_SUB } from '../lib/view';
import { ChipRail, PageChrome, RailChip, SectionHead } from '../chrome';
import { LayoutCard } from '../overlays';
import { Icon, Meter, Segmented, Switch } from '../parts';

/**
 * What is round every page of Settings (ez-033): its name between the way back and `✕`, and one rail
 * of chips when its group has more than one page. The page itself is `children`.
 */
export function SettingsFrame({
  page,
  onPage,
  onClose,
  children,
}: {
  /** Null is the list. */
  page: SettingsPage | null;
  onPage: (page: SettingsPage | null) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const group = page ? groupOf(page) : undefined;
  const name = page ? (group?.title ?? PAGE_NAME[page]) : 'Settings';
  const above = page ? pageAbove(page) : null;
  // A page opens at its own top, and its name takes the focus the pressed row had. Back on the list,
  // the row it was opened from has it again.
  const last = useRef({ page, name });
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { page, name };
    if (was.page === page) return;
    const scroller = title.current?.closest<HTMLElement>('.m-page');
    if (scroller) scroller.scrollTop = 0;
    if (was.name === name) return;
    const from = !page && was.page ? (groupOf(was.page)?.pages[0] ?? was.page) : null;
    const row = from ? scroller?.querySelector<HTMLElement>(`[data-page="${from}"]`) : null;
    (row ?? title.current)?.focus();
  }, [page, name]);
  return (
    <>
      {/* The app's words for this whole page, whichever part of it is open. */}
      {page && (
        <span id="m-set-t" className="sr-only">
          Settings
        </span>
      )}
      <PageChrome>
        <div className="m-tab m-sethead">
          <button
            type="button"
            className="m-ib bare"
            aria-label={
              !page
                ? 'Back'
                : above
                  ? `Back to ${groupOf(above)?.title ?? PAGE_NAME[above]}`
                  : 'Back to settings'
            }
            onClick={() => (page ? onPage(above) : onClose())}
          >
            <Icon name="back" />
          </button>
          <h1 id={page ? undefined : 'm-set-t'} ref={title} tabIndex={-1}>
            {name}
          </h1>
          <button
            type="button"
            className="m-ib sq"
            data-keep="1"
            aria-label="Close settings"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
        {page && group && group.pages.length > 1 && (
          <ChipRail label={`${group.title} settings`} current={page}>
            {group.pages.map((id) => (
              <RailChip key={id} on={id === page} onClick={() => onPage(id)}>
                {PAGE_NAME[id]}
              </RailChip>
            ))}
          </ChipRail>
        )}
      </PageChrome>
      <div className="m-setbody" data-page={page ?? 'list'}>
        {children}
      </div>
    </>
  );
}

/** The list: the user's sources, the six groups, and the switch for the score strip on the games. */
export function SettingsList({
  sources,
  notes = {},
  scorebug,
  onScorebug,
  onOpen,
}: {
  /** "2 connected · 14 channels" (`sourcesLine`). */
  sources: string;
  /** What stands on a group's row in place of its hint, by its first page: the version, for one. */
  notes?: Partial<Record<SettingsPage, string>>;
  scorebug: boolean;
  onScorebug: (on: boolean) => void;
  onOpen: (page: SettingsPage) => void;
}) {
  const row = (g: SettingsGroup) => (
    <li key={g.n}>
      <button type="button" data-page={g.pages[0]} onClick={() => onOpen(g.pages[0])}>
        <span className="n">{g.n}</span> <b>{g.title}</b> <small>{notes[g.pages[0]] ?? g.hint}</small>
        <Icon name="next" />
      </button>
    </li>
  );
  return (
    <>
      <section className="m-setsec" data-card-tone="primary" aria-labelledby="m-set-src">
        <SectionHead id="m-set-src" title="Sources" />
        <button type="button" className="m-srccard" data-page="sources" onClick={() => onOpen('sources')}>
          <span className="ad" aria-hidden="true">
            AD
          </span>
          <span className="t">
            <b>Add-on sources</b> <small>{sources}</small>
          </span>{' '}
          <span className="m-slant">Manage</span>
        </button>
      </section>
      <section className="m-setsec" aria-labelledby="m-set-pref">
        <SectionHead id="m-set-pref" title="Preferences" />
        <ul className="m-setlist">{SETTINGS_GROUPS.map(row)}</ul>
      </section>
      <div className="m-card m-setquick">
        <Switch
          checked={scorebug}
          onChange={onScorebug}
          label="Lower-third scorebug"
          sub="Show score and clock over video"
        />
      </div>
    </>
  );
}

/** A card's own title, in the look of the Controls sheet's. */
function CardHead({ title, aside }: { title: string; aside?: ReactNode }) {
  return (
    <div className="m-card-h">
      <h2>{title}</h2>
      {aside ? <small>{aside}</small> : null}
    </div>
  );
}

/** 01 General › Appearance. */
export function LookPage({ settings, onDynamic }: { settings: Settings; onDynamic: (on: boolean) => void }) {
  return (
    <div className="m-card">
      <Switch
        checked={settings.dynamicBackground}
        onChange={onDynamic}
        label={BACKDROP_TEXT.setting}
        sub={BACKDROP_TEXT.phoneNote}
      />
    </div>
  );
}

/** Steps of the phone's margin buttons (the desktop meter moves by 1). */
const MARGIN_STEP = 2;

const secs = (ms: number) => Math.round(ms / 1000);

/**
 * 03 Multiview: the layout, and the director: its switch margin (shared with the desktop), who stays
 * on screen, and its switch. The numbers come from the core's slot layer.
 */
export function MultiviewPage({
  settings,
  slots,
  directorOn,
  layouts,
  onLayout,
  onMargin,
  onAutoFocus,
  onDirector,
  onMore,
}: {
  settings: Settings;
  slots: SlotsView | null;
  directorOn: boolean;
  layouts: Layouts;
  onLayout: (held: Orientation, l: LayoutChoice) => void;
  onMargin: (v: number) => void;
  onAutoFocus: (on: boolean) => void;
  onDirector: (on: boolean) => void;
  onMore: () => void;
}) {
  const m = settings.directorMargin;
  const clamp = (v: number) => Math.max(MARGIN_METER.min, Math.min(MARGIN_METER.max, v));
  return (
    <>
      {(['portrait', 'landscape'] as const).map((held) => (
        <LayoutCard
          key={held}
          slots={slots}
          orientation={held}
          layout={layouts[held]}
          onLayout={(l) => onLayout(held, l)}
        />
      ))}
      <div className="m-card">
        <Switch
          checked={settings.autoLayoutFocus}
          onChange={onAutoFocus}
          label={AUTO_FOCUS_TEXT.setting}
          sub={AUTO_FOCUS_TEXT.phoneNote}
        />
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
      <div className="m-card">
        <CardHead title="Switch margin" aside={`${MARGIN_METER.min}–${MARGIN_METER.max} points`} />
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
          sets how hard it is for the director to cut away, here and on the desktop. That gets easier the
          longer a game stays featured.
        </p>
      </div>
      <div className="m-card">
        <CardHead title="Who stays on screen" />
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
    </>
  );
}

/** 04 Playback › Phone: EndZone volume over the phone's media volume, mobile data, background and PiP. */
export function PhonePage({
  prefs,
  settings,
  native,
  net,
  onPrefs,
  onNewsImages,
  onKeepAwake,
  onVolume,
  onMute,
}: {
  prefs: MobilePrefs;
  settings: Settings;
  native: NativeView;
  net: NetKind;
  onPrefs: (p: Partial<MobilePrefs>) => void;
  /** "Pictures on mobile data" (`newsImagesOnMetered`, shared with Manage feeds). */
  onNewsImages: (on: boolean) => void;
  /** "Keep the screen on" (`keepAwake`, shared with the desktop). */
  onKeepAwake: (on: boolean) => void;
  onVolume: (v: number) => void;
  onMute: () => void;
}) {
  const sys =
    native.systemVolume != null && native.systemMax
      ? Math.round((native.systemVolume / native.systemMax) * 100)
      : null;
  return (
    <>
      <div className="m-card">
        <CardHead title="EndZone volume" aside="all streams" />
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
          Auto-mute still mutes breaks and finals: a tile in a break keeps its picture, and the sound comes
          back on its own when play resumes.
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
        <CardHead title="Visible tiles on mobile data" aside="Wi-Fi plays 4" />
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
        <Switch
          checked={settings.keepAwake}
          onChange={onKeepAwake}
          label={KEEP_AWAKE_TEXT.setting}
          sub={KEEP_AWAKE_TEXT.phoneNote}
        />
        {!native.available && <p className="m-hint">Keeping the screen on works in the Android app.</p>}
      </div>
      <div className="m-card">
        <CardHead title="Background & picture-in-picture" />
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
        {!native.available && (
          <p className="m-hint">Background audio and picture-in-picture work in the Android app.</p>
        )}
      </div>
    </>
  );
}

/** 05 Notifications: the one EndZone sends, and the phone's permission for it. */
export function AlertsPage({ native, background }: { native: NativeView; background: boolean }) {
  const allowed = native.notifications === 'granted';
  return (
    <div className="m-card">
      <CardHead
        title="Playback notification"
        aside={native.available ? (allowed ? 'allowed' : 'not allowed yet') : 'in the Android app'}
      />
      <p className="m-hint">
        While a game plays with the screen off or in another app, a notification shows which one, with buttons
        to mute it and to stop. EndZone sends no others.
      </p>
      {!background && (
        <p className="m-hint">
          <b>Keep playing in the background</b> is off (Playback › Phone), so there is nothing to show.
        </p>
      )}
      {native.available && !allowed && (
        <button type="button" className="m-btn sm" onClick={native.requestNotifications}>
          Allow the playback notification
        </button>
      )}
    </div>
  );
}

/**
 * 06 About: the version, what EndZone keeps, and what ML Kit reports. `children` is the Updates
 * section, where there is one.
 */
export function AboutPage({ version, children }: { version: string; children?: ReactNode }) {
  return (
    <>
      {children}
      <div className="m-card">
        <CardHead title="EndZone" aside={`v${version}`} />
        <ul className="m-facts">
          <li>What you set here is stored on this phone.</li>
          <li>Keys are never shown again or logged.</li>
          <li>EndZone ships with no sources and no keys.</li>
          <li>
            The score reader is Google ML Kit. It reads pictures of your streams on this phone. It also sends
            Google usage and performance metrics about itself, with details of the phone and the app and an
            installation ID.
          </li>
        </ul>
      </div>
    </>
  );
}
