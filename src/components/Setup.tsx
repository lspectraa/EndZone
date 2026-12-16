import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { Bridge } from '../bridge';
import type { DisplayMode, GameView, NewsFeedPref, RosterTeam, Settings } from '../types';
import { BACK } from '../lib/backStack';
import { favoriteGroups, favoriteKey } from '../lib/favorites';
import {
  glyphFor,
  PAD_GLYPH_NAMES,
  PAD_GLYPHS,
  type HintAction,
  type InputState,
} from '../lib/input/activeInput';
import { isPadEvent } from '../lib/input/focusNav';
import { CONTROLLER_LEGEND } from '../lib/input/legend';
import { feedAtAddress } from '../lib/newsFormat';
import {
  LIMITED_CAPTION,
  LIMITED_SPORTS,
  SETUP_LAST,
  SETUP_STEPS,
  livePreview,
  setupSummary,
  sportTag,
  stepCount,
  stepEyebrow,
} from '../lib/setup';
import { NAMED_LAYOUTS, type NamedLayout } from '../lib/slots';
import { Dialog } from './Dialog';
import { AddFeed } from './news/AddFeed';
import { FavoriteTeams } from './SettingsPanel';
import { BigSwitch } from './settings/controls';
import { AddBox, AUTHORIZED } from './settings/SourcesSection';

/** The last controller button pressed on setup step 8 (its live test). */
export interface PadPress {
  action: HintAction;
  at: number;
}

interface Props {
  bridge: Bridge;
  settings: Settings;
  games: GameView[];
  /** 1–9. */
  step: number;
  input: InputState;
  display: DisplayMode | null;
  /** Null is Auto. */
  layout: NamedLayout | null;
  directorOn: boolean;
  sources: number;
  /** A button pressed on step 8 with Settings closed (X, Y, R3, the triggers, View). */
  lastPress: PadPress | null;
  onStep: (step: number) => void;
  onChange: (s: Settings) => void;
  onLayout: (id: NamedLayout | null) => void;
  onDirector: (on: boolean) => void;
  onSources: (count: number) => void;
  /** Skip setup (`false`), or start with the demo slate (`true` also sets the demo score source). */
  onSkip: (demo: boolean) => void;
  onFinish: (to: 'home' | 'watch') => void;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A list Setup edits while `saveSettings` is still in flight. Rapid clicks compute the next
 * value from this draft, and a resolved save is applied only when it is still the latest click.
 */
function useLatestDraft<T>(incoming: T) {
  const [value, setValue] = useState(incoming);
  const draft = useRef(incoming);
  const landed = useRef(incoming);
  const token = useRef(0);
  const applied = useRef(0);
  const chain = useRef(Promise.resolve());

  useLayoutEffect(() => {
    if (token.current !== applied.current || draft.current === incoming) return;
    draft.current = incoming;
    landed.current = incoming;
    setValue(incoming);
  }, [incoming]);

  const push = useCallback(
    (
      next: T,
      save: (latest: T) => Promise<{ saved: Settings; confirmed: T }>,
      onSaved: (saved: Settings) => void,
      onError: (e: unknown) => void,
    ) => {
      draft.current = next;
      setValue(next);
      const mine = ++token.current;
      const job = chain.current
        .catch(() => undefined)
        .then(async () => {
          if (mine !== token.current) return;
          const snapshot = draft.current;
          try {
            const result = await save(snapshot);
            landed.current = result.confirmed;
            if (mine !== token.current) return;
            applied.current = mine;
            draft.current = result.confirmed;
            setValue(result.confirmed);
            onSaved(result.saved);
          } catch (e) {
            if (mine !== token.current) return;
            applied.current = mine;
            draft.current = landed.current;
            setValue(landed.current);
            onError(e);
          }
        });
      chain.current = job.then(
        () => undefined,
        () => undefined,
      );
    },
    [],
  );

  return { value, draft, push };
}

/** A button's glyph for the active input, in a key cap. Nothing when that input has no key. */
function Cap({ input, action }: { input: InputState; action: HintAction }) {
  const g = glyphFor(input, action);
  if (!g) return null;
  return (
    <span className="kcap" aria-hidden="true">
      {g.text}
    </span>
  );
}

/** "Controller detected" or "Mouse and keyboard", with what to press. */
function InputLine({ input, display }: { input: InputState; display: DisplayMode | null }) {
  const pad = input.padConnected || input.active === 'pad';
  const a = PAD_GLYPHS[input.family].activate;
  const b = PAD_GLYPHS[input.family].back;
  const deck = display?.gameMode.detected === true;
  return (
    <div className={pad ? 'su-input on' : 'su-input'} role="status">
      <i aria-hidden="true" />
      <b>{pad ? 'Controller detected' : 'Mouse and keyboard'}</b>
      <span>
        {pad
          ? `${deck ? 'Steam Deck · Game Mode. ' : ''}Use the D-pad and ${a} / ${b}. A mouse and keyboard work too.`
          : 'Tab moves, Enter selects, Esc goes back. A controller works too: plug one in any time.'}
      </span>
    </div>
  );
}

/** One choice in a group of toggle buttons (sports, layouts, the welcome cards). */
function Choice({
  on,
  label,
  className = '',
  children,
  onClick,
}: {
  on: boolean;
  label?: string;
  className?: string;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`su-choice${on ? ' on' : ''} ${className}`.trim()}
      aria-pressed={on}
      aria-label={label}
      onClick={onClick}
    >
      <span className="su-check" aria-hidden="true">
        {on ? '✓' : ''}
      </span>
      {children}
    </button>
  );
}

