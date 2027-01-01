# ADR 019 — Games that are over leave the multiview and Sources

- Status: accepted (its defaults are in [OPEN_QUESTIONS](../OPEN_QUESTIONS.md), to confirm)
- Date: 2027-01-01
- Deciders: Spectra, on 2027-01-01 (ez-087): ended games go, a game goes after 12 hours on the multiview, the times
  are logged, and a start checks them. The rest is this session

## Context

ADR-016 closes a final after a minute, and yet old games stayed for days. Its rule needs a tile that has a game,
and the tile lost it:

1. `auto_map_with` clears every automatic match on each pass over the board and matches again. `assign_games` only
   matched games that are not over. So the board that said "final" took the game off the tile. The countdown never
   began, and every cleanup skipped the tile because it had no game. Only a tile mapped by hand kept its game, and
   that is what the tests of ADR-016 used.
2. A stream on a tile is never stale (`stale_addon_ids` is told to keep it), so the stuck tile kept its stream in
   Sources. Both were saved, and a restart brought both back.
3. The next day the game was on no board, and nothing said which game the tile was for, or since when.
4. A saved stream link named after a game was never removed at all, only add-on streams.
5. A final waits until the picture shows the broadcast is over (`game_for_breaks`). A stream that froze, failed or
   never gave a frame never shows that.

## Options

1. **Another cleanup pass with a list of old tiles.** Rejected. The countdown, the log and the director would still
   see a tile with no game, and two rules would close the same tile.
2. **Keep the game on the tile, and save when each stream was opened and for which game.** The rule of ADR-016 then
   works, and the two facts that were missing survive a restart.

## Decision

We chose option 2.

1. **A tile keeps its game when the game ends,** unless its stream names an open game as well. The final shows, counts
   down and closes as ADR-016 says.
2. **One record per stream** (`SourceList::opened`): when it was opened, its last game, and whether that game is over.
   Its tile and its place in Sources share it. Source entries have `added_at`.
   - A swap to another stream of the game, or a break off the grid, keeps the time. Opening by hand starts it again,
     and so does the next game on a channel.
   - A time ahead of the clock becomes now.
3. **12 hours** (`MAX_OPEN_MS`, the only place) after it was opened, a tile closes. A pin, Watch and Keep watching do
   not change that. A network between games, and a playlist or tuner channel that has shown no game, are not games,
   so they stay.
4. **Over means final, postponed, suspended, abandoned or cancelled** (`GameStatus::is_over`). A delayed game goes on.
5. **The picture has its say for 10 minutes and 30 seconds,** the longest stream delay and the usual buffer. Then the
   final on the board counts whatever the picture shows.
6. **What leaves Sources with its game** (`goes_with_game`): an add-on stream found for a game, and a stream whose
   own title names both teams or the card. A channel, a network and a link with another name stay, and so does a
   game that has not started. Playlists, add-ons and tuners are never removed.
7. **A start checks before the first snapshot.** What is old by the clock, or was over when the app closed, goes at
   once, with or without a connection. Another saved tile waits for its game to be on a board, 5 seconds at most, and
   shows at once when the boards can't be read. Yesterday's boards are asked once for a game that is on none.
8. **Then every tick checks the tiles,** once a second. After sleep or the background that is the first thing to run.
   Streams on no tile are looked through once a minute.
9. **A removed game does not come back by itself:** not from Sources, not as a tile with a score, not after a restart.
   Opening it by hand clears that.
10. **Each removal is logged** (`Session::removals`, the newest 64, saved): when, which tile, the game, why, and since
    when it was open. Settings › Diagnostics and its Copy report show the newest 32. Screen readers hear when a tile
    closes, like the app's other messages; nothing is drawn. The shell prints nothing, as
    `docs/SECURITY.md` asks. A name in the log is a game or a title, never an address.
11. **A file from before this has no times.** Every saved link and every open stream gets the time of the upgrade, so
    nothing goes for being unknown, and nothing stays for more than 12 hours after it.

## Code anchors

- `crates/endzone-core/src/open_times.rs` — the limit, the record, the rules and the log
- `src-tauri/src/runtime/old_games.rs` — when they run: at the start, every tick, every minute
- `src-tauri/src/runtime.rs` — the fields for it; `drop_unopened_finals`, `place_idle_sources`
- `crates/endzone-core/src/sources/matching.rs` — `assign_games` (the root cause), `goes_with_game`
- `crates/endzone-core/src/sources/mod.rs`, `entries.rs` — `opened`, `added_at`
- `crates/endzone-core/src/session.rs` — `removals`; `LivePoller::looking_for`
- `crates/endzone-core/src/engine.rs` — `past_any_delay`; `UiSnapshot::removals`; `announce`, which numbers the shell's
  messages (they all had number 0, so the phone never announced one and the desktop only the first)
- `crates/endzone-core/src/data/slate.rs` — `over_since`

## Consequences

- Good: the desktop and the phone share all of it, because the tick and the saved session are the shell's.
- Good: a tile says since when it is open, so a report of an old game can be answered.
- Bad: a link named after a game leaves Sources at the final. Added again to watch the replay it stays, but only until
  the next start while the board still has that game.
- Bad: a tile that has been open for 12 hours closes even when its game is still on, after a very long delay for
  example. Opening it again gives it another 12 hours.
- Bad: with no connection at a start, a game that ended while the app was closed shows until the boards answer or its
  12 hours are over.
- Not tried: a real phone that slept overnight (`docs/android.md`, items 64 and 65).
