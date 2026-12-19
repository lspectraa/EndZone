# ADR-005: Data adapters — CFBD default, ESPN opt-in, polling budget

**Status:** Accepted · 2026-11-14 · amended 2026-12-16 (CFBD removed) · amended 2026-12-17 (odds, every board, no monthly cap)

## Context
CollegeFootballData (CFBD) has a documented API with live scoreboard, live plays (paid tier),
per-play win probability (`/metrics/wp`) and pregame win probability. The ESPN site API is richer
(red-zone flag, live WP) but undocumented and its terms of use forbid automated access.
Polling 8 games' plays every 15 s for 4 hours ≈ 7,680 calls, most of a monthly paid tier.

## Decision
- A `DataAdapter` trait in the core: builds `HttpRequest` descriptors and parses response bodies
  into `Game`, `Play`, `WinProb` models. The shell performs HTTP; tests parse recorded/synthetic
  fixtures with fictional names. No live network calls in tests.
- **CFBD** is the default. The user supplies an API key; it is held in a `Secret` type whose
  `Debug`/`Display` are redacted, stored in the local settings file, never logged or committed.
- **ESPN** adapter is opt-in, off by default, labelled "personal use only".
- **Polling budget** (`data::budget`): one scoreboard call per interval covers every game;
  play-by-play and WP are fetched only for high-leverage games (red zone, close & late, recent
  scoring, featured, or a director FeatureScore of 50 or more) up to a per-interval cap, with a monthly call budget that widens intervals as
  the budget runs down.

## Consequences
Without a key, the app runs in demo mode. CFBD live plays may be cached up to ~5 s, so the
director accounts for data lag plus per-tile stream delay.

## Addendum (2026-11-16): baseball through the opt-in adapter

Baseball is one more user-typed path on the ESPN-style adapter, keyed by the neutral sport
name `baseball`. No league slug appears in code, fixtures or docs, and CFBD stays the default
and the only built-in board. A baseball board is **scoreboard-only**: `plays_request_for`
returns nothing for it, so the polling budget never spends calls on a play feed. The parser
reads the half from the status detail ("Top/Mid/Bot/End"), plus the count, outs, runners,
pitcher id, hits/errors (numbers or strings), delays, postponements and doubleheader notes.
Doubleheader game numbers come from a "Game N" note when there is one, and otherwise from start
time. Source auto-matching prefers the game a title names ("game 2") and, after that, the live
game over the scheduled one.

## Addendum (2026-12-16): ESPN only (ez-008)

The app grew past college football: the ESPN site API covers every sport EndZone supports, finds
boards for the user's favorite sports itself, and needs no key. The CFBD adapter is removed, and
the sections above that make it the default are history.

- **One live adapter.** `AdapterKind` has only `Espn`, still opt-in, off by default and labelled
  "personal use only". The app runs the demo until its notice is acknowledged.
- **Old settings.** A stored `"dataAdapter": "cfbd"` loads as the demo. A stored `cfbdKey` is
  ignored and leaves the settings file on the next save. `set_secret` takes only the video key.
- **Feed health.** Each scoreboard round's first board is the one whose server errors mark the
  feed, so favorites without college football still report outages, and "No games today" counts
  every board. A 401/403 backs off and retries; there is no key to replace.
- **Kept on purpose, then closed 2026-12-17.** See the next addendum.

## Addendum (2026-12-17): odds, every board, no monthly cap

Spectra's follow-up to ez-008.

- **Pregame.** The odds already on an ESPN scoreboard fill `Game.pregame`. The Upset alert reads
  that. A missing price leaves the field empty, so the alert does not fire.
- **No favorites.** Every supported board is polled. A typed path replaces that sport's built-in
  board. The paths are the ones recorded in `docs/ESPN_DATA.md`.
- **No monthly budget.** The planner keeps the user's scoreboard and play-by-play intervals and
  the high-leverage cap. It no longer counts calls or stretches intervals. 401, 403 and 429
  still back off and retry. A refused request is an adapter error (`bad_key` is gone).
- **Replay.** The offline CFBD-format importer (`--cfbd-dir`) is removed. Replay still runs a
  synthetic slate or a fixture JSON.
- **Old `cfbd` settings.** A stored adapter name of `cfbd` still loads as the demo, and a stored
  `cfbdKey` is still dropped on the next save. There are no users to migrate further.
