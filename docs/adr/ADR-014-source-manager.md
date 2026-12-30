# ADR-014: Settings › Sources is a ranked playlist and source manager

**Status:** Accepted · 2026-12-08 (defaults pending Spectra's answers)

## Context

Spectra asked (2026-12-07, via The Designer) for the v2 Sources redesign: "this will be for settings sources and
managing streams as needed", and "it functions more as a playlist and source manager rather than a game browser".
The v1 Sources panel was a modal with separate add forms per type and a flat per-channel list. Adding a source also
put it on a tile and started playing it. Fallback after a failed stream followed a hidden order (siblings, then the
same channel, then any match). It also held a per-tile delay table that duplicated Settings › Stream delay. The spec
is `endzone-sources/2026-12-07/v2/NOTES.md` (flags F1–F17).

## Decision

1. **Sources is Settings section 02** (after Data). The top-bar Sources button, the `S` key and a tile's Sources
   button open Settings on it. The standalone `SourcesPanel` modal is gone on desktop and phone.
2. **Source entries in the core.** `SourceList.entries` (`sources/entries.rs`) holds one entry per playlist, add-on,
   stream link or antenna tuner, with id, kind, name, enabled, status, reason, last-checked, and per-kind data:
   channels, hidden channels, groups switched off, catalogs switched off, "it carries", headers, add-on version. The
   per-channel `model::Source` rows stay as they were, so tiles, the engine and old saves are untouched. An entry
   owns its channels by id.
3. **The visible order is the fallback order.** `SourceList::fallback_order` puts the game's pin first, then walks
   enabled entries top to bottom. The current entry first offers its own siblings, then the same channel elsewhere.
   Paused entries, hidden channels and groups switched off are skipped. `try_mirror` follows this order and keeps the
   10-minute failure memory.
4. **Migration.** `ensure_entries` runs on load and after every change. It turns `savedAddons` and orphan
   per-channel sources into entries without loss. New fields use `serde(default)`, so old files load and new files
   still carry `savedAddons`, which stays in step with the add-on entries.
5. **Adding only saves.** No add path calls `place()`/`hold()`, and nothing says "Add to tile". Watching stays on
   Live (watch a game or channel, swap, retry).
6. **One paste box.** `sources/detect.rs` is pure and tested. It recognises M3U text or a dropped file, a playlist
   link, an add-on manifest or add-on install link, a stream link, or a tuner address. The shell fetches what the
   preview needs, and channels are saved only from that shell-held preview, so copy-protected channels are still
   refused. Errors give the reason and a next step, with "Save anyway" (for an address that did not answer) and
   "pick the type".
7. **Remove has a 10-second undo.** `Session::remove_entry` / `restore_entry` use the injected clock. The runtime
   keeps pending removals in memory only, so closing the app makes them final. Removing an add-on takes its channels
   and its saved manifest, and Undo brings back the entry, its rank and its channels with the same ids.
8. **Status is checked by hand.** Statuses are Working, Failing, Needs set-up, Paused and Not checked yet, plus
   "checked N min ago". Check now and Check all are manual, with no background re-check and no scheduled refresh.
   `sources/check.rs` turns a probe into a plain reason and next step. The add-on check also compares the manifest
   version and says "Add-on updated: 1.0 → 1.1" when it changed since the last check.
9. **Test only checks that the address answers.** `net::probe` makes one bounded request (64 KiB, the usual timeout
   and private-range rules) and reads the content type and the first bytes. There is no hidden player.
10. **Pins are per game** (`SourceList.pins`). A pinned stream is tried first for that game, when assigning and when
    falling back.
11. **The delay table left Sources.** Per-tile delay stays in Settings › Stream delay and on the tile. The Sources
    footer links there.
12. **IPC.** There are 12 new commands, and five old add/import commands were removed. The total is 36, all listed
    in `docs/SECURITY.md`.

## Defaults (not yet confirmed by Spectra)

- The top-bar Sources button stays as a shortcut into the section.
- The antenna tuner is a fourth entry type.
- Pins are per game, not per team or season.
- Re-checks are manual only.
- Test only checks that the address answers.
- There is no sports-only filter for big imports. The preview shows groups to switch off.
- Removing an add-on also removes its channels, behind the undo.
- The section is placed at 02.
- Hiding keeps a channel in its playlist and never uses it. There is no separate Hidden view; hidden rows stay
  in the channel list, dimmed, with Unhide.

## Consequences

- Stream order is something the user can see and change. The tests in `entries.rs` and `runtime.rs` pin it down.
- Settings has ten sections, and the section numbers after Data moved up by one.
- The main window sets `dragDropEnabled: false`, so HTML5 drag (reordering, dropping a `.m3u` file) reaches the
  webview. Nothing used Tauri's native file-drop event.
- There is no file picker. The phone build allows no file inputs (`android_config_tests`), so files come in by drag
  and drop or by pasting their text.
