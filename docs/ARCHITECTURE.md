# EndZone architecture

EndZone has three layers. All decisions live in a pure Rust core. A thin Tauri 2 shell does the
I/O. A React 19 UI renders snapshots and sends commands. Design records are in [`adr/`](adr/).

```
┌──────────────────────────── src/ (React 19 + TS) ─────────────────────────────┐
│  App ─ TopBar · Ticker · Stage(Tile×N, Caption) · Rail · Panels               │
│  players/ (hls.js lazy · demo canvas · provider-window note · mpv note)        │
│  bridge/  ── TauriBridge (invoke + "snapshot" events)                         │
│           └─ BrowserBridge (plays src/demo/timeline.json; dev & tests)        │
└───────────────▲──────────────────────────────────────────┬────────────────────┘
       UiSnapshot, then patches (≈1/s)               Command / settings / sources
┌───────────────┴────────── src-tauri/ (Tauri 2 shell) ────▼────────────────────┐
│  lib.rs      commands, provider windows, opener, polling thread, smoke exit   │
│  runtime.rs  demo ↔ live mode, engine ownership, jobs → ingest, toasts        │
│  outbox.rs   what the page has, and the patch that brings it up to date       │
│  settings.rs JSON store in the OS app-config dir (0600, atomic, key hints)   │
│  net.rs      executes HttpRequest descriptors (reqwest, rustls, timeouts)     │
│  logos.rs    team-logo disk cache (https → app cache) + ezlogo: scheme        │
│  mobile.rs   Android: media + OCR plugins (Kotlin, gen/android), mobile_media │
│  ocr.rs      scorebug text: Windows OCR · Vision · ML Kit (Android) · none    │
└───────────────▲──────────────────────────────────────────┬────────────────────┘
       HttpRequest descriptors / parsed models        bodies (String)
┌───────────────┴────────── crates/endzone-core (pure Rust) ▼───────────────────┐
│  data/      ESPN adapter (opt-in, every sport), slate, polling budget         │
│  fight.rs   an MMA card as one game: bouts, the feed's words, the roll-up     │
│  breaks/    hybrid break FSM + scorebug matcher (NCC, black/silence)          │
│  director/  situations → FeatureScore → filter/rank/hysteresis → captions     │
│  ranking/   top games: global score (15 s cache) + the user → a place each    │
│  engine.rs  one tick: data → breaks → director → UiSnapshot                   │
│  patch.rs   what changed between two snapshots                                │
│  session.rs prefs → EngineConfig, sources ↔ tiles, LivePoller, civil date    │
│  sources/   URL rules, add-on client, tuner/M3U, auto-match, mpv args         │
│  media.rs   clip rows from the video API (embed / link-out)                   │
│  clips/     clip channels: presets, addresses, public feeds, schedule, mix    │
│  news/      feeds: parse, sanitize, dedup, rank, store, schedule; built-ins   │
│  detail.rs  ESPN summary → box score, leaders, scoring timeline               │
│  timeline.rs   today's moments, from every game on the slate; the day summary │
│  matchup.rs records, results, line, weather, injuries before a game           │
│  sim.rs · demo.rs · replay/   deterministic slate, demo driver, eval harness  │
└───────────────────────────────────────────────────────────────────────────────┘
```

## The core (no I/O)

`endzone-core` depends only on `serde`, `serde_json`, `thiserror` and `quick-xml` (default features off; RSS/Atom parsing, added 2026-12-10 by ADR-015). It never opens a socket,
reads a file outside tests, or reads the clock. Time is passed in as `Millis`.

- **Adapters** (`data::DataAdapter`) build `HttpRequest` descriptors and parse response bodies.
  Sensitive values (the video-platform key, stream headers) are a `Secret` with a redacted `Debug`
  and `Display`, so they can't leak through logs or panics.
- **Polling cadence** (`data::budget::PollPlanner`): one scoreboard call per board on the user's
  interval covers its games. Play-by-play and win probability are fetched only for high-leverage games (featured, red
  zone, a power play in a close game, close and late, just scored in the last 2 min, or a director FeatureScore ≥ 50), capped
  at 3 games. Football has play-by-play; hockey has it while the board does not rule out a power
  play. ESPN does not charge for calls, so the intervals do not stretch. Both intervals are Settings →
  Timing values (5–120 s, `BudgetConfig::SCOREBOARD_INTERVAL` / `PLAYS_INTERVAL`), applied to
  the running poller. A 401, 403 or 429 still backs off and retries. From local midnight to 06:00
  the one-day boards (all but football and MMA) are also read for the previous date, and after that
  while a game on them is still going (`PollTarget::PreviousDay`, ez-024). UFC and PFL have a board each
  (`model::Board`). Theirs is five weeks long, so it is read every 10 minutes, and in every round from
  30 minutes before a card until it is over.
- **Engine** (`engine::Engine`): ingest scoreboard, plays and win probability, then `tick(now)`.
  A tick runs the break detector per tile, then the director, gives each game its place in the
  top-game order, and returns a `UiSnapshot`. That snapshot is the whole UI state: games, tiles,
  caption, dwell, the director's score list, toasts, news and clips. Live mode, demo mode and
  replay all drive this same type (ADR-009).
- **Director** (ADR-010, which supersedes ADR-006, amended by ADR-011). Each tile gets a
  `FeatureScore` (SPEC v1.1):

  ```
  (SituationScore × SportBaseWeight × PlayoffMultiplier × LivenessMultiplier × ContentType)
    + UserTeamBonus + UserSportBonus + AnticipationBonus + RecentSwingBonus + UpsetOrRankedBonus
  ```

  - `director/config.rs` holds every tunable with its spec default; nothing else has numbers.
  - `director/situations.rs` evaluates each sport's triggers on the P1–P9 tiers (sudden-death
    decider 100, final two minutes one score 85, late high leverage 70, overtime 55, big single
    play 45, power play 35, no-hit watch 25–40, close and late 15–35, upset / ranked 10–20;
    football goal to go and 4th down 45, red zone 35; baseball high leverage and tying run up
    35), close / late, and the sticky garbage line. SituationScore is the top trigger, plus 10%
    of the other triggers it doesn't subsume (cap 10), plus win-probability tension (up to 15)
    and leverage index points (up to 20). Scoring chances are off on the dead ball after a score
    or try.
  - Multipliers: favourite sport 1.3 / 1.15, postseason 1.6 / elimination 2.2 / clinch 2.5,
    garbage time 0.1, and content type: live 1.0, highlight 0.55, unknown 0.75, commercial or
    studio excluded. Bonuses: favourite team 20 + 15 close and late or + 10 trailing in a big
    spot (cap 50), recent swing 10–15, upset or ranked 10, and an imminent bonus for a scoring
    chance (goal to go 10, red zone 5, runner in scoring position 6, close and late 4; ADR-011)
    that raises priority without touching the barrier.
  - Lookahead (`AnticipationBonus`): the director reads the data ahead of each stream's delay.
    A P1–P3 moment the stream hasn't shown yet adds 50 / 40 / 30 when it lands within 60 s,
    fading to 0 at 120 s; a game about to enter a trigger window adds 10. A cut the lookahead
    drove is flagged preemptive and toasts "Switched early to … — … coming up on this stream".
  - Filter and rank: FeatureScore ≥ 10 unless a favourite plays; garbage time only for a
    favourite with no clean game left; ties go to leverage, then the game that ends sooner,
    then the user bonus, then live over highlight. If nothing passes, the favourite, then the
    closest game, then the wildest one.
  - Hysteresis: a challenger must beat the featured score by stickiness 10 + margin 12 right after
    a cut. From 15 s on that eases to 4 points at 45 s, and the game a cut just left needs all 22
    for 90 s (ADR-010 update 2026-12-31, ez-082). Every one of these points is multiplied by the
    user's multiplier on the featured game (ez-085). The bar drops to 0 when the featured game enters garbage time, its moment ends, or its picture
    degrades. The featured game keeps the higher of what its stream shows and what is about to
    arrive, so it is never dropped before the moment is on screen. A moment that ended in the
    data before the stream showed it keeps its score until the stream catches up, and the
    garbage / moment-ended waivers wait for it. The must-feature override holds the user's
    close-and-late game; only another must-feature game can take over.
  - Content type (ADR-011): the watermark reader (`breaks/watermark.rs`) reads REPLAY /
    HIGHLIGHT / LIVE tags and the network mark learned while the scorebug is up, solid or
    see-through (`breaks/watermark/see_through.rs`), with confidence and hysteresis. A tag decides (a replay with the scorebug kept up is a highlight); otherwise
    the scorebug is live play, the network mark without it a highlight, and neither a
    commercial. A provider window or embed is unknown. A change of class must hold 1.5 s (a
    commercial from the break detector applies at once). A replay on the featured game waives
    the barrier only after 8 s, and a challenger must also be within the barrier of its
    live-picture score, so a replay never costs two cuts.
  - Big moments (ADR-011, `director/moments.rs`): a touchdown, field goal, safety, goal, home
    run, run or lead-changing basket in the score log is a moment with a tier. The log has every
    score of a sport with no play-by-play, also two within a minute (ez-075). Football also
    cuts to interceptions, fumbles, blocked kicks, turnovers on downs, 4th-down stops, big
    sacks and explosive plays; baseball to a triple play; soccer to a red card (ez-048). The cut is
    scheduled for 15 s before the play starts on the tile's stream, and at least 10 (ez-082): the
    snap, or the earliest start the boards allow, plus the tile's stream delay (its
    own, else Settings → Timing's default stream delay). It preempts the hysteresis. A play the
    feed has later than that is cut to at once, up to 30 s after it aired. Guards: pin, director off and a recent click
    make it a suggestion, the target must be cut-eligible, a hold lets only a stronger tier
    through, and a featured decisive spot yields only to a decisive moment. The game is then
    held for the big-moment hold (15 s, Settings → Timing), longer while its stream shows the
    replay (up to 20 s).
  - Waiting for play to stop (ez-058, `director/stoppage.rs`): an ordinary FeatureScore cut is held
    while a play runs on the featured stream, for `max_wait_ms` (25 s) at most. Stopped is read
    as of what the stream shows: a break, a replay, a score less than 30 s old, a picture clock
    that has stood still for 3 s, 8 to 24 s after a football snap, or a board whose last play is a
    whistle. Where nothing says, as in soccer, the cut goes at once. Big moments, breaks, a
    degraded picture, a fight that starts again and a target already in its final two minutes
    never wait, and a wait ends early when the reason for the cut is about to air, or
    15 s before a snap that could decide the other game (ez-082). The
    snapshot's dwell label says "switching when play stops"; no screen draws that label today.
  - Safeguards: a tile in BREAK is never featured, and the director never cuts to a tile in
    LIKELY break. A featured tile in LIKELY break is left once its stream delay has passed. The
    hold-slate policy sits through a break but leaves a game that is over. A
    score in the data stays on screen until the featured stream has shown it (+6 s), and the
    featured game's own big moment until it has aired plus the big-moment hold. Captions
    are deterministic, print numbers from data only (win probability only from the feed) and
    keep the headline to 70 characters or fewer.
  - Missing inputs are named stubs (ADR-010): leverage index (approximated), win probability
    when the feed has none (estimated, tension only), series stakes, onside kicks. The
    watermark detector (ADR-011) and hockey strength (ez-059) are no longer stubs: a power play is the
    flag of the game's situation resource, and a 5-on-3 and an empty net are the players on the
    ice in its summary (`data/espn/hockey.rs`).
