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
       UiSnapshot (≈1/s, JSON)                       Command / settings / sources
┌───────────────┴────────── src-tauri/ (Tauri 2 shell) ────▼────────────────────┐
│  lib.rs      commands, provider windows, opener, polling thread, smoke exit   │
│  runtime.rs  demo ↔ live mode, engine ownership, jobs → ingest, toasts        │
│  settings.rs JSON store in the OS app-config dir (0600, atomic, key hints)   │
│  net.rs      executes HttpRequest descriptors (reqwest, rustls, timeouts)     │
│  logos.rs    team-logo disk cache (https → app cache) + ezlogo: scheme        │
└───────────────▲──────────────────────────────────────────┬────────────────────┘
       HttpRequest descriptors / parsed models        bodies (String)
┌───────────────┴────────── crates/endzone-core (pure Rust) ▼───────────────────┐
│  data/      CFBD (default) · ESPN (opt-in) adapters, slate, polling budget    │
│  breaks/    hybrid break FSM + scorebug matcher (NCC, black/silence)          │
│  director/  signals → leverage → hysteresis/dwell/locks → captions            │
│  engine.rs  one tick: data → breaks → director → UiSnapshot                   │
│  session.rs prefs → EngineConfig, sources ↔ tiles, LivePoller, civil date    │
│  sources/   URL rules, add-on client, tuner/M3U, auto-match, mpv args         │
│  media.rs   RSS/Atom headlines, playlist clips (link-out / embed only)        │
│  sim.rs · demo.rs · replay/   deterministic slate, demo driver, eval harness  │
└───────────────────────────────────────────────────────────────────────────────┘
```

## The core (no I/O)

`endzone-core` depends only on `serde`, `serde_json` and `thiserror`. It never opens a socket,
reads a file outside tests, or reads the clock. Time is passed in as `Millis`.

- **Adapters** (`data::DataAdapter`) build `HttpRequest` descriptors and parse response bodies.
  Sensitive headers (the CFBD key, the video-platform key) are a `Secret` with a redacted `Debug`
  and `Display`, so they can't leak through logs or panics.
- **Polling budget** (`data::budget::PollPlanner`): one scoreboard call every 15 s covers every
  game. Play-by-play and win probability are fetched only for high-leverage games (featured, red
  zone, close and late, just scored, leverage ≥ 60), capped at 3 games. Intervals stretch when
  the monthly budget runs low.
- **Engine** (`engine::Engine`): ingest scoreboard, plays and win probability, then `tick(now)`.
  A tick runs the break detector per tile, then the director, and returns a `UiSnapshot`. That
  snapshot is the whole UI state: games, tiles, caption, dwell, leverage list, toasts, news and
  clips. Live mode, demo mode and replay all drive this same type (ADR-009).
- **Director** (ADR-006). Leverage combines these weighted signals:
  - red zone 55
  - scoring threat 50 (field-goal range, 3rd/4th down there, two-minute drive past midfield;
    adds leverage but never names the reason)
  - close and late 25
  - win-probability swing 20
  - upset 20
  - just scored 10
  - rank 6
  - favourite 10

  Red-zone and scoring-threat signals are off on the dead ball after a score or try.

  Behaviour rules:
  - Switching uses hysteresis: the margin comes from sensitivity 1–7 (default 4 gives 12
    points), plus a switch cost of 20 points that fades over 3 minutes after each cut
    (red-zone challengers skip it).
  - Minimum dwell is 20 s, and the red-zone lock keeps a drive on screen. An imminent score
    elsewhere (goal to go, or 4th down in field-goal range) needs half the margin and can break
    the lock on a drive that isn't itself imminent.
  - A score in the data stays on screen until the featured stream has shown it.
  - A tile in BREAK is never featured, and the director never cuts to a tile in LIKELY break.
    A featured decoded tile stays through a weak LIKELY (punt, kickoff, timeout, score + PAT,
    quarter end) while its scorebug is on screen, and leaves the moment the bug goes.
  - Switches account for stream delay.
  - Captions are deterministic, use numbers from data only, and keep the headline to 70
    characters or fewer.
- **Break detector** (ADR-007). It is a per-tile LIVE → LIKELY → BREAK state machine. Inputs:
  - stoppage priors from the play feed
  - "no snap" timers
  - optional scorebug template matching (normalised cross-correlation), black-frame and
    silence checks

  It mutes only at confidence ≥ 0.6, and an unknown cause never mutes. On a decoded tile the
  scorebug decides: 3 missing samples confirm a break after a strong stoppage, and 7 after a
  weak one (prior below 0.75), so replays don't mute. Countdowns use pod
  lengths: 2:00, 2:30 after a score or at the 2:00 mark, 2:45 at a quarter end, 18:00 at
  halftime. They show "Back any moment" instead of going negative. User overrides (B "It's
  back", N "Not a break") are recorded as labelled examples.
- **Baseball** (scoreboard-only; ADR-005/006/007). A user-typed "baseball" row on the
  ESPN-style adapter tags those boards `Sport::Baseball`. The board then carries
  `Game.baseball`: half (top/middle/bottom/end), outs, count, runners, pitcher id, hits/errors
  and doubleheader number. Status adds `Delayed` and `Postponed`. There is no play feed: the
  slate turns consecutive boards into pitch "snaps" and `SlateEvent::Cue`s (half-inning end,
  pitching change, review, mound visit), and keeps the board's win probability as history.
  - Director: runners in scoring position are baseball's red zone (`ScoringPosition` reason,
    weight 50, same lock). It also weighs close and late (the 7th on, tying run on base, at
    bat or on deck), walk-off chances, tying/go-ahead pressure and no-hit/perfect-game bids
    (`NoHitter`, weight 30, toggle). Captions use inning, outs, runners and count, and each
    baseball caption has a spoiler-safe twin with no score or win probability.
  - Breaks: a half-inning end (prior 0.95, pod 2:15, called after 20 s with no pitch on a
    data-only tile) and a mid-inning pitching change (0.8, toggle) are commercials. A review
    is an on-air hold that never mutes, a mound visit is not a stoppage, a weather delay is
    `BreakState::Delay` ("Back when play resumes"), and a postponement is handled like a final
    (final card; the user decides).
- **Health** (`health.rs`): data-feed health. It classifies failed requests (offline,
  timeout, rate limited, refused key, server or parse error) and backs off polling: 15 s
  doubling to 5 min for outages, `Retry-After` or 1 min doubling to 10 min for rate limits, and
  no polling after a refused key until the user retries or changes it. It also produces the
  status line in the snapshot (`dataStatus`), which says what happened, how old the scores on
  screen are, when the next try is, and the recovery (Retry now / Open settings). Empty states
  get a line too: "No games today" and "Streams only". Bad stream URLs show a "Stream won't
  play" overlay on the tile, with Retry and Sources buttons.
- **Session** (`session.rs`): preferences in the UI's `Settings` shape. They are sanitised, and
  the ESPN adapter stays off until its personal-use notice is acknowledged. This module also
  handles:
  - source-to-tile assignment (up to 8 tiles)
  - auto-mapping by broadcast hint, with manual mapping winning
  - `LivePoller`, which turns the budget plan into jobs and feeds parsed bodies back into the
    engine

## The shell

`src-tauri` wires the core to the OS.

- **Mode.** The app runs **demo** until the user adds a stream or configures a data adapter
  (CFBD plus their key, or ESPN plus the acknowledgement). Demo is the deterministic simulator
  (seed 7, a 30-minute loop, 7 fictional games). Live mode has three cases:
  - Live data with no streams shows 4 data-only tiles.
  - Streams with no data show the tiles plus a toast that points to Settings.
  - Live tiles currently run **data-only** break detection, because the scorebug matcher has no
    frame sampler from the players yet.
- **Loop.** A background thread asks the runtime for due jobs about once a second. Each request
  runs on its own short-lived thread. Then it ticks the engine and emits a `snapshot` event.
  Errors become rate-limited toasts with the key scrubbed. Bodies are capped at 8 MB, and
  requests time out after 12 s.
- **Commands** mirror `src/bridge/types.ts`:
  - `get_snapshot`, `engine_command`
  - `get_settings`, `save_settings`, `set_secret`
  - `list_sources`, `add_stream_url`, `read_manifest`, `read_channel_streams`,
    `add_addon_stream`, `read_tuner`, `import_m3u`, `add_channel`, `remove_source`,
    `assign_source`
  - `open_external`, `open_provider_window`
- **Settings store.** `settings.json` lives in the OS app-config dir. It is written atomically,
  is owner-only on Unix, and keys are returned to the UI only as hints ("set (…7f2a)").
- **Provider windows** are separate webview windows that load the service's own page. The
  capability file grants IPC to the `main` window only, so remote pages can't call commands. No
  frames are captured from them.
- **ACL.** `build.rs` declares the commands above, so Tauri's ACL covers them. The one
  capability grants exactly those commands plus event listen/unlisten, for `main` only.
- **CSP**:
  - scripts and styles: self only
  - images: self, `data:`, `blob:` and the local `ezlogo:` logo cache only (no remote hosts)
  - media and connect: http(s), for the user's own streams
  - frames: the privacy-enhanced video embed host only
  - `base-uri`, `form-action` and `frame-ancestors`: `'none'`
  - Full policy and audit: [`SECURITY.md`](SECURITY.md).

## The UI

- **Theme.** `src/theme/tokens.css` holds the tokens (ADR-008). The app runs the Floodlight v3
  set (`[data-theme='floodlight']`, layout in `src/styles/floodlight.css` and `settings.css`)
  over the Control Room defaults. Components use CSS custom properties only, so another look is
  a new token set. Fonts are bundled under `src/assets/fonts/` (SIL OFL).
- **Home.** "On now": the Endline ON NOW title, a featured-game hero (team-colour split, amber
  slash, logo slots, big scores, field strip), On the multiview and Your teams cards, Picks and
  all games by sport. Spoiler-free blacks out scores (dashes) and drops score-based reasons.
- **Settings.** A full-screen control room: seven sections in a vertical tablist, each control
  wired to a real setting or command (dial, shot-clock meter, picture-card radios, switches, the
  NO SPOILERS reveal, and a knob for each tile's real stream delay). Esc closes it and focus
  returns to the gear.
- **Stage (multiview v3, 2026-11-18).** Up to 8 tiles in eight named layouts (Focus, Side by
  side, 1 + 3, Quad, 1 + 5, Six, 1 + 7, Eight); `src/lib/slots.ts` computes exact 16:9 rects
  for the measured stage and the slot order. The featured tile wears the red PGM tally.
  - Layout: auto by tile count until the user picks one (persisted); `G` cycles. Tiles past
    the layout's count stay mounted off-screen, muted and inert (Side by side lists them on a
    bench). Positions animate unless reduced motion is on.
  - Slots: in 1 + N layouts the featured tile takes slot 0 and the old main takes its slot, so
    nothing else moves; equal layouts (Quad, Six, Eight) don't reorder.
  - Control bar (`Dock.tsx`): score sync, one master volume (client gain on every player,
    `masterVolume`/`masterMuted` in settings), audio-follow, layout, director and view
    controls; it collapses to a strip (`useDockState`). No play/pause, Go live or LIVE.
  - Breaks: a lower-third band over the visible stream (`TileOverlays.tsx`); the picture is
    never dimmed. The "collapse to a bar" presentation was removed on 2026-11-18.
  - Finals: a final card (Keep watching / Swap in a live game / Remove tile); nothing closes
    on its own (`FINAL_CLOSE_MS` removed 2026-11-18). A kept final is audible when it holds
    the audio tile (rule R11 in `engine.rs`).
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

## How the rails are enforced

| Rail | Where |
|---|---|
| No real names or marks in what we write (feed logos are on, ADR-003 amendment) | `crates/endzone-core/tests/portfolio_safe.rs` scans the repo's text files (code, JSON, CSS, Markdown, HTML, M3U, TOML) for a denylist of real leagues, networks, conferences and schools, and fails on any committed logo image; fixtures, demo and docs use fictional schools and `example.*` hosts. Feed logos are cached by `src-tauri/src/logos.rs` and served to the webview only through the local `ezlogo:` scheme |
| Ships no sources | `SourceList` starts empty (`SHIPS_EMPTY`, `AUTHORIZED_NOTICE` shown in the panel); `no_bundled_source_lists` rejects playlist files and non-`example.*` add-on manifest URLs in runtime code (`src/`, `src-tauri/src/`, `public/`); no catalog data anywhere |
| Add-on streams: `url` / `ytId` / `externalUrl` only | `sources::addon::parse_streams` triages `infoHash`, usenet and archive results into `ignored`; tests cover each; no torrent engine or local streaming-server URL is accepted (`url.rs` refuses the well-known local port) |
| No account login / token reading | `ACCOUNT_IMPORT_AVAILABLE = false`; the UI shows the option disabled |
| Never play/bypass DRM | Provider windows only (`externalUrl`), data-only detection, no frame capture; DRM tuner channels are refused (`SourceList::add_channel`) |
| CFBD default, key local, never logged | `Secret` redaction, sensitive headers, scrubbed error toasts, `settings.json` 0600 outside the repo; `.env*` and settings files git-ignored |
| ESPN opt-in, personal use only | `Prefs::patched` rejects enabling it without the acknowledgement; the label and notice say "personal use only" |
| Clips/news link-out only | `media.rs` keeps headline + link (never bodies) and embed ids only; one autoplaying embed, ≥ 200×200 |
| No live network in tests | Tests parse files in `crates/endzone-core/fixtures/`; shell tests use temp dirs and fixture bodies |
| CI: one Linux workflow, PR-only | `.github/workflows/ci.yml` |

## Testing and evaluation

- Rust:
  - unit tests per module (director, breaks, adapters, sources, session, media, engine)
  - the portfolio scan
  - shell tests for settings, runtime and net helpers
- UI: Vitest with Testing Library covers the shell regions, keyboard map, dialogs, sources and
  settings panels, stage layout, and format helpers.
- Replay: `cargo run -p endzone-core --bin replay` scores the director and break detector on a
  synthetic Saturday, or on a CFBD-format slate you download yourself. It exits non-zero if the
  featured tile was ever shown during a muted break. A sample report is in
  [`replay/sample-report.md`](replay/sample-report.md).
- Security: `docs/SECURITY.md` lists the IPC surface, CSP and input rules.
  `src-tauri/src/security_tests.rs` checks the config, and
  `crates/endzone-core/tests/input_fuzz.rs` property-tests every parser of untrusted input.
- Eval gate: `replay --sweep 24` replays 24 seeds and reports the mean and spread per metric.
  `crates/endzone-core/tests/eval_gate.rs` compares that sweep with
  `crates/endzone-core/fixtures/replay/baseline.json` on every `cargo test`. A second suite
  (`replay --sport baseball --sweep 24`) replays pitch-level, scoreboard-only baseball days
  from `sim::baseball` against `baseline-baseball.json`. See [`EVAL.md`](EVAL.md).
- Smoke: `scripts/smoke-xvfb.sh` starts the real shell under Xvfb with throwaway config dirs.
  It exits through `ENDZONE_SMOKE_EXIT_MS`.
