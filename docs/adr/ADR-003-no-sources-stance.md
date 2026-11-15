# ADR-003: Ship no sources; portfolio-safe rails

**Status:** Accepted · 2026-11-14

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