/** A single choice (score data, break policy, pinning): radio slabs, every one a focus stop. */
function Picks<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; title: string; sub?: string }[];
  onChange: (v: T) => void;
}) {
  const base = useId();
  return (
    <div className="su-picks" role="radiogroup" aria-label={label}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-labelledby={`${base}-${i}-t`}
            aria-describedby={o.sub ? `${base}-${i}-s` : undefined}
            className={`su-choice pick${on ? ' on' : ''}`}
            onClick={() => onChange(o.value)}
          >
            <span className="su-check" aria-hidden="true">
              {on ? '✓' : ''}
            </span>
            <b id={`${base}-${i}-t`}>{o.title}</b>
            {o.sub ? <small id={`${base}-${i}-s`}>{o.sub}</small> : null}
          </button>
        );
      })}
    </div>
  );
}

/** Small layout picture: the main tile and the rest, as in the dock's layout menu. */
function LayoutArt({ id }: { id: NamedLayout | null }) {
  const n = id ? (NAMED_LAYOUTS.find((l) => l.id === id)?.tiles ?? 1) : 2;
  const main = id == null || id.startsWith('main') || id === 'focus';
  return (
    <span className={`su-art${main ? ' main' : ''}`} data-n={n} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}

export function Setup(p: Props) {
  const { settings: s, step, input } = p;
  const meta = SETUP_STEPS[step - 1] ?? SETUP_STEPS[0]!;
  const [plan, setPlan] = useState<'setup' | 'demo'>('setup');
  const [err, setErr] = useState<string | null>(null);
  const sports = useLatestDraft(s.favoriteSports);
  useEffect(() => setErr(null), [step]);

  const save = async (patch: Partial<Settings>) => {
    setErr(null);
    try {
      p.onChange(await p.bridge.saveSettings(patch));
    } catch (e) {
      setErr(errText(e));
    }
  };

  // B and Esc: Skip setup on the first step, one step back after it. Settings opened over setup
  // (Menu) is a higher back layer, so B closes Settings first.
  const back = () => (step <= 1 ? p.onSkip(false) : p.onStep(step - 1));
  const next = () => {
    if (step === 1 && plan === 'demo') p.onSkip(true);
    else if (step >= SETUP_LAST) p.onFinish('home');
    else p.onStep(step + 1);
  };

  const body: Record<string, () => ReactNode> = {
    welcome: () => (
      <>
        <p className="su-lede">
          A local, ad-free multiview for every game you follow. Setup opens by itself the first time you start
          EndZone, and takes about two minutes. Every choice can be changed later in Settings, and you can
          skip any step.
        </p>
        <div className="su-row2" role="group" aria-label="How to start">
          <Choice on={plan === 'setup'} className="big" onClick={() => setPlan('setup')}>
            <b>Set it up now</b>
            <small>9 short steps: scores, sports, teams, streams, layout, news, controller</small>
          </Choice>
          <Choice on={plan === 'demo'} className="big" onClick={() => setPlan('demo')}>
            <b>Start with the demo slate</b>
            <small>Fictional games, no key. Set up later from Settings.</small>
          </Choice>
        </div>
        <InputLine input={input} display={p.display} />
      </>
    ),
    data: () => (
      <>
        <Picks
          label="Score data source"
          value={s.dataAdapter}
          options={[
            { value: 'demo', title: 'Demo', sub: 'fictional slate, no key' },
            { value: 'cfbd', title: 'CollegeFootballData', sub: 'college football · your own key' },
            { value: 'espn', title: 'ESPN site API', sub: 'personal use · college built in' },
          ]}
          onChange={(v) => {
            if (v === 'espn' && !s.espnPersonalUseAck) {
              setErr('Confirm the personal-use notice below to enable the ESPN adapter.');
              return;
            }
            void save({ dataAdapter: v });
          }}
        />
        <div className="su-box warn">
          <BigSwitch
            label="ESPN site API adapter: personal use only"
            description="It’s undocumented and the provider’s terms restrict automated access. Off by default. Turn it on to use it for your own viewing."
            checked={s.espnPersonalUseAck}
            onChange={(on) =>
              void save({
                espnPersonalUseAck: on,
                ...(on || s.dataAdapter !== 'espn' ? {} : { dataAdapter: 'demo' as const }),
              })
            }
          />
        </div>
        {s.dataAdapter === 'cfbd' && <CfbdKey bridge={p.bridge} hint={s.cfbdKeyHint} onSaved={p.onChange} />}
        <p className="su-note">
          {s.dataAdapter === 'espn'
            ? 'College football is built in. Pro football, basketball, hockey, baseball and soccer use extra scoreboards. Pick your sports next and EndZone sets those up for you.'
            : s.dataAdapter === 'cfbd'
              ? 'CollegeFootballData covers college football with your own key. Other sports need the ESPN site API.'
              : 'The demo is a fictional slate with no key. Switch to real scores here or later in Settings › Data.'}
        </p>
      </>
    ),
    sports: () => (
      <>
        <div className="su-sports">
          {favoriteGroups().map((g) => (
            <div key={g.group} className="su-sgrp" role="group" aria-label={g.group}>
              <span className="su-glabel" aria-hidden="true">
                {g.group}
              </span>
              <div className="su-chips">
                {g.sports.map((sport) => {
                  const on = sports.value.includes(sport.id);
                  const limited = LIMITED_SPORTS.has(sport.id);
                  const tag = sportTag(sport.id);
                  const shownTag = tag && tag.toLowerCase() !== sport.label.toLowerCase() ? tag : null;
                  return (
                    <Choice
                      key={sport.id}
                      on={on}
                      label={`${sport.label}${shownTag ? `, ${shownTag}` : ''}${limited ? ', limited' : ''}`}
                      onClick={() => {
                        const cur = sports.draft.current;
                        const next = cur.includes(sport.id)
                          ? cur.filter((id) => id !== sport.id)
                          : [...cur, sport.id];
                        sports.push(
                          next,
                          async (latest) => {
                            const saved = await p.bridge.saveSettings({ favoriteSports: latest });
                            return { saved, confirmed: saved.favoriteSports };
                          },
                          p.onChange,
                          (e) => setErr(errText(e)),
                        );
                      }}
                    >
                      <b>{sport.label}</b>
                      {shownTag && <small className="su-tag">{shownTag}</small>}
                      {limited && <small className="su-limited">Limited</small>}
                    </Choice>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <p className="su-cap">
          <small className="su-limited" aria-hidden="true">
            Limited
          </small>{' '}
          {LIMITED_CAPTION}
        </p>
        <div className="su-preview" aria-label="Your Live page will show">
          <span aria-hidden="true">Your Live page will show</span>
          {livePreview(sports.value).map((x) => (
            <b key={x}>{x}</b>
          ))}
        </div>
        <p className="su-note">
          {s.dataAdapter === 'espn'
            ? 'Choosing a sport adds its scoreboard for you, so there is nothing to type.'
            : 'Choosing a sport adds its scoreboard for you once the ESPN site API is on (step 2). Until then only college football has scores.'}
        </p>
      </>
    ),
    teams: () => <TeamsStep {...p} onError={setErr} />,
    streams: () => (
      <>
        <p className="su-lede sm">
          EndZone ships with no streams. Add one or more sources, or skip: a game gets a stream when you press
          Watch.
        </p>
        <div className="su-add">
          <AddBox
            bridge={p.bridge}
            empty={p.sources === 0}
            onSaved={(st) => p.onSources(st.sources.length)}
          />
        </div>
        <p className="su-note">
          {p.sources ? `${p.sources} ${p.sources === 1 ? 'stream' : 'streams'} so far. ` : ''}
          <b>{AUTHORIZED}</b>
        </p>
      </>
    ),
    layout: () => (
      <div className="su-cols">
        <section aria-labelledby="su-layout-h">
          <h3 id="su-layout-h" className="su-h3">
            Starting layout
          </h3>
          <div className="su-layouts" role="group" aria-labelledby="su-layout-h">
            <Choice on={p.layout == null} className="lay" onClick={() => p.onLayout(null)}>
              <LayoutArt id={null} />
              <b>Auto</b>
              <small>follows the games on</small>
            </Choice>
            {NAMED_LAYOUTS.map((l) => (
              <Choice key={l.id} on={p.layout === l.id} className="lay" onClick={() => p.onLayout(l.id)}>
                <LayoutArt id={l.id} />
                <b>{l.label}</b>
                <small>{l.desc}</small>
              </Choice>
            ))}
          </div>
          <p className="su-note">
            Layout groups by tile count: 1 · 4 · 6 · 8. Up to 8 tiles on desktop and Steam Deck. Android is
            capped at 4.
          </p>
        </section>
        <section aria-labelledby="su-dir-h">
          <h3 id="su-dir-h" className="su-h3">
            Director
          </h3>
          <div className="su-box">
            <BigSwitch
              label="Director auto-switch"
              description="Cuts to the best live game for you. Pinning a tile pauses it."
              checked={p.directorOn}
              onChange={p.onDirector}
            />
          </div>
          <h4 className="su-h4">When the featured game goes to break</h4>
          <Picks
            label="When the featured game goes to break"
            value={s.featuredBreakPolicy}
            options={[
              { value: 'swap_to_next_best', title: 'Swap in next-best', sub: 'cut to the best live game' },
              { value: 'hold_slate', title: 'Hold the slate', sub: '“back after break” countdown' },
            ]}
            onChange={(v) => void save({ featuredBreakPolicy: v })}
          />
          <h4 className="su-h4">Pinning a tile</h4>
          <Picks
            label="Pinning a tile"
            value={s.pinMode}
            options={[
              {
                value: 'pause_for_tile',
                title: 'Pause for that tile',
                sub: 'director keeps running elsewhere',
              },
              { value: 'turn_director_off', title: 'Director off', sub: 'everything stays put' },
            ]}
            onChange={(v) => void save({ pinMode: v })}
          />
        </section>
      </div>
    ),
    news: () => <NewsStep {...p} save={save} />,
    controller: () => <ControllerStep input={input} display={p.display} lastPress={p.lastPress} />,
    done: () => (
      <>
        <div className="su-summary">
          {setupSummary({
            settings: s,
            sources: p.sources,
            layout: p.layout,
            directorOn: p.directorOn,
          }).map((c) => (
            <div key={c.key} className="su-card">
              <small>{c.label}</small>
              <b>{c.value}</b>
              <span>Change: {c.later}</span>
            </div>
          ))}
        </div>
        <p className="su-note">
          Also in Settings, set up later: stream delay, breaks &amp; display, timing, baseball no-hit watch,
          updates.
        </p>
        <div className="su-row2 open" role="group" aria-label="Where to go">
          <button type="button" className="su-btn pri" onClick={() => p.onFinish('home')}>
            Open Live <Cap input={input} action="activate" />
          </button>
          <button type="button" className="su-btn" onClick={() => p.onFinish('watch')}>
            Open Multiview
          </button>
        </div>
      </>
    ),
  };

  return (
    <Dialog
      labelledBy="su-title"
      onClose={back}
      surface="set-screen su-screen"
      scrim={false}
      backLayer={BACK.setup}
      initialFocus=".su-main button, .su-main input, .su-main [tabindex]"
    >
      <header className="su-top">
        <span className="su-logo" aria-hidden="true">
          End<b>Zone</b>
        </span>
        <span className="su-badge">First-run setup</span>
        <button type="button" className="su-skip" onClick={() => p.onSkip(false)}>
          Skip setup
        </button>
      </header>
      <ol className="su-steps" aria-label="Setup steps">
        {SETUP_STEPS.map((x, i) => (
          <li
            key={x.id}
            className={i + 1 === step ? 'now' : i + 1 < step ? 'done' : undefined}
            aria-current={i + 1 === step ? 'step' : undefined}
          >
            <span className="n" aria-hidden="true">
              {i + 1 < step ? '✓' : String(i + 1).padStart(2, '0')}
            </span>
            {x.name}
            {i + 1 < step && <span className="sr-only">, done</span>}
          </li>
        ))}
      </ol>
      <main className="su-main" key={step}>
        <p className="su-eyebrow">{stepEyebrow(step)}</p>
        <h2 id="su-title" className="su-title">
          {meta.title}
        </h2>
        {meta.later && (
          <p className="su-later">
            Change later: <b>{meta.later}</b>
          </p>
        )}
        <div className="su-body">{body[meta.id]?.()}</div>
        {err && (
          <p className="set-err" role="alert">
            {err}
          </p>
        )}
      </main>
      <footer className="su-foot">
        <button type="button" className="su-btn" onClick={back}>
          {step <= 1 ? 'Skip setup' : 'Back'} <Cap input={input} action="back" />
        </button>
        <span className="su-count" aria-hidden="true">
          Step {stepCount(step)}
        </span>
        <button type="button" className="su-btn pri" onClick={next}>
          {step === 1 ? 'Start' : step >= SETUP_LAST ? 'Finish' : 'Next'}{' '}
          <Cap input={input} action="activate" />
        </button>
      </footer>
    </Dialog>
  );
}

function CfbdKey({
  bridge,
  hint,
  onSaved,
}: {
  bridge: Bridge;
  hint: string;
  onSaved: (s: Settings) => void;
}) {
  const [key, setKey] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="su-box">
      <label htmlFor="su-cfbd">
        <b>CollegeFootballData key</b> <small>{hint}</small>
      </label>
      <div className="su-inrow">
        <input
          id="su-cfbd"
          className="su-inp"
          type="password"
          autoComplete="off"
          placeholder="Paste your own key"
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <button
          type="button"
          className="su-btn sm pri"
          disabled={!key.trim()}
          onClick={() =>
            void bridge
              .setSecret('cfbd', key)
              .then((s) => {
                setKey('');
                onSaved(s);
              })
              .catch((e: unknown) => setErr(errText(e)))
          }
        >
          Save key
        </button>
      </div>
      {err && (
        <p className="set-err" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

function TeamsStep(p: Props & { onError: (e: string | null) => void }) {
  const [roster, setRoster] = useState<RosterTeam[]>([]);
  const { bridge } = p;
  const teams = useLatestDraft(p.settings.favoriteTeams);
  useEffect(() => {
    let live = true;
    const load = () =>
      void bridge
        .teamCatalog()
        .then((rows) => live && setRoster(rows))
        .catch(() => undefined);
    load();
    const id = window.setInterval(load, 5_000);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [bridge]);
  const saved = teams.value;
  return (
    <>
      <div className="su-teams">
        <FavoriteTeams
          games={p.games}
          roster={roster}
          saved={saved}
          onToggle={(team) => {
            const cur = teams.draft.current;
            const key = favoriteKey(team.sport, team.id);
            const has = cur.some((t) => favoriteKey(t.sport, t.id) === key);
            if (!has && cur.length >= 40) {
              p.onError('You can star up to 40 teams');
              return;
            }
            const favoriteTeams = has
              ? cur.filter((t) => favoriteKey(t.sport, t.id) !== key)
              : [...cur, team];
            teams.push(
              favoriteTeams,
              async (latest) => {
                const savedTeams = await bridge.saveSettings({ favoriteTeams: latest });
                return { saved: savedTeams, confirmed: savedTeams.favoriteTeams };
              },
              p.onChange,
              (e) => p.onError(errText(e)),
            );
          }}
        />
      </div>
      <p className="su-note">
        ★ Starred teams float to the top of Live. A team with no game today can still be starred.{' '}
        <b>
          {saved.length} {saved.length === 1 ? 'team' : 'teams'} starred.
        </b>
      </p>
      {saved.length > 0 && (
        <div className="su-preview" aria-label="Leads your Live page">
          <span aria-hidden="true">Leads your Live page</span>
          {saved.slice(0, 8).map((t) => (
            <b key={favoriteKey(t.sport, t.id)}>★ {t.abbr || t.name}</b>
          ))}
        </div>
      )}
    </>
  );
}

function NewsStep(p: Props & { save: (patch: Partial<Settings>) => Promise<void> }) {
  const feeds = p.settings.newsFeeds;
  const [notice, setNotice] = useState('');
  const addRef = useRef<HTMLDivElement>(null);
  const toggle = (feed: NewsFeedPref, on: boolean) =>
    void p.save({ newsFeeds: feeds.map((f) => (f === feed ? { ...f, enabled: on } : f)) });
  return (
    <>
      <p className="su-lede sm">
        Headlines show on Live, beside the multiview, and on the News page. Nothing is fetched until you turn
        a feed on.
      </p>
      <ul className="su-feeds" aria-label="News feeds">
        {feeds.map((f) => (
          <li key={f.id || f.url} className="su-box">
            <BigSwitch
              label={f.label}
              description={f.builtin ? 'Built in · you can turn it off' : 'Added by you'}
              checked={f.enabled}
              onChange={(on) => toggle(f, on)}
            />
          </li>
        ))}
      </ul>
      <p className="sr-only" aria-live="polite">
        {notice}
      </p>
      <div className="su-addfeed" ref={addRef}>
        <AddFeed
          now={Date.now()}
          check={(url) => p.bridge.checkFeed(url)}
          onCancel={() => {
            setNotice('Add feed cleared');
            addRef.current?.querySelector<HTMLElement>('input[type="url"]')?.focus();
          }}
          existing={(url) => feedAtAddress(feeds, url)}
          onSave={(feed) => {
            const twin = feedAtAddress(feeds, feed.url);
            if (twin) {
              setNotice(`${twin.label} is already in your feeds`);
              return;
            }
            void p.save({ newsFeeds: [...feeds, feed] });
          }}
        />
      </div>
      <p className="su-note">
        <b>Clip playlists</b> Optional. Needs your own video API key. Skip for now: Settings › News &amp;
        clips.
      </p>
    </>
  );
}

const PAD_KEY: Record<string, HintAction> = {
  Enter: 'activate',
  Escape: 'back',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

function ControllerStep({
  input,
  display,
  lastPress,
}: {
  input: InputState;
  display: DisplayMode | null;
  lastPress: PadPress | null;
}) {
  const glyphs = PAD_GLYPHS[input.family];
  const [local, setLocal] = useState<PadPress | null>(null);
  const shown = [local, lastPress].filter(Boolean).sort((a, b) => b!.at - a!.at)[0] ?? null;
  // The test box: A and B pressed here light up instead of moving on or going back. The D-pad
  // still moves focus away.
  const onKey = (e: KeyboardEvent) => {
    if (!isPadEvent(e.nativeEvent)) return;
    const action = PAD_KEY[e.key];
    if (!action) return;
    setLocal({ action, at: performance.now() });
    if (action === 'activate' || action === 'back') {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const pressedName = (a: HintAction) =>
    ['up', 'down', 'left', 'right', 'move'].includes(a) ? `D-pad ${glyphs[a]}` : glyphs[a];
  return (
    <div className="su-cols ctl">
      <section aria-label="Try your controller">
        <InputLine input={input} display={display} />
        <div
          className="su-try"
          tabIndex={0}
          role="group"
          aria-label="Try it: press any button"
          onKeyDown={onKey}
        >
          <b>Try it</b>
          <span>Press any button. It lights up here.</span>
          <output aria-live="polite">{shown ? `${pressedName(shown.action)} pressed` : 'Waiting'}</output>
        </div>
        <div className="su-ring">
          <small>Focus ring</small>
          <span className="su-ring-demo">Selected</span>
          <span>Thick on purpose. It always shows with a controller.</span>
        </div>
        <p className="su-note">In Steam Deck Game Mode the app starts fullscreen. Nothing to switch on.</p>
      </section>
      <section aria-label="Button legend">
        <table className="su-legend">
          <tbody>
            {CONTROLLER_LEGEND.map((row) => (
              <tr key={row.text}>
                <td>
                  {row.actions.map((a) => (
                    <span
                      key={a}
                      className="kcap"
                      role="img"
                      aria-label={PAD_GLYPH_NAMES[input.family][a] ?? glyphs[a]}
                    >
                      {glyphs[a]}
                    </span>
                  ))}
                </td>
                <td>{row.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
