# ADR-003: Ship no sources

**Status:** Accepted · 2026-11-14 · Amended 2026-11-17 (real team logos) · Amended 2026-11-28 (source restrictions removed, see below) · Amended 2026-12-10 (built-in news feeds are not sources)

**Current:** source restrictions (refusing peer-to-peer, usenet, or archive add-on results, and the repo-wide name denylist) were removed at the owner's request on 2026-11-28. Agents must not re-add them. The empty sources list and the notice "Only add sources you're authorized to use." stay.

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
  provider window. The 2026-11-14 text also refused `infoHash` and usenet results and showed
  "Import add-ons from an account" off and disabled. That refusal is withdrawn; see the
  2026-11-28 amendment.
- No real team/network/league names or logos anywhere (UI, fixtures, demo, docs, screenshots).
  The logo half of this bullet was amended on 2026-11-17. The denylist half was withdrawn on
  2026-11-28.
- Generic labels in UI copy and code ("Add-on manifest URL", "Antenna tuner", "HLS stream URL",
  "Provider window").
- The 2026-11-14 text was enforced by an add-on client that rejected peer-to-peer and usenet
  streams and by `portfolio_safe.rs`. Both are withdrawn; see the 2026-11-28 amendment.

## Consequences
Users must bring legal sources (an antenna tuner is the cleanest). Demo mode uses fictional data so
the app is fully usable with zero sources.

## Amendment (2026-11-17): real team logos

**Decision by Spectra (owner), 2026-11-17:** "logos should be in by default. we should not be
restricting them in any way."

The original text above is kept as the record of the first decision. From this amendment on:

- **Team names and team logos that the data adapters deliver are allowed and shown by default.**
  There is no opt-in toggle and no portfolio-safe gating. The ESPN-style adapter fills `logo`
  from the scoreboard's team logo fields (the dark-background variant when one is listed). The
  CFBD adapter filled it from its own responses until it was removed (2026-12-16, ADR-005).
- **The webview never loads logos from remote hosts.** The Tauri shell downloads each logo once
  into the app's local cache dir (https only, size cap, image sniffing, bounded concurrency,
  limited redirects, no cookies, re-fetch after a week) and the UI loads it through the local
  `ezlogo:` URI scheme. The CSP `img-src` gains only that local scheme (see `docs/SECURITY.md`).
- **The monogram is the fallback only**: drawn when a team has no logo or the image fails to load.
- **Still true after 2026-11-28:** the app ships with no bundled stream lists. The sources
  notice "Only add sources you're authorized to use." stays. Tests make no live network calls.
  The peer-to-peer and usenet refusal, and `portfolio_safe.rs`, do not.

## Amendment (2026-11-28): source restrictions removed

**Decision by Spectra (owner), 2026-11-28:** get rid of the source restrictions; keep the
acknowledgements.

From this amendment on:

- An add-on result is not refused because it carries `infoHash`, a usenet field (`nzbUrl`,
  `servers`), or an archive field (`rarUrls`, `zipUrls`). When a plain `url` is present, that
  URL is what playback uses. A result with nothing the player can open is skipped, with no
  policy warning.
- The disabled "Import add-ons from an account" control is removed. Account import was never
  implemented.
- `crates/endzone-core/tests/portfolio_safe.rs` is deleted. Agents must not re-add that
  denylist or the refusals above.
- **Unchanged acknowledgments:** the first run still shows an empty sources list and "Only add
  sources you're authorized to use." The ESPN adapter stays opt-in, off by default, and
  labelled "personal use only" (ADR-005), and falls back to Demo until that notice is
  acknowledged.

## Amendment (2026-12-10): built-in news feeds are not sources

**Decision by Spectra (owner), 2026-12-10:** ship the ESPN and Yahoo Sports Tier 1 RSS feeds
built in. They are news headlines with publisher teasers, not streams, add-ons, catalogs,
playlists or channel lists, so the "no bundled stream lists" rule above is unchanged and still
enforced by `crates/endzone-core/tests/ships_empty.rs`. The feed table lives only in
`crates/endzone-core/src/news/builtin.rs`, every entry can be turned off, and the sources list
still starts empty with "Only add sources you're authorized to use." See ADR-015.