- **Top-game ranking** (`ranking/`, ADR-017): which games Home shows first, with every sport on
  one 0 to 1 scale. The director picks the featured tile; this orders the day's games.
  - Global score, kept for 15 s: excitement (how close, how late, the sport's special moments),
    stakes (stage, poll ranks, an upset) and freshness (live, starting soon, just over).
  - On every snapshot: the best 50 games plus the user's own, weighed by followed leagues and
    favorite teams, with long runs of a league the user does not follow broken up (live, upcoming
    and final games each have their own runs). The result is `GameView.topRank`.
  - A game its sport's boards dropped more than 10 minutes ago has no place (`Slate::off_board`).
  - `ranking/feed.rs` fills the inputs from the board the stream is showing, so the order never
    gives a score away. `ranking/ranking.json` holds every number.
- **Break detector** (ADR-007). It is a per-tile LIVE → LIKELY → BREAK state machine. Inputs:
  - stoppage priors from the play feed
  - "no snap" timers
  - optional scorebug template matching (normalised cross-correlation), black-frame and
    silence checks

  It mutes only at confidence ≥ 0.6, and an unknown cause never mutes. On a decoded tile the
  scorebug decides: 3 missing samples confirm a break after a strong stoppage, and 7 after a
  weak one (prior below 0.75), so replays don't mute. A REPLAY, HIGHLIGHT or LIVE tag on screen
  (ADR-011) keeps a missing scorebug from counting at all. The picture is sampled every
  commercial-check interval (Settings → Timing, 0.25–5 s, `BreakConfig::check_interval_ms`);
  a frame that arrives early is dropped. Each tick the decoded tiles are ranked by
  FeatureScore (`director::sampling`): the upper half (rounded up) samples at that interval, the
  lower half at twice it (`DirectorConfig::sampling`, a 5-point hysteresis so a game near the
  cut does not flip). The featured, pinned and heard tiles always sample at the full rate. The
  interval rides on each tile as `sampleMs`, and the engine's frame gate uses the same value. A
  commercial call needs the same count of misses, so on the lower half it takes about twice as
  long (measured 8 s → 15 s at the 1 s default). A game in a commercial scores low, so unless it
  is featured or heard it usually samples at the reduced rate until it is back, and its return is
  seen in about 4 s instead of 2 s. Bounds counted in sample intervals use the tile's own
  interval: its watermark state goes stale after three of them, and a return's owed picture
  check is waived after three with no sample. Sampling pauses while the app is hidden or its window
  is minimized (the page's `visibilitychange`, and the desktop shell's `window-away` event,
  since not every webview reports a minimized window). The first sample after a gap of six
  intervals (at least 10 s) restarts the scorebug counts, the picture watch's frame-in-a-row
  counts and the watermark smoothing, so a call after the window comes back is made on fresh samples; the
  break state and what was learned about the stream stay (ez-006). A Windows PC with no OCR
  language installed has no system text engine; its frames go to the built-in reader (it looks
  for the engine again after a minute) instead of being skipped. A build with no system text
  engine at all (Linux, the Steam Deck) says so in the settings view (`systemText: false`), and
  its samples skip the large OCR bands nothing would read. Countdowns use pod
  lengths: 2:00, 2:30 after a score or at the 2:00 mark, 2:45 at a quarter end, 18:00 at
  halftime. They show "Back any moment" instead of going negative.   User overrides (B "It's
  back", N "Not a break") are recorded as labelled examples. The same Reset scorebug action as
  the tile menu also runs after more than five minutes of commercial that is not a period break,
  and when a live picture has been watched for a full five minutes with fewer than five
  successful clock reads (ez-046). Both timers clear on reset, a game or source switch, or a
  break. The clock-read reset does not run when the picture has no text read, or when samples
  stop arriving.
- **Baseball** (scoreboard-only; ADR-005/006/007). A user-typed "baseball" row on the
  ESPN-style adapter tags those boards `Sport::Baseball`. The board then carries
  `Game.baseball`: half (top/middle/bottom/end), outs, count, runners, pitcher id, hits/errors
  and doubleheader number. Status adds `Delayed` and `Postponed`. There is no play feed: the
  slate turns consecutive boards into pitch "snaps" and `SlateEvent::Cue`s (half-inning end,
  pitching change, review, mound visit), and keeps the board's win probability as history.
  - Director: baseball's triggers are a walk-off chance (P1), leverage index ≥ 2.0 with the
    tying run up late (P3), extra innings (P4), high leverage (LI ≥ 2.0) and the tying run up
    from the 7th (35 each), no-hit and perfect-game bids from the 6th (P7, always on) and close
    and late (the 7th on; a one-run game, a save-situation lead in the 9th, or the tying run on
    deck, at bat or on base). The leverage index is approximated from the base/out state. Captions use
    inning, outs, runners and count.
  - Breaks: a half-inning end (prior 0.95, pod 2:15, called after 20 s with no pitch on a
    data-only tile) is a commercial. A mid-inning pitching change is not a stoppage (ez-089); a
    commercial the picture shows then is still called. A review
    is an on-air hold that never mutes, a mound visit is not a stoppage, a weather delay is
    `BreakState::Delay` ("Back when play resumes"), and a postponement is handled like a final
    (final card; the user decides).
- **MMA cards** (`fight.rs`, `data/espn/mma.rs`, ADR-018). A UFC or PFL card is one `Game` that carries
  its bouts (`Game.fight_card`), so a tile, a stream and the pre-start gate are the whole card's.
  - Its status, round and clock come from the bouts (`FightCard::roll_up`): in play while one is on or
    its fighters come out, `Intermission` between two, final once the main event has a result.
  - What the feed calls things is matched only in `fight.rs`. No live card has been captured yet:
    `docs/ESPN_DATA.md` says what is expected and where to correct it.
  - Director: a bout is scored by its round, its place on the card, a title and a knockdown
    (`FightRules`). The featured card is held for the finish and 30 s more, then left. It returns at the
    next Round Start on its stream, past the usual switch barrier (`left_for_gap`).
  - Picture: a fight's clock is up only in a round, so its absence never means a replay or a commercial
    (`Sport::scorebug_stays_up`, `in_play_commercials`), and it does not set the stream delay
    (`has_game_clock`).
  - Matching: a title names a card by its name, its main event or both fighters of a bout
    (`matching::card_rank`). One surname alone is not enough.
- **Health** (`health.rs`): data-feed health. It classifies failed requests (offline,
  timeout, rate limited, refused key, server or parse error) and backs off polling: 15 s
  doubling to 5 min for outages, `Retry-After` or 1 min doubling to 10 min for rate limits, and
  no polling after a refused key until the user retries or changes it. It also produces the
  status line in the snapshot (`dataStatus`), which says what happened, how old the scores on
  screen are, when the next try is, and the recovery (Retry now / Open settings). Empty states
  get a line too: "No games today" and "Streams only". Bad stream URLs show a "Stream won't
  play" overlay on the tile, with Retry and Sources buttons.
- **Source entries** (`sources/entries.rs`, ADR-014). `SourceList.entries` is the user's ranked
  list: one entry per playlist, add-on, stream link or antenna tuner, each owning its channels
  (the per-channel `Source` rows are unchanged). Order is the fallback order:
  `fallback_order` puts the game's pin first, then walks enabled entries by rank, skipping paused
  entries, hidden channels and groups switched off; the runtime's `try_mirror` follows it and keeps
  the 10-minute failure memory. `ensure_entries` migrates older settings (per-channel sources and
  `savedAddons`) into entries and is idempotent. `sources/detect.rs` works out what was pasted or
  dropped (M3U text, playlist link, add-on manifest or add-on install link, stream link, tuner address)
  and previews it; `sources/check.rs` turns a Check or Test probe into a reason and next step and
  compares an add-on's manifest version.
- **Session** (`session.rs`): preferences in the UI's `Settings` shape. They are sanitised, and
  the ESPN adapter stays off until its personal-use notice is acknowledged. This module also
  handles:
  - source-to-tile assignment (up to 8 tiles)
  - source removal with a 10-second undo window (`remove_entry` / `restore_entry`, injected
    clock)
  - auto-mapping by broadcast hint, with manual mapping winning
  - `LivePoller`, which turns the budget plan into jobs and feeds parsed bodies back into the
    engine

## The shell

`src-tauri` wires the core to the OS.

- **Mode.** The app runs **demo** until the user adds a stream or configures a data adapter
  (ESPN plus the acknowledgement). Demo is the deterministic simulator
  (seed 7, a 30-minute loop, 7 fictional games). Live mode has three cases:
  - Live data with no streams shows 4 data-only tiles.
  - Streams with no data show the tiles plus a toast that points to Settings.
  - Live tiles currently run **data-only** break detection, because the scorebug matcher has no
    frame sampler from the players yet.
- **State first (ez-040).** `startup.rs` is a plugin whose setup hook manages `AppState` and `DisplayState`.
  Tauri builds the windows between the plugins' hooks and the app's `.setup()`, so state managed in `.setup()`
  can be missing when the page's first command arrives, and on Android it was. The page asks for its settings
  until it has them (`src/lib/loadSettings.ts`). The window waits for that hook, so it does no slow work: the
  demo engine is made in demo mode only, and the picture downloaders with their first picture (ez-039).
- **Loop.** A background thread asks the runtime for due jobs every `min(commercial check, 1 s)`
  (Settings → Timing). Each request runs on its own short-lived thread. Then it ticks the engine and emits a `snapshot` event.
  A picture sample (`observe_frame`) ticks the engine too, but its snapshot is emitted only
  when the tick changed something the viewer acts on (`UiSnapshot::decisions_differ`: a break
  call, a mute, a cut, a toast, the phone's screens); an early or quiet sample emits nothing,
  and the loop's next pass carries the clock text (ez-006).
  The page gets the whole snapshot once (`get_snapshot`) and a patch with every event after that (`outbox.rs`,
  ez-039; the rules are in [`PERFORMANCE.md`](PERFORMANCE.md)).
  Errors become rate-limited toasts (`ToastKind::Error`) with the key scrubbed. Bodies are capped at 8 MB, and
  requests time out after 12 s.
- **Commands** mirror `src/bridge/types.ts` and the phone bridge (50, the `COMMANDS` list in
  `build.rs`):
  - `get_snapshot`, `engine_command` (a tagged enum; includes the phone's slot commands)
  - `get_settings`, `save_settings`, `set_secret`, `retry_data`
  - `list_sources`, `source_count` (what the page asks every few seconds), `read_manifest`,
    `add_addon_stream`, `remove_source`,
    `assign_source`, `try_mirror`, `find_another_stream`
  - Settings › Sources (ADR-014): `detect_source`, `save_source`, `edit_source`,
    `remove_source_entry`, `undo_remove_source`, `list_channels`, `check_source`,
    `refresh_source`, `find_streams`, `test_stream`, `pin_stream`, `addon_details`
  - `watch_game`, `list_linear_channels` (the list only when it is not the one the page has),
    `watch_channel`
  - `get_news`, `get_feeds`, `check_feed`, `refresh_news`, `open_news`, `game_detail`
  - `get_clip_sources`, `check_clip_source` (Settings › News & clips › Clip channels)
  - `team_catalog` (league teams for Favorites, including ones with no game on this date)
  - `open_external`, `open_provider_window` (desktop only)
  - `save_state_now` (desktop only; the updater saves the learned state before an install or
    relaunch exits the app)
  - `get_display_mode` (desktop only; Steam Deck, ez-002: Game Mode
    detection, the `--fullscreen` flag, the main window's fullscreen; see docs/STEAM_DECK.md)
  - `window_mode` (desktop only; app fullscreen: read the frame, enter or leave OS
    fullscreen, restore the previous frame. Game fullscreen enters with the layout and
    leaves only a window this session fullscreened. Not a general window API)
  - `keep_awake` (desktop only; keep the display on or let it go, see "The screen stays on" below)
  - `mobile_media` (Android only)
  - `android_check_app_update`, `android_download_app_update`, `android_install_app_update`,
    `android_can_install_packages`, `android_open_install_permission_settings` (Android only;
    the in-app APK updater, see Updates below)
- **Controllers** (desktop only, `src-tauri/src/gamepad.rs`): a thread reads every controller
  with gilrs and emits the `pads` event, standard-layout snapshots built by
  `endzone-core/src/gamepad.rs` (`PadHub`: button and axis mapping, Y flipped to up-negative, hat
  D-pads and trigger axes, a tap inside one batch sent pressed then released). The UI merges them
  with the webview's Gamepad API (`src/lib/input`, docs/CONTROLLER.md).
- **Settings store.** `settings.json` lives in the OS app-config dir. It is written atomically,
  is owner-only on Unix, and keys are returned to the UI only as hints ("set (…7f2a)").
- **Provider windows** are separate webview windows that load the service's own page. The
  capability file grants IPC to the `main` window only, so remote pages can't call commands. No
  frames are captured from them.
- **ACL.** `build.rs` declares the commands above, so Tauri's ACL covers them. Five
  capabilities, all for `main` only: `default.json` (every platform) grants the shared commands
  plus event listen/unlisten; `desktop.json` adds `open_provider_window`, `save_state_now`,
  `get_display_mode`, `window_mode` (app fullscreen), `keep_awake` and the desktop updater's
  `updater:default` and `process:default` on Linux, macOS and Windows; `mobile.json`
  adds `mobile_media` and the five Android update commands on Android;
  `titlebar-windows.json` and `titlebar-macos.json` grant only the caption-button and
  drag commands the custom title bar uses (Windows buttons, macOS drag). Linux is not
  granted them. Nothing else is granted.
- **CSP**:
  - scripts and styles: self only
  - images: self, `data:`, `blob:` and the local `ezlogo:` and `ezimg:` caches only (no remote hosts)
  - media and connect: http(s), for the user's own streams
  - frames: the privacy-enhanced video embed host only
  - `base-uri`, `form-action` and `frame-ancestors`: `'none'`
  - Full policy and audit: [`SECURITY.md`](SECURITY.md).

## The UI

- **Drawing.** `App` renders on every snapshot; a page, tile or card draws when something it shows changed.
  How that is kept, and how to measure it: [`PERFORMANCE.md`](PERFORMANCE.md) (ez-039).
- **Theme.** `src/theme/tokens.css` holds the tokens (ADR-008). The app runs the Floodlight v3
  set (`[data-theme='floodlight']`, layout in `src/styles/floodlight.css` and `settings.css`)
  over the Control Room defaults. Components use CSS custom properties only, so another look is
  a new token set. Fonts are bundled under `src/assets/fonts/` (SIL OFL).
  Every button has a hover effect. The ones without a rule of their own get it from
  `src/styles/hover.css`, and the phone's from the end of `mobile.css`, both only where the pointer
  can hover, so a tap leaves nothing lit. `src/styles/hover.test.tsx` fails for a button that no
  rule covers (ez-034).
- **Live.** One filter bar, the hero (ranked names, score, clock and the game's buttons beside the two teams'
  art — the hero, with the team logos, score and clock — its numbers extending the same card from a tab under the card, with the card opening and closing in motion), then Your teams, Recommended today, Headlines, On the multiview, Clips,
  all games and the channels (`LIVE_SECTION_ORDER`). The filter bar drives
  the hero, the channels, Recommended today and the games. The hero is the featured tile's game
  while that tile plays a stream, else the core's top game, else, with nothing on, the best game of
  the next day that has any, with its matchup (ez-023); Recommended today follows the same order
  (`GameView.topRank`, ADR-017).
  The director's order is not shown as a score.
- **Channel cards (ez-030).** `live/ChannelCard.tsx` is the one card for the desktop's grid and the phone's
  two columns; `src/styles/channels.css` and the `--chn-*` tokens are its look. `channelLight` makes the
  light's hue from the channel's name. `useChannelTiles` says which channel is on a tile: by the name
  its stream was saved under, compared as the core does (`saved_source_id`), or by the source the card
  opened. Multiview opens a channel through `watch_channel` like Watch, without featuring it or leaving
  Live, so the shell's pre-start check (ez-035) covers both. `useFitNames` makes long names smaller on
  the phone.
- **Recommended today (ez-021).** `dayLists` (`src/lib/dayLists.ts`) splits today's board into On now
  (every live status) and the later parts of the day by local start time. Inside each part the
  core's `topRank` order stands, with NFL games ahead of every other league (ez-052). Hours, titles
  and caps are in `src/lib/liveConfig.ts`. A favorite team's game is never cut by the cap: it takes the
  place of the last game that is not one, in its own place in the order, and only more favorites than
  the cap make a list longer (`withinCap`, ez-078). The page, the followed list and the multiview's
  picker all read `dayLists`, so they show the same games. The day ends
  at 06:00 local, as the core's midnight carry-over does. Finals, postponed games and `offBoard`
  games are left out, and an empty part is hidden. With no start time, a game is under Time TBD,
  except football: its board is a week, so the game may be on another day and is not listed.
- **Clip channels (ez-028).** `clips/` in the core reads YouTube channels and playlists without a key,
  from their public feeds (`youtube.com/feeds/videos.xml`). `presets.rs` has the channels a new install
  starts with and the ones Settings suggests. `ClipBook` reads each one every 15 minutes in live mode, at
  most four per pass, and not while the phone app is in the background. A failed read waits 1 minute,
  doubling to 15, or as long as the server asks. With the user's video API key it asks the API instead,
  key in a header, and `media.rs` reads the answer; if the API refuses, the public feed is read right
  away and a message says so. Live gets up to 12 clips: the 3 newest of each channel first, so one busy
  channel doesn't fill the list, then the newest of the rest. Shorts in a channel's public feed are left
  out when it has full videos. Settings › News & clips (`src/components/settings/ClipSources.tsx`, the
  same on both apps) lists, renames, switches, edits and removes them.
- **Clips (ez-022).** Only rows with a valid video id are kept. `clipStrip` (`src/lib/clips.ts`) decides
  what Live shows: cards, a note that nothing came yet, or no section. Each snapshot links a clip to
  today's game from its title (`news::relevance::game_for_title`, ez-060): the same team-name rules as
  a headline, plus a fight card's event name. The UI trusts that `gameId` and does not rematch
  titles. Live's Clips chips, on the desktop and the phone, then keep All, My teams, or games
  On the wall. `ClipPlayer` (`src/components/clips/`, a dialog
  on the desktop, `ClipSheet` on the phone) plays one clip in the privacy-enhanced YouTube embed. The
  content policy does not allow YouTube's own player script, so `src/lib/clipPlayer.ts` exchanges the
  same `postMessage` messages with the frame: state, errors, play, pause and volume. No answer for 20 s
  counts as a failure. A failed clip shows the reason and Open in browser in place of the frame. While
  a clip is open the apps pass `masterMuted` to the live tiles; the saved mute does not change.
- **Clip pictures (ez-036).** `Clip.image` in the core is the entry's `media:thumbnail`, when that is the
  video's own picture on a YouTube image host (`media::feed_picture`), else `hqdefault.jpg` by video id
  (`media::video_picture`). `Runtime::tick` swaps the address for the shell's `ezimg:` copy, or for nothing
  until it has one, through the same cache, limits and mobile-data setting as news pictures. `ClipArt`
  crops it to 16:9, which cuts off the bars YouTube puts above and below. Until it has loaded, when it
  fails and in the demo, the card shows the news thumbnail painter's art.
- **MMA on the screen (ez-038).** `src/lib/fightCard.ts` has the words and says which two fighters to
  draw (`sidesNow`): the bout that is on, and the main event before and after. A place that shows a score
  for a team game shows the round and the clock. `components/live/FightCard.tsx` draws the bouts, by part
  of the card, for the Live hero and the game page on both apps, with a star for each fighter. UFC and PFL
  are the conference chips of one MMA section. In a browser, `?mma=round` puts a made-up card on the
  demo board (`CARD_MOMENTS` in `src/bridge/demoCard.ts` lists the other moments).
- **Live search (ez-062).** The Live page has a search box (`/` focuses it, Escape clears it) that
  filters today's live, upcoming, and final games and fight cards by team name, school, abbreviation,
  league, sport, and event words such as a bowl or a card's name (`src/lib/liveFilters.ts`). The hero
  and Your teams follow the same query.
- **Home by league (Blitz ez-009).** Group by League (desktop default) puts ★ Your teams first, then
  one section per league in `LEAGUE_ORDER` (`src/lib/sportTabs.ts`). A league's name is the one
  its feed sent (`GameView.league`, from the ESPN scoreboard's league abbreviation), else
  `LEAGUE_FALLBACK_NAMES` (`src/lib/liveConfig.ts`). Followed leagues (`followedTabs`: favorite
  sports and extra scoreboards, plus the college board while no sport is picked, as that is what
  the ESPN adapter polls) with no games today show an "off" chip and a collapsed strip.
- **Group by Day (ez-070).** `src/lib/groupGames.ts` groups All games by local day (`localDay`, `dayLabel` in
  `src/lib/format.ts`): today and the days ahead, then Time TBD, then the days before today. A game that is on
  belongs to today, and so does a final with no start time. Day is offered while the whole board, before any
  filter, has games on more than one day (`hasManyDays`). On a one-day board a saved Day shows Start time
  (`shownGroup`). In a browser, `?slate=week` puts made-up games on the days around today.
- **The Moments timeline (ez-056).** `timeline::DayLog` in the core keeps the big moments of every game on the
  slate, not only those on tiles: what `director/moments.rs` finds, and a fight card's knockdowns and finishes.
  `Engine::tick` updates it from the games as the screen shows them (`Shown`), so a moment of a delayed stream is
  listed when the stream gets there, and a score when the score on screen has it. An overturned score leaves the
  list. The board's text and the play-by-play of one play are one entry. It is one local day's list, at most 240
  entries. The next day starts with that day's first game, not at midnight. It is `UiSnapshot.moments`, and
  `patch.rs` sends only new entries. A settings rebuild keeps it; it is not saved, so a restart starts a new one.
  Desktop: Catch me up beside the headlines and All moments open the panel (`components/moments/`), and
  the side panel and What you missed on Live have the newest few. Phone: `MomentsSheet`, from Live and from the
  multiview's Controls. A row can put its game on the multiview (`play`, `showMoment`) or open its game page at
  the scoring plays (`atPlays`). The words are in `src/lib/moments.ts`; the preview's made-up rows are in
  `src/bridge/demoMoments.ts`.
- **The day summary (ez-065).** `timeline/summary.rs` sums the log's day up once none of its games is on or still
  to come, and it has looked that way for a minute. `DayLog` notes each game's course as its boards go by. A swing
  is a win by a side that had a 15% chance or less while it was behind, by the feed's win probability, or by
  `inputs::home_wp`'s estimate when the feed's is from before a score. An estimate is never shown as a number. An
  upset is a win at or under `UpsetConfig::underdog_max_pregame_wp` before the game, or by an unranked team over
  a ranked one. Favorites are in the user's order; a starred fighter has their bout. It is
  `UiSnapshot.daySummary`, absent while there is nothing to tell. It leaves when the next day's first game starts.
  It is first under the top event on Live, above the list in the Moments panel and sheet, and behind Day summary on
  the empty multiview. The sentences are in `src/lib/daySummary.ts`. In a browser, `?wrap=1` ends the day.
- **Picture per tile (ez-071).** `src/lib/picture.ts` saves one default and a picture for each stream that was
  given one (`endzone.picture`: `mode` and `bySource`, the shape it always had). A tile without its own follows
  the default, also while it is on screen (`usePictures`). A pick changes only its stream; Set as default is the
  one thing that changes the default. Until it is set, the desktop fills its tiles and the phone fits them;
  the desktop's Side by side fits them too (ez-083), which is never saved.
- **Live's look (ez-067, Broadcast Slash).** `src/theme/slash.css` has every value of the locked design as a
  `--sl-*` token, with the solid fallback beside it. `src/styles/slash.css` draws the desktop's Live page and
  the top bar, ticker and side panel; `src/styles/slashPhone.css` draws the phone's Live, chrome and tabs. Both
  load after `cards.css` and share its long prefix. A tray or a card does not clip itself, because that would
  cut its focus ring: its glass is a `::before` with the two corners cut. The textures are small pictures and
  gradients, never filters. A group of filter chips has one `Glider`, which `useGlide` places with custom
  properties; the stylesheet moves it with a transform. The sections come in through one CSS animation when
  they are first drawn, so a new score starts nothing again. The hero's field, win probability and box score
  extend the same card (`HeroNumbers`) from a tab under the banner, closed until it is asked for, or open
  before the game starts. The clock and the pause lines (break, halftime, intermission) stay out of them.
  Headlines on the desktop's Live are cards beside the News page's generated picture; the phone's keep a
  round mark. A clip's card is half as wide as a game's.
- **Backgrounds.** Live has two floodlight beams and a patch of dots (`Floodlights`, ez-067): one still picture.
  The game page and the phone's News, Manage feeds and Settings have the dynamic background of ez-026, in
  inline SVG and CSS. `src/lib/backdrop.ts` has its rules and no DOM: a game gives a scene (sport, slate state,
  two edge colours), and `showScene` keeps it to two layers. `src/components/Backdrop.tsx` fades a new scene
  in over the old one, which is hidden once it is covered. `BackdropArt.tsx` draws
  the three planes. The strengths are in `src/styles/backdrop.css`, the colours are the `--bgd-*`
  tokens, and the reduced-motion rules are in `app.css`, which loads after it. The scroll position
  (`--scroll`) is on the sport layers only and stops at the planes, because the browser draws
  anything with a gradient or the grain again when it inherits a new one. `glowColor` changes a
  team's colour in two cases: a dark one is brightened until it shows, and white is toned down so
  small text keeps 4.5:1. The phone's pages have no game of their own, so `steadyScene`
  (`src/mobile/lib/scene.ts`) gives them the picture of Live's top event, or of the sport picked in News
  (`PageBackdrop`, with a little more scrim for their small text). The phone's battery
  saver (`NativeState.powerSave`) keeps it still, as reduced motion does. `Settings.dynamicBackground`
  (core `Prefs::dynamic_background`, on by default) turns both off, and then nothing of them is rendered.
- **Cards over the background (ez-041, Hybrid CB).** Nothing is read straight off the dynamic background.
  A section's name and the words at its right are opaque slanted nameplates. Each section's content
  (game rails, grids, lists, empty states) sits on a frosted glass panel (`--ez-panel-bg`,
  about 68%), and the cards on that panel use the same transparency with a lighter tint
  (`--ez-card-lift`) so their rim still reads. The top nav, and the Live filters once they stick,
  use that same card frost (`--ez-card-bg`, `--ez-card-blur`). The Multiview side panel is chrome: its groups sit
  on the drawer, with no frosted card around them. Desktop Settings (`.set-stage`) has no panel or cards
  either: its groups sit on the page and its lists are rows between thin lines. The locked values are the `--ez-*` tokens in `src/theme/cards.css`;
  `src/styles/cards.css` draws with them, for
  both UIs. `applyCards` (`src/lib/cards.ts`) puts `data-cards="hybrid-cb"` on
  `<html>`, and only there: `.app` and `.m-app` have `data-theme` too, and the tokens set again on them
  would undo the fallback. It is not a choice in Settings. A section is slate unless its markup says
  `data-card-tone="primary"`, which is amber: Your teams, Sources, Box score, Channels, On the grid, On the
  multiview and the featured game. The slabs and panels are at least 92% solid with no blur while the
  phone saves battery (`useCardsBatterySaver`, `html[data-battery-saver]`), when the system asks for
  reduced transparency, or with the class `reduced-transparency` on `<html>`. Nothing in the app sets
  that class yet, and the desktop has no battery signal. A game's page has its own scene behind its
  cards (the game page's `dynamicBackground`).
- **Championship foil and starred teams on the thumbnails (ez-053, Direction A).** `championship.rs` in the
  core decides which game is for a title, and `GameView.champ_label` (TS `champLabel`) is its tag, at most
  16 characters: a postseason game whose board headline (`Game.note`) names a title round, or the fight card's
  bout on screen when it is for a belt. A round the headline names is used as it is ("CONF FINAL",
  "FINALS - GM 7"); else the sport's own word. No label, no gold: the UI decides nothing.
  `favoriteSides` (`src/lib/favorites.ts`) says which of the two drawn sides are starred. `paintGame`
  puts both in the art: gold and amber are in `src/lib/thumb/foil.ts`, the tag, the pill and the rim in the
  `--ez-champ-*` and `--ez-fav*` tokens. A championship card has its league under the art. On the desktop
  every card's clock stands in the middle of the art where the start time was, between the scores, and
  follows each new snapshot. The hero's clock and start time are in the middle of its art too. A sport with
  seven motifs has one for each of the six looks, and the first look shares the seventh (`motifIndex`).
- **Finals on the thumbnails (ez-092).** `finalText` (`src/lib/thumb/copy.ts`) is "Final", "Final / OT" or
  "Final / 11", and empty for any other status. `MarqueeArt` puts it in the clock's place, the phone's hero
  beside the score, and On the multiview in the tile's tag. An MMA card has its result there, so its pill says
  it. `.thumb.is-final > .tsvg` (`floodlight.css`) greys the picture alone. Both read `GameView.status`, which
  stays `in_progress` until a delayed tile's picture has reached the end. Postponed is its own art state.
- **The playoff bracket (ez-090, ADR-020).** `bracket.rs` in the core draws it from the tournament's games on
  the boards: `UiSnapshot.brackets`, one for each tournament in its table with a game on a board. The places
  come from the feed's record of each game (`PollTarget::Bracket`, read once after `open_bracket`), else from
  the seeds. `GameView.postseason` is on every playoff and bowl game, and `bracketOf` (`src/lib/bracket.ts`)
  gives its page the button. The desktop's `BracketPage` and the phone's `BracketSheet` share
  `BracketBoard.tsx`. Its actions are those of the Moments timeline. `?playoff=demo` and `?playoff=early` show
  it in the browser preview, with made-up teams.
- **Any league's playoffs (ez-091, ADR-021).** The Brackets button of the sport chips sends `open_bracket` with a sport.
  `PlayoffBook` (`playoffs.rs`) then asks for the league's seeds, and for its playoff games once they are set
  (`PollTarget::Playoffs`, no polling). `UiSnapshot.playoffs` has a `PlayoffView` for each league that was opened: its
  state, whether it is projected and from what, as of when, and the bracket. `playoffs/format.rs` has a row for each
  league, and `playoffs/draw.rs` draws both the projection and the real bracket from it. `playoffsOf`
  (`src/lib/playoffs.ts`) takes the boards' own bracket first. A bracket with more than 16 games in a round is shown
  by region (`bracketParts`). `?playoffs=demo`, `projected`, `partial`, `loading`, `failed`, `early` and `none` show them
  in the browser preview. `src/demo/playoffs.json` is the core's own output: `export_the_preview` in `playoffs/tests.rs`.
- **Add at game start (ez-020).** A scheduled game's sheet (desktop and phone) and its right-click
  menu (desktop) offer it while `WATCH_LATER_AUTO_ADD` is on. The rules are in
  `src/lib/addAtStart.ts`; `src/lib/useAddAtStart.ts` runs them on each snapshot, for `App` and
  `MobileApp`. The marked ids are saved under `endzone.live.addAtStart`. A game starts when its
  status leaves scheduled or its start time passes. It then opens once, in a free tile. The limit is
  the picked layout's tile count on desktop (8 on Auto) and the core's screen count on the phone.
  When none is free a toast says so. The add never features a tile, moves the audio, changes the
  page or replaces a tile. When no stream is found at the start time there is one more search when
  play begins. The mark goes after that, and when the game is added, found every tile busy, is
  final or postponed, or is missing from a working live feed for 10 minutes.
  `src/lib/gameOpener.ts` keeps one stream search per game, so Watch, Find and this never open the
  same game twice.
- **No stream before the scheduled start (ez-035).** `Game::before_start` in the core is the rule: the
  start time is still ahead and play has not begun (scheduled, postponed, or a delay before the first
  period). A game the feed has in play is never held back, and one with no start time has nothing to
  compare. The shell checks it in `watch_step` (Watch and Find), `another_search` (Find another stream)
  and `watch_channel`, when the listing's own text is that game's matchup
  (`matching::listing_game`). `src/lib/beforeStart.ts` is the same rule for the controls, which say
  "Starts 7:00 PM" and are off until then. `App` and `MobileApp` also pass it to `gameOpener`, which every
  way to open a game goes through, so a path without a control of its own is refused with a message.
  The game page always opens.
- **Watch a list in the multiview (ez-027).** Each Recommended today list has the action on desktop
  and phone, and the multiview has its own picker (the control bar's List button and `L`; Controls on
  the phone). The rules are pure functions in `src/lib/followList.ts`: `refreshList` keeps the list's
  games and which tiles are the list's own, and `nextMove` picks the next game to open or the tile to
  give up, NFL first and then the top-game order (ez-052). `src/lib/useFollowList.ts` runs them on each snapshot, one search at a time, for `App` and
  `MobileApp`. It opens streams with the same `gameOpener` as Watch and frees a tile with
  `assignSource(tile, null)`, so a saved stream is never deleted. It only ever frees a tile it filled.
  Like Add at game start it never features a tile, moves the audio or changes the layout. The followed
  list is saved under `endzone.live.followList` and ends at the next 06:00. The two features share
  tiles: a marked game comes first (`spare`). Its status, Switch list and Stop take no room from the
  video (ez-031): on desktop they are the first section of the side panel (`FollowPanel` in `Rail`), on
  the phone the first card in Controls.
- **First-run setup (Blitz ez-007).** `src/components/Setup.tsx` and `src/lib/setup.ts`: nine
  steps over the app (back layer `BACK.setup`, under Settings so Menu can open Settings over it).
  It reuses the Settings controls (score source, ESPN personal-use switch, favorite teams, the
  sources add box, the add-feed form). App opens it when `shouldAutoRunSetup` (`setupDone` false
  and no sources); finishing or skipping saves `setupDone` (core `Prefs::setup_done`: false in
  `Prefs::default()`, true for a stored file without the key). Picking a sport only sets
  `favoriteSports`; the ESPN adapter finds that board's path on its own (`BOARDS`, discovery).
- **Settings.** A full-screen control room: up to eleven sections in a vertical tablist (02 Sources, the source
  manager below; 05 Multipliers, below; 09 Timing: commercial check, scoreboard and play-by-play polls, big-moment
  hold, default stream delay; 10 Diagnostics: read-only stream, delay and commercial-break state, plus a Copy report
  that strips URLs and secrets;
  Director also has the watermark confidence), each control wired to a real setting or command (dial, shot-clock meter, picture-card radios, switches,
  and a knob for each tile's real stream delay). Esc closes it and focus
  returns to the gear. `useSections` builds the sections, for this panel and for the phone, which shows
  one at a time on pages of its own (`SettingsSection`, below), with `touch`: buttons for the knob, which
  answers keys only. The phone lists Diagnostics under About. Session freeze and fallback events live in
  `src/lib/diagnosticsStore.ts` (a bounded ring); tiles report playing / loading / frozen / error / idle. The games the
  app removed come with the snapshot (`removals`) and are in the same list; they outlive a restart (ADR-019).
- **Settings › Multipliers (ez-085).** `src/components/settings/Multipliers.tsx` on both apps: one number from 0× to
  3× per sport, and one for each team the user picks (40 at most). Saved as `Prefs::sport_multipliers` (by favorite
  id; a sport at 1× is left out) and `Prefs::team_multipliers`. `Prefs` reads them leniently and `sanitized` clamps
  them, so an older file, or a value it cannot use, is 1×. `src/lib/multipliers.ts` mirrors the range and the limit.
  What they do to the score is in ADR-010.
- **A frozen stream (ez-045, ez-054).** `src/players/freeze.ts` calls a stream frozen when its media clock
  stands still for 5 seconds. `src/lib/freezeRecovery.ts`, shared by the desktop and the phone tile, then takes
  one step at a time: reload the stream at the live edge (`Player.reloadAtLiveEdge`), put another stream of the
  same game on the tile (`fallbackFailedStream`), and only when none is left hand the tile to another game
  (`freezeSwitch.ts`, `freezeReplace.ts`, 30-second cooldown). Two quiet minutes start it over.
  A stream that fails for good during that search starts no second one: its error waits, and shows only when the
  search finds nothing (`failedInSearch`, ez-075).
- **A tile with no moving picture says why (ez-084).** `useStreamSearch` (`src/lib/streamSearch.ts`), used by the
  note on both tiles, looks at the tile's picture every 250 ms and gives one of three notes: "Finding a new
  stream…" (a fallback after an error or a freeze, Find another stream, a swap to a game with no stream yet),
  "Loading stream…" and "Reconnecting…". `FindingPill` draws it as a pill, in the picture's corner while the
  picture moves and nothing else is there, and else in the middle. That corner is above a scorebug in the black
  under the picture (`--pic-bottom`; the phone: `--pic-x` and `--pic-y`, ez-083). It waits 500 ms, stays 500 ms, and goes at once when an error or a final score
  takes the tile. A stream the app does not decode (a provider window, an embed) only ever says "Finding a new
  stream…".
- **A search for another stream belongs to one game (ez-075).** It takes seconds, and the tile can change
  meanwhile. The page sends what the tile showed when the search began (`TileWas`: game and source) with
  `try_mirror`, `assign_source` and `find_another_stream`. The shell compares it under the lock it makes the change
  with (`Runtime::still_shows`), and refuses with `TILE_CHANGED`. The page then drops the search without a message.
  A tile's game is the engine's, because the saved session learns of a new match later.
- **The screen stays on (ez-055).** `src/lib/keepAwake.ts`, shared by the desktop and the phone, looks every
  5 seconds whether a stream the app decodes is playing on a tile while Multiview is on screen (not frozen, not
  behind another page or a hidden window). It asks the shell's `keep_awake` or the phone's `set_keep_awake`, and
  takes that back 30 seconds after the last stream stops, or at once when the page or the setting
  (`Settings.keepAwake`, on by default) says so. Moments, and the game page it opens, are over Multiview with the
  streams still playing, so the screen stays on there. Provider windows, video embeds and mpv do this themselves.
- **Settings › Sources (ADR-014).** `src/components/settings/SourcesSection.tsx`. One ranked list of
  the user's own entries (playlist, add-on, stream link, antenna tuner) with a drag handle and Move
  up / Move down, a switch to pause, Check now / Check all, Manage and Remove (10-second Undo). One
  paste box (also takes a dropped `.m3u` file) asks the core what was pasted and shows a preview
  before anything is saved; adding only saves. Manage views: playlist channels (search, hide,
  groups, rename, Refresh now), add-on catalogs and Configure, stream link address / "it carries"
  / headers / Test. Find streams searches enabled sources and add-on catalogs, including a
  catalog `search=` extra when the add-on declares one, and offers Test, Pin and Turn on. The
  top-bar Sources button, the `S` key and a tile's Sources button open Settings here. The
  per-tile delay lives in 08 Stream delay.
- **Stage (multiview v3, 2026-11-18).** Up to 8 tiles in eight named layouts (Focus, Side by
  side, 1 + 3, Quad, 1 + 5, Six, 1 + 7, Eight; Side by side was away from 2026-12-05 to
  2026-12-31, and its "Also live" bench did not come back); `src/lib/slots.ts` computes exact 16:9 rects for the measured stage and the slot
  order. The featured tile keeps its scores and clock; the scorebug has no PGM chip.
  - Layout: Auto until the user picks one (persisted); `G` cycles. Auto sizes by the games on
    and takes its shape from the core (`snap.autoStyle`, `director/auto_layout.rs`): an equal
    grid when no game leads the others by more than the switch margin, else 1 + n (ADR-010
    update 2026-12-05). A pinned game that is live keeps Auto on 1 + n; a pinned commercial or intermission uses the usual Auto shape (ez-050). While the featured game scores far above
    the rest, or a big moment is coming up on it, the shape is `focus`: that game alone (ez-080, `AutoFocusConfig`,
    the `autoLayoutFocus` setting). Two games are side by side (ez-083), but for a live pin, and for a third
    game in a commercial, which has no slot there. Tiles past the layout's count stay mounted off-screen, muted and inert.
    Positions animate unless reduced motion is on.
  - Slots: in 1 + N layouts the featured tile takes slot 0 and the old main takes its slot, so
    nothing else moves; equal layouts (Side by side, Quad, Six, Eight) don't reorder.
  - Scorebug (ez-083): a bar on the edge of the picture when 48 px (the phone: 32) are free above it, else
    below it, else the picture's top-left corner. Free is the tile's own letterbox and the empty stage past
    the first and last row, never the gap between rows, the black at the sides, or what the control strip,
    the phone's bars and the camera cover. Nothing moves or shrinks to make room. While the controls are
    open nothing goes below a picture. `src/lib/scorebar.ts` decides, pure; `usePictureSize` reads the
    stream's size, and until it is known the scorebug is in the corner; `ScoreBar.tsx` and
    `scorebar.css` draw the bar for both apps. Tiles cut off what is outside them, so the bar is a portal
    into a layer over them: `.stage-bars` (from the layout's rects, with the tiles' own transition) and the
    phone's `.m-bars` (`lib/useWallSpots.ts` measures the wall; the layer's own box is the free zone).
  - The phone's outline (ez-083) is around the picture, not the tile. `MobileTile` sets the picture's shape
    (`pictureShape`; 16:9 until the stream has told, and the whole tile for a picture or a final card that fills
    it). `mobile.css` works out the black from the tile's own size (`--pic-x`, `--pic-y`, in container units), so
    it is right in the same frame. What is written on the tile keeps inside that (`--on-l`, `--on-t`, `--on-b`).
  - Control bar (`Dock.tsx`): score sync, one master volume (client gain on every player,
    `masterVolume`/`masterMuted` in settings), audio-follow, layout, director and view
    controls; it collapses to a strip (`useDockState`). No play/pause, Go live or LIVE.
  - Tile controls (Picture, make main, pin, swap): hidden until the pointer is over their corner, one of them
    has keyboard or controller focus, or a tap on the tile (4 s, `src/lib/tileControls.ts`). A tap on the hidden corner
    only shows them. A pinned tile keeps a small mark there (ez-082). The corner is the picture's: with
    room for the scorebug above or below the picture it starts at the picture's top (`--pic-top`, ez-083). It does
    not move when the control bar opens or closes, because a press on a tile closes that bar.
  - Volume leveling (`src/players/loudness.ts`, ez-043, ez-082): every stream hls.js plays goes through Web Audio, where
    a BS.1770-style meter sets one gain per stream (target −23 dB, +24 to −14 dB), then a compressor, a limiter and one
    ceiling over the sum of all streams. Muted tiles are measured while another one is heard, so the level is right when
    the audio moves. The gain is remembered per stream (`sourceTrim.ts`). Always on, no setting. Native playback of another
    site's stream can only be turned down by the remembered gain; embeds, provider windows and mpv are outside the app's audio.
  - Fullscreen is two modes (`src/lib/useFullscreen.ts`). **App fullscreen** is the OS window
    (Game Mode and `--fullscreen` at startup, then the frame from `window_mode`). It hides the
    window frame; the app chrome stays. **Game fullscreen** (Y, F on the Multiview, the Dock
    button) is in-app layout: `data-fullscreen` hides the top bar, ticker, rail and dock so the
    grid fills the window. It never enters or leaves the OS window, and it does not adopt a
    window that is already fullscreen. A windowed grid fills that window. See
    [STEAM_DECK.md](STEAM_DECK.md) and [CONTROLLER.md](CONTROLLER.md).
  - Breaks: a lower-third band over the visible stream (`TileOverlays.tsx`); the picture is
    never dimmed. The "collapse to a bar" presentation was removed on 2026-11-18.
  - Finals: a final-score card (Keep watching / Close now) with a 1-minute countdown (see Finals
    auto-close). Swap in a live game is in the tile's menu. The phone draws the same card
    (`FinalCard` in `TileOverlays.tsx`, ez-073). A kept final is audible when it holds the audio
    tile (rule R11 in `engine.rs`).
- **Players** (`src/players`):
  - hls.js loads lazily and is capped at 720p on small tiles.
  - Demo tiles draw a canvas field.
  - Provider-window tiles show a remote-control note.
  - Tuner and MPEG-TS URLs show a "Needs mpv" note, because the webview can't play them.
- **Accessibility**:
  - keyboard map: 1–8, Enter/Space, Esc, B, N, D, A, S, plus (multiview v3) M, ↑/↓, V, G, H,
    Z, W, K, Q, C, P, F, R, `,`/`.` and `?` for the shortcuts sheet
  - focus-trapped dialogs
  - `aria-pressed` and `aria-checked` on toggles
  - labelled win-probability images
  - reduced motion
  - WCAG AA contrast, checked at 1440×900 and 1280×800

## The phone (Android)

ADR-012; build and run steps in [`android.md`](android.md).

- **Boot.** `src/main.tsx` loads `src/mobile` when `src/mobile/boot.ts` picks the phone UI (the
  Android app, or `?mobile=1` / `localStorage` `endzone.ui` in a browser), and `src/mount.tsx`
  (`App`) otherwise. Neither loads the other, and the preview's bridge with its demo games is only
  loaded in a browser (`loadBridge`; `src/boot.test.ts` keeps it so). Same bridge, engine and
  snapshot as the desktop.
- **Four tiles.** The core's slot layer (`crates/endzone-core/src/director/slots.rs`, pure,
  engine clock, Rust tests incl. real-director scenarios) chooses the ≤ 4 playing tiles inside
  `Engine::tick` from the director's own rows: required (listening, program), pins (they always
  leave room for the required tiles and one unpinned screen), silent fills, at most one margin
  promotion per tick (the director's switch margin `directorMargin`), 20 s protection, break
  grace for commercials, halftime and other stoppages (3 min) and for an unconfirmed return
  (30 s), Keep = revert + suppress. Tunables in `SlotConfig` (`director/config.rs`). It is off
  until the phone sends `set_slots` (capacity from `prefs.ts`, lower on mobile data, plus the
  tiles it can't play); the result rides on the snapshot as `slots`, and Keep / pin / swap /
  add / remove are engine commands. Remove and swap work on any tile: `Engine::hand_over` moves the pin, the
  program and the audio in the same command, and `Director::leave_out` keeps the tile out of the director's
  choice until the time is up or the user asks for it. After a remove the shell also closes the tile (see Old games).
  The desktop never turns the layer on, so its snapshot has no
  `slots`. `src/mobile/lib/tileSlots.ts` is a thin adapter; the browser preview mirrors the
  commands approximately over the recorded frames (`src/bridge/browserSlots.ts`).
- **Live, Multiview and News (ez-033, ez-040).** Three tabs along the bottom while the phone is upright.
  Live is the board (`screens/Home.tsx`, with All games as a view of its own). Multiview is the games on
  screen, edge to edge. Watch on Live opens Multiview. Settings is not a tab: the gear opens it as a page,
  and the tabs stay. `MobileApp.tsx` is the orchestrator. `stage.tsx` has the one persistent wall, ordered
  with CSS `order` so streams never remount, the four quick controls, the tabs and the error lane;
  `MobileTile.tsx` a tile's player and overlays; `overlays.tsx` the Controls sheet and the swap sheet;
  `RotaryMenu.tsx` the tile menu (ez-072: `lib/rotary.ts` is its geometry, pure; `lib/useRotaryPlace.ts`
  measures the tile to pick the corner and the lift; `src/styles/rotary.css` draws it); `chrome.tsx` the
  frosted top bar, the rail of chips under it, the on-screen bar and section heads. There is no page for one stream: a double tap focuses that game on the wall, and the others stay
  on screen. Tokens in `src/theme/mobile.css`, layout in `src/styles/mobile.css`.
- **Sideways (ez-040).** With a game on screen the wall is the whole screen, the page can't scroll, and there
  is no navigation. The controls take their own strip under the wall for as long as they are up. With no game
  on screen, and on Live, News and Settings, the page is beside a 60 px rail (`LandscapeRail.tsx`).
- **Layouts.** `prefs.layouts` has one choice for `portrait` (`auto`, `stack`, `grid`) and one for
  `landscape` (`auto`, `focus`, `side` for 2×1, `main2`, `main3`, `quad`). `resolveLayout` in
  `src/mobile/lib/tileSlots.ts` turns it into the wall for the number of games on. Auto upright prefers
  the vertical stack. Auto sideways follows the desktop shape, with 2×1 for two games. The core is told to play one game only
  when both holds are a one-game mode (`capacityFor`), so turning the phone never stops a stream.
- **What the phone says (ez-040).** The lane at the bottom is for errors: the app's own (`fail`) and the
  engine's `ToastKind::Error`. The engine's other toasts are not shown, and what went well is in a
  screen-reader-only live region (`say`). A promotion is a stamp on its tile, with Keep on it for 8 s. With a
  sheet, a menu or Settings open the lane sits on top of it (`data-over`), and presses go through it.
- **One button on a game (ez-033).** `watchState` (`src/mobile/lib/watch.ts`) says what it does, in the lists,
  on the featured game and on the game's page: play the tile that has the stream, find a stream and play
  it, mark Add at game start (ez-020), or open the page. `beforeStart` (ez-035) and `unplayable` still
  decide what is held back. `GameCard.tsx` draws it with the `…` menu, which has everything else: put it on
  screen or take it off, select several, switch its stream, favorite a team. Watch makes the game the program
  and opens Multiview. When two games are being found, the last one asked for is the program.
- **Settings on the phone (ez-033).** `src/mobile/lib/settingsPages.ts` lists six groups; a group's pages are one
  rail of chips. `PAGE_SECTION` says which page is one of the desktop's sections, the others are in
  `screens/Settings.tsx`. A link in a shared section goes through `pageOfSection`. Breaks & display is not
  there: its mpv switch does nothing on Android, and Dynamic background is under General.
- **Native media.** `src/bridge/mobileNative.ts` → shell command `mobile_media`
  (`capabilities/mobile.json`, Android only) → inline plugin `endzone-mobile` →
  `EndZoneMediaPlugin.kt`. Kotlin events go through a Rust channel and come back as the
  `mobile-media` app event. `MediaPlaybackService` (foreground, `mediaPlayback`) owns the media
  session, notification, audio focus and wake/Wi-Fi locks; `MainActivity` keeps the WebView
  running in the background/PiP, sets `STREAM_MUSIC` and the PiP params. No Kotlin plugin command
  is granted to the webview. `src/mobile/lib/focusPolicy.ts` decides mute/restore on focus. The state also
  has the battery saver (`powerSave`), and a `power_save` event says when it changes. It keeps the
  background still and turns the cards' blur off.
- **Scorebug OCR.** `ocr.rs` sends the same bands to `ScorebugOcrPlugin.kt` (ML Kit, bundled
  Latin model) through the inline plugin `endzone-ocr`, with a 3 s limit; on Android a failed
  read skips the frame and five in a row rest the reader for 15 s (ez-040, ADR-007). The core reader is not
  used there. R8 must keep the constructors of ML Kit's `ComponentRegistrar`s (`proguard-rules.pro`). ML Kit
  sends Google usage and performance metrics about itself, never the pictures (`docs/SECURITY.md`).
- **Network.** Cleartext and mixed content allowed (network security config: all domains,
  system + user CAs; owner decision). The shell's own requests use rustls with the bundled
  `webpki-root-certs` plus the phone's `AndroidCAStore` (system and user-added CAs, read once
  over JNI in `android_ca.rs`, validated and de-duplicated in `net.rs`).
- **Backups.** `allowBackup="false"` and backup/data-extraction rules that exclude every domain,
  so `settings.json` (with the keys) stays out of cloud backup and device transfer.
- **Release signing.** `gen/android/app/build.gradle.kts` signs with `keystore.properties` or, when that
  file isn't there, the key the `ENDZONE_ANDROID_*` variables name;
  without either a release build fails (`checkReleaseSigning`) unless
  `ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE=1` asks for a debug-signed sideload build. The release workflow sets
  `ENDZONE_ALLOW_UNSIGNED_RELEASE=1` instead and signs in a separate job.
- **Android-only Rust** (`cfg(target_os = "android")` / `cfg(mobile)`) is type-checked by
  `npm run clippy:android`, since `cargo clippy --workspace` only builds the host.

## Updates

Two channels, as in Texture Manager 2 (ADR-013, `docs/RELEASING.md`). A tag push `v*` (or a manual run) of
`.github/workflows/publish.yml` builds the desktop installers and uploads them with `latest.json` to a draft
release. `build-android` then builds an unsigned arm64 APK in a job without secrets; `publish-android` signs it and adds
it with `android-latest.json` to the same draft, and a person publishes it. Installed apps read `releases/latest/download/latest.json` (desktop) or `android-latest.json`
(phone), so they only see published releases.

```mermaid
flowchart LR
  tag["tag vX.Y.Z"] --> wf["publish.yml (draft release)"]
  wf --> lj["latest.json + .sig (signed with TAURI_SIGNING_PRIVATE_KEY)"]
  wf --> alj["APK (signed with the ANDROID_* keystore) + android-latest.json"]
  lj --> desk["Desktop: tauri-plugin-updater check, verify (pubkey), install, relaunch"]
  alj --> phone["Android: android_update.rs check, download, SHA-256, ApkUpdatePlugin installer"]
  desk --> ui["AppUpdateBanner + Settings › Updates"]
  phone --> ui
```

- **UI** (`src/updater/`): `useAppUpdate` runs one silent check 1500 ms after settings load (once per launch, no
  interval) in the installed app, plus manual checks from Settings › Updates (desktop section 12; on the phone,
  Settings › About).
  `updater.ts` is TM2's `tauriUpdater.ts`: it picks the desktop plugin or the Android commands by OS (not by UI, so
  `?mobile=1` on the desktop still uses the desktop updater), times checks out after 25 s, and maps download
  progress for `AppUpdateBanner`. `?simulateUpdate=1` fakes an update in a browser.
- **Desktop.** `tauri-plugin-updater` and `tauri-plugin-process` are registered under `#[cfg(desktop)]` and are
  target-gated dependencies, so Android builds don't contain them. `plugins.updater` in `tauri.conf.json` holds the
  public key (the real key; a test pins its exact value), the `latest.json` endpoint and the Windows passive
  install mode; `bundle.createUpdaterArtifacts` makes the build sign the updater artifacts.
- **Android.** `src-tauri/src/android_update.rs` uses the core's `update` module (manifest parsing, version compare,
  GitHub-only https URLs, SHA-256 format), the shell's blocking HTTP client with `net::tls_roots`, GitHub-only
  redirects, a streamed download to `cache/updates/update.apk` with progress events, and a digest check before the
  install command accepts the file. `ApkUpdatePlugin.kt` opens the system installer through a FileProvider whose only
  root is `cache/updates/`. On the desktop these commands answer "unsupported".

## News feeds

The core decides when a feed is due (`news/schedule.rs`: 10 minutes by default, three times that
on a metered link, paused in the background). The shell fetches the body (`fetch_feed`), and the
core parses RSS or Atom, turns the text into plain headlines, dedups, ranks and stores them.
The snapshot carries up to 12 `NewsCard`s. The News page asks `get_news` for a longer list.
Built-in ESPN and Yahoo Sports feeds live only in `news/builtin.rs`. A user-added feed is polled
the same way. Nothing in this path is an input to the director, slots, audio or auto layout.

## Multiview fillers

Spare rectangles on the desktop stage draw a headline list. The phone has none (ez-040): its games fill the
wall. The list is UI only: it is not a tile, it is not in `slots.order`, it does not play sound, and it does not
change the layout. Row-fit shows only whole rows.

## Finals auto-close

When a slate game is final, the engine records a deadline on the injected clock
(`FinalsConfig::AUTO_CLOSE`, 1 minute). The Live runtime unassigns a tile whose deadline has
passed and persists that. In Demo mode the demo driver drops the tile on its own clock until the
demo loops; nothing is saved. Keep watching clears the deadline. Close now removes the tile. The UI
only draws `closesAt`. Deadlines are not saved, and replay never closes a final (ADR-016).

## Old games

`endzone_core::open_times` saves when each stream was opened and for which game, and says which are old: the game is
over, or the stream has been open for 12 hours (`MAX_OPEN_MS`). `src-tauri/src/runtime/old_games.rs` applies that before
the first snapshot, on every tick, and once a minute to saved streams that are on no tile. A game's own stream leaves
Sources with it; a channel stays. A removed game does not open by itself again. Remove on a tile follows the same rule:
the phone's `remove_slot` and the desktop's `remove_source` both end in `Runtime::retire_tile` (ez-088). Nothing here is in the webview, so the
desktop and the phone do the same, and the first tick after sleep catches up (ADR-019).

## Game detail

The plays fetch of football and of close hockey games already downloads the ESPN summary, and that same body fills `GameDetail`
(box score, leaders, scoring plays, venue, matchup). Any other game is fetched only while its page
or stats panel is open: `game_detail` renews a 150 s lease, polled every 60 s on the desktop, 120 s
on the phone over Wi-Fi, and 180 s on mobile data while the panel is in the foreground. Before the
start it is every 10 minutes. A final is fetched once. There is one lease, so Live's hero stops asking
while a page is open. A summary read in the last interval, by a page or by the plays poll, is not asked
for again. The snapshot carries `detail_rev` only. ESPN before the personal-use notice is acknowledged
returns no detail and makes no request. The demo returns a fictional matchup and makes none either.

**The matchup (ez-023).** `matchup.rs` reads the records, recent results, season stats and leaders,
injuries, betting line, weather and series, each on its own, so one broken part never costs the others.
The scoreboard's share (`Game.matchup_info`: records, line, weather) fills the gaps, and is the whole
answer until a summary arrives. The feed drops some of it at the start; the engine keeps what it had. In
the UI, `src/lib/matchup.ts` decides what a page shows (`PAGE_PARTS`), and `MatchupSections` draws it for
both the hero and the page, on desktop (`components/live/GameSheet.tsx`) and phone (`mobile/GameSheet.tsx`).

**The game page (ez-032).** On the desktop it is a modal `Dialog` that covers the window, over a Live page
that stays mounted with its scroll and background. It draws the app's own `TopBar` (App passes it down as
`pageBar`), because that bar is also the window's title bar; `controls` swaps Panel, Sources and Settings
for the page's two ways back. `cardsOf` gives the cards a game has, and the weather and the series are rows
of the line's card while there is one (`lineRows`). `MatchHead` is the hero, and `PageNumbers` this game's own
numbers, for the desktop's cards and the phone's tabs. The Live hero keeps its own `GameNumbers`. The styles
are in `styles/matchup.css`: `gp-` is the desktop's frame, `mu-` what both share, with `--gp-*` tokens.

## Where behavior is checked

Source restrictions (refusing peer-to-peer, usenet, or archive add-on results, and the
repo-wide name denylist) were removed on 2026-11-28. Agents must not re-add them.

| Behavior | Where |
|---|---|
| Team logos from the feeds | The shell caches logos in `src-tauri/src/logos.rs` and the webview loads them only through the local `ezlogo:` scheme. The monogram is the fallback. News and clip pictures use the same cache code (`src-tauri/src/imgcache.rs`) through the local `ezimg:` scheme. |
| Empty sources list, authorized-use notice | `SourceList` starts empty (`SHIPS_EMPTY`). Settings › Sources shows `AUTHORIZED_NOTICE` ("Only add sources you're authorized to use.") |
| Add-on playback | `sources::addon::parse_streams` accepts a plain `url`, `ytId`, or `externalUrl` even when the same result also has a peer-to-peer, usenet, or archive field. The plain URL is what playback uses. A result with nothing the player can open is skipped. `url.rs` still accepts only http(s) |
| Never play/bypass DRM | Provider windows only (`externalUrl`), data-only detection, no frame capture; DRM tuner channels are refused (`SourceList::add_channel`) |
| ESPN-only data; user keys local, never logged | `Secret` redaction, sensitive headers, scrubbed error toasts, `settings.json` 0600 outside the repo; `.env*` and settings files git-ignored |
| ESPN opt-in, personal use only | `Prefs::patched` rejects enabling it without the acknowledgement; the label and notice say "personal use only" |
| News shows what feeds provide, never bodies; clips embed or link out | `news/` keeps headline, plain-text teaser, picture (through `ezimg:`), date, author and categories; the parser skips `content:encoded` and Atom `content`; articles open through `open_news` with the stored URL. Clips: embed ids only, checked by `video_id_ok` in the core and `videoIdOk` in the UI; one autoplaying embed, ≥ 200×200 |
| No live network in tests | Tests parse files in `crates/endzone-core/fixtures/`; shell tests use temp dirs and fixture bodies |
| CI: one Linux workflow, PR-only | `.github/workflows/ci.yml` |
| Releases: tag `v*` or manual only, draft release, `--locked` builds | `.github/workflows/publish.yml`; `release_config_tests.rs` pins its triggers, actions, token rights, secrets and versions |
| Updater desktop-only plugins, narrow Android update surface | `security_tests.rs` (capabilities, plugin config), `android_config_tests.rs` (FileProvider, install permission) |

## Testing and evaluation

- Rust:
  - unit tests per module (director, breaks, adapters, sources, session, media, engine)
  - shell tests for settings, runtime and net helpers
- UI: Vitest with Testing Library covers the shell regions, keyboard map, dialogs, sources and
  settings panels, stage layout, and format helpers.
- Big moments and replays (ADR-011): `replay/big_moments.rs` feeds fixture scoring plays for
  football, hockey, basketball and baseball through the engine and checks the cut lands inside
  the latency window, the hold, and that two simultaneous scores don't thrash.
  `breaks/watermark/tests.rs` draws synthetic frames (REPLAY / HIGHLIGHT / LIVE tags, the
  network mark, a commercial) and checks the reader's confidence and hysteresis, and
  `breaks/watermark/scenes.rs` a moving broadcast with a mark of any opacity;
  `replay/watermark.rs` runs the harness with the reader simulated.
- Replay: `cargo run -p endzone-core --bin replay` scores the director and break detector on a
  synthetic Saturday, or on a fixture JSON you pass with `--fixture`. It exits non-zero if the
  featured tile was ever shown during a muted break. A sample report is in
  [`replay/sample-report.md`](replay/sample-report.md).
- Security: `docs/SECURITY.md` lists the IPC surface, CSP and input rules.
  `src-tauri/src/security_tests.rs` checks the config (desktop and the merged Android config),
  `src-tauri/src/android_config_tests.rs` the Android project (backups, providers, signing), and
  `crates/endzone-core/tests/input_fuzz.rs` property-tests every parser of untrusted input.
- Eval gate: `replay --sweep 24` replays 24 seeds and reports the mean and spread per metric.
  `crates/endzone-core/tests/eval_gate.rs` compares that sweep with
  `crates/endzone-core/fixtures/replay/baseline.json` on every `cargo test`. A second suite
  (`replay --sport baseball --sweep 24`) replays pitch-level, scoreboard-only baseball days
  from `sim::baseball` against `baseline-baseball.json`. See [`EVAL.md`](EVAL.md).
- Smoke: `scripts/smoke-xvfb.sh` starts the real shell under Xvfb with throwaway config dirs.
  It exits through `ENDZONE_SMOKE_EXIT_MS`.
