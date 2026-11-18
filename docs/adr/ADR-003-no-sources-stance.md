# ADR-003: Ship no sources; portfolio-safe rails

**Status:** Accepted · 2026-11-14 · Amended 2026-11-17 (real team logos, see below)

## Context
Multiview players that stay clean describe themselves as "a player, not a content provider".
Live sports through community add-ons usually points at unlicensed sources, and peer-to-peer
results are mostly unlicensed. This is also a portfolio project.

## Decision
- No bundled stream lists, add-on URLs, catalogs, playlists, channel lists or scrapers. The first
  run shows an empty sources list and "Only add sources you're authorized to use."
- Accepted inputs: HLS/HTTP stream URL, an add-on manifest URL the user pastes, a local tuner
  lineup (antenna tuner `lineup.json`) or an M3U file/URL the user supplies.
- Add-on streams: `url` → built-in player, `ytId` → embedded video player, `externalUrl` →
  provider window. `infoHash` (peer-to-peer) and usenet results are refused and reported as
  "ignored". No torrent engine, no local streaming server, no account login or token reading.
  "Import add-ons from an account" is shown off and disabled.
- No real team/network/league names or logos anywhere (UI, fixtures, demo, docs, screenshots).
- Generic labels in UI copy and code ("Add-on manifest URL", "Antenna tuner", "HLS stream URL",
  "Provider window").
- Enforced by tests: the add-on client rejects peer-to-peer/usenet streams; a repo test scans
  fixtures and UI strings for a denylist of terms.

## Consequences
Users must bring legal sources (an antenna tuner is the cleanest). Demo mode uses fictional data so
the app is fully usable with zero sources.

## Amendment (2026-11-17): real team logos

**Decision by Spectra (owner), 2026-11-17:** "logos should be in by default. we should not be
restricting them in any way."

The original text above is kept as the record of the first decision. From this amendment on:

- **Team names and team logos that the data adapters deliver are allowed and shown by default.**
  There is no opt-in toggle and no portfolio-safe gating. The ESPN-style adapter fills `logo`
  from the scoreboard's team logo fields (the dark-background variant when one is listed); the
  CFBD adapter fills it when the responses it already fetches carry one.
- **The webview never loads logos from remote hosts.** The Tauri shell downloads each logo once
  into the app's local cache dir (https only, size cap, image sniffing, bounded concurrency,
  limited redirects, no cookies, re-fetch after a week) and the UI loads it through the local
  `ezlogo:` URI scheme. The CSP `img-src` gains only that local scheme (see `docs/SECURITY.md`).
- **The monogram is the fallback only**: drawn when a team has no logo or the image fails to load.
- **Unchanged:** everything else in this ADR. No bundled stream lists, add-on URLs, catalogs,
  playlists, channel lists or scrapers; no peer-to-peer or usenet; no DRM workarounds; generic
  source labels; no network, league or conference names or marks in UI copy, code, docs or
  tests. The built-in demo slate, test fixtures, screenshots and docs examples stay fictional
  (fixture logo URLs use `example.org` / `example.com`), no logo image files are committed, and
  tests make no live network calls.
- **Enforcement:** `crates/endzone-core/tests/portfolio_safe.rs` keeps every term and source
  check; it does not block logo fields or the logo cache, and it now also fails if a logo image
  file is committed under the app's source or public folders.

